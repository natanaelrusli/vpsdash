// System and per-service metrics history: 5 s samples rolled into minute buckets (48 h) and hourly buckets (90 d). Persisted.
'use strict';
const fs = require('fs');
const os = require('os');

const MIN = 60e3, HOUR = 36e5, DAY = 864e5;
const HISTORY = 120; // live window: 120 samples * 5 s = 10 min
const FIELDS = ['cpu', 'mem', 'swap', 'load', 'disk', 'read', 'write']; // percentages, load average, bytes/s
const RANGES = { '1h': [HOUR, 'mins'], '6h': [6 * HOUR, 'mins'], '24h': [DAY, 'mins'], '7d': [7 * DAY, 'hours'], '30d': [30 * DAY, 'hours'], '90d': [90 * DAY, 'hours'] };
const SKIP_DISK = /^(loop|ram|zram|dm-|sr|md|fd)/;

module.exports = function metrics({ loadJson, saveJson, run, conf }) {
  // bucket: { t, n, a: [avg per FIELDS], m: [max per FIELDS], s: { service: [memBytes, cpuPct] } }
  const db = loadJson('metrics.json', { mins: [], hours: [] });
  const hist = { cpu: [], mem: [], load: [] };
  let lastCpu = null, lastIo = null, disks = [], io = { read: 0, write: 0 }, cur = null, dirty = false;
  const svcPrev = new Map(), svcNow = new Map();

  const push = (a, v) => { a.push(+v.toFixed(1)); if (a.length > HISTORY) a.shift(); };
  const round = (v) => (v == null ? null : Math.abs(v) >= 1000 ? Math.round(v) : +v.toFixed(2));

  function readCpu() {
    const l = fs.readFileSync('/proc/stat', 'utf8').split('\n')[0].trim().split(/\s+/).slice(1).map(Number);
    return { idle: l[3] + l[4], total: l.slice(0, 8).reduce((a, b) => a + b, 0) }; // guest time is already part of user time
  }
  function meminfo() {
    const m = {};
    for (const line of fs.readFileSync('/proc/meminfo', 'utf8').split('\n')) { const [k, v] = line.split(':'); if (v) m[k] = parseInt(v, 10) * 1024; }
    return m;
  }
  function readIo() {
    let r = 0, w = 0;
    let names; try { names = new Set(fs.readdirSync('/sys/block').filter((n) => !SKIP_DISK.test(n))); } catch { return null; }
    for (const l of fs.readFileSync('/proc/diskstats', 'utf8').split('\n')) { const f = l.trim().split(/\s+/); if (names.has(f[2])) { r += +f[5] * 512; w += +f[9] * 512; } }
    return { t: Date.now(), r, w };
  }
  async function readDisks() {
    const df = await run('df', ['-B1', '-x', 'tmpfs', '-x', 'devtmpfs', '-x', 'overlay', '-x', 'squashfs', '-x', 'efivarfs', '--output=target,size,used,avail,fstype']);
    const rows = df.stdout.trim().split('\n').slice(1).map((l) => {
      const m = l.match(/^(.+?)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+)$/);
      return m && { mount: m[1], size: +m[2], used: +m[3], avail: +m[4], fs: m[5] };
    }).filter((d) => d && d.size > 0 && !/^\/(snap|boot\/efi)/.test(d.mount));
    if (rows.length) disks = rows.sort((a, b) => a.mount.localeCompare(b.mount));
  }
  const rootDisk = () => disks.find((d) => d.mount === '/') || disks[0] || { mount: '/', size: 0, used: 0, avail: 0, fs: '' };

  function merge(dst, src) { // weighted average / max of two buckets
    const n = dst.n + src.n;
    dst.a = dst.a.map((v, i) => (src.a[i] * src.n + v * dst.n) / n);
    dst.m = dst.m.map((v, i) => Math.max(v, src.m[i]));
    for (const [k, v] of Object.entries(src.s || {})) { const d = dst.s[k]; dst.s[k] = d ? d.map((x, i) => (v[i] * src.n + x * dst.n) / n) : v.slice(); }
    dst.n = n;
  }
  const compact = (b) => { b.a = b.a.map(round); b.m = b.m.map(round); for (const k of Object.keys(b.s)) b.s[k] = b.s[k].map(round); return b; };
  function flush(b) {
    for (const [k, v] of svcNow) b.s[k] = [v.mem, v.cpu];
    compact(b);
    db.mins.push(b); while (db.mins.length && db.mins[0].t < Date.now() - 48 * HOUR) db.mins.shift();
    const t = Math.floor(b.t / HOUR) * HOUR; const h = db.hours[db.hours.length - 1];
    if (h && h.t === t) { merge(h, b); compact(h); } else db.hours.push({ t, n: b.n, a: b.a.slice(), m: b.m.slice(), s: Object.fromEntries(Object.entries(b.s).map(([k, v]) => [k, v.slice()])) });
    while (db.hours.length && db.hours[0].t < Date.now() - 90 * DAY) db.hours.shift();
    dirty = true;
  }
  const save = () => { if (dirty) { dirty = false; saveJson('metrics.json', db); } };

  function sample() {
    try {
      const c = readCpu(); let cpu = 0;
      if (lastCpu) cpu = Math.max(0, Math.min(100, 100 * (1 - (c.idle - lastCpu.idle) / Math.max(1, c.total - lastCpu.total))));
      const warm = !!lastCpu; lastCpu = c;
      const m = meminfo(); const mem = 100 * (1 - m.MemAvailable / m.MemTotal); const swap = m.SwapTotal ? 100 * (1 - m.SwapFree / m.SwapTotal) : 0;
      const load = os.loadavg()[0];
      const d = readIo();
      if (d && lastIo) { const s = (d.t - lastIo.t) / 1000; if (s > 0) io = { read: Math.max(0, d.r - lastIo.r) / s, write: Math.max(0, d.w - lastIo.w) / s }; }
      lastIo = d;
      if (!warm) return; // the first reading has nothing to compare against
      push(hist.cpu, cpu); push(hist.mem, mem); hist.load.push(+load.toFixed(2)); if (hist.load.length > HISTORY) hist.load.shift();
      const r = rootDisk(); const v = [cpu, mem, swap, load, r.size ? 100 * r.used / r.size : 0, io.read, io.write];
      const t = Math.floor(Date.now() / MIN) * MIN;
      if (cur && cur.t !== t) { flush(cur); cur = null; }
      if (!cur) cur = { t, n: 1, a: v, m: v.slice(), s: {} }; else merge(cur, { n: 1, a: v, m: v });
    } catch (e) { console.error('[metrics]', e.message); }
  }

  // CPU (from the cgroup's cumulative counter) and memory of every configured service, in one systemctl call.
  async function sampleServices() {
    const units = conf.services.map((s) => s.unit); if (!units.length) return;
    const r = await run('systemctl', ['show', ...units, '-p', 'Id,ActiveState,MemoryCurrent,CPUUsageNSec']);
    const now = Date.now(), blocks = r.stdout.trim().split(/\n\n+/);
    if (blocks.length !== units.length) return;
    conf.services.forEach((s, i) => {
      const p = Object.fromEntries(blocks[i].split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
      const num = (x) => (/^\d+$/.test(x || '') && x.length < 19 ? +x : null); // unset counters read as "[not set]" or 2^64-1
      if (p.ActiveState !== 'active') { svcNow.delete(s.name); svcPrev.delete(s.name); return; }
      const ns = num(p.CPUUsageNSec), prev = svcPrev.get(s.name);
      const cpu = ns != null && prev && ns >= prev.ns ? 100 * (ns - prev.ns) / 1e6 / Math.max(1, now - prev.t) : null; // 100 % = one core
      if (ns != null) svcPrev.set(s.name, { ns, t: now });
      svcNow.set(s.name, { mem: num(p.MemoryCurrent) || 0, cpu: cpu == null ? 0 : +cpu.toFixed(2) });
    });
  }

  readDisks().then(sample); setInterval(sample, 5000).unref();
  setInterval(readDisks, 30000).unref();
  sampleServices(); setTimeout(sampleServices, 5000).unref(); setInterval(sampleServices, 20000).unref();
  setInterval(save, 5 * MIN).unref(); process.on('exit', save);

  // Least-squares trend of root disk usage over the last 7 days -> days until full. Null without a day of data or a clear upward trend.
  function diskForecast() {
    const pts = db.hours.filter((h) => h.t > Date.now() - 7 * DAY).map((h) => [h.t / DAY, h.a[4]]);
    if (pts.length < 24) return null;
    const mx = pts.reduce((a, p) => a + p[0], 0) / pts.length, my = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    const sxx = pts.reduce((a, p) => a + (p[0] - mx) ** 2, 0); const slope = pts.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0) / sxx;
    const days = slope > 0.02 ? (100 - pts[pts.length - 1][1]) / slope : null;
    return { perDay: +slope.toFixed(3), days: days != null && days < 365 ? Math.round(days) : null };
  }

  function query(range) {
    const key = RANGES[range] ? range : '24h'; const [span, src] = RANGES[key]; const bd = src === 'mins' ? MIN : HOUR;
    const list = src === 'mins' && cur ? [...db.mins, cur] : db.hours;
    const step = Math.max(bd, Math.ceil(span / 180 / bd) * bd), now = Date.now(), from = Math.floor((now - span) / step) * step;
    const cells = new Map();
    for (const b of list) {
      if (b.t < from) continue;
      const k = Math.floor((b.t - from) / step), c = cells.get(k);
      const copy = { n: b.n, a: b.a.slice(), m: b.m.slice(), s: { ...b.s } };
      if (c) merge(c, copy); else cells.set(k, copy);
    }
    const times = [], avg = Object.fromEntries(FIELDS.map((f) => [f, []])), services = {};
    for (const s of conf.services) services[s.name] = { label: s.label || s.name, mem: [], cpu: [] };
    for (let k = 0; from + k * step <= now; k++) {
      const c = cells.get(k); times.push(from + k * step);
      FIELDS.forEach((f, i) => avg[f].push(c ? round(c.a[i]) : null));
      for (const [n, o] of Object.entries(services)) { const v = c && c.s[n]; o.mem.push(v ? round(v[0]) : null); o.cpu.push(v ? round(v[1]) : null); }
    }
    const all = [...cells.values()], total = all.reduce((a, c) => a + c.n, 0);
    const stats = Object.fromEntries(FIELDS.map((f, i) => [f, all.length ? { avg: round(all.reduce((a, c) => a + c.a[i] * c.n, 0) / total), max: round(Math.max(...all.map((c) => c.m[i]))) } : null]));
    const first = (db.hours[0] || cur || { t: now }).t;
    return { range: key, step, times, series: avg, stats, services, cores: os.cpus().length, since: first, disks, forecast: diskForecast() };
  }
  return { hist, meminfo, query, disks: () => disks, rootDisk, io: () => io, service: (n) => svcNow.get(n) || null };
};
