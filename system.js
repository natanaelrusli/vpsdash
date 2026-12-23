// Live process list (with real, per-interval CPU usage) and a reader for the systemd journal.
'use strict';
const fs = require('fs');

const TICKS = 100; // USER_HZ, fixed at 100 on Linux
const UNIT_RE = /^[A-Za-z0-9@_][\w@.:\\-]{0,120}$/;
const SINCE = { '15m': '-15min', '1h': '-1h', '6h': '-6h', '24h': '-24h', '7d': '-7d' };

module.exports = function system({ run, conf }) {
  const uid = process.getuid();
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // pid -> { cpu ticks, start time }. The start time identifies a process even if its pid is reused.
  function snapshot() {
    const m = new Map();
    for (const d of fs.readdirSync('/proc')) {
      if (!/^\d+$/.test(d)) continue;
      const s = statOf(d); if (s) m.set(+d, s);
    }
    return { t: Date.now(), m };
  }
  function statOf(pid) {
    try { const s = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); const f = s.slice(s.lastIndexOf(')') + 2).split(' '); return { ppid: +f[1], ticks: +f[11] + +f[12], start: f[19] }; } catch { return null; }
  }
  function unitOf(pid) {
    try { const m = fs.readFileSync(`/proc/${pid}/cgroup`, 'utf8').match(/\/([^/\n]+)\.service(?:\/|$)/m); return m ? m[1] : null; } catch { return null; }
  }

  let prev = null, cache = null, pending = null;
  async function build() {
    if (!prev || Date.now() - prev.t > 20000) { prev = snapshot(); await wait(600); }
    const [ps, now] = [await run('ps', ['-eo', 'pid,user:32,uid,stat,etimes,rss,nlwp,comm:32,args', '--no-headers', '-ww']), snapshot()];
    const dt = Math.max(0.1, (now.t - prev.t) / 1000), out = [];
    for (const l of ps.stdout.split('\n')) {
      const m = l.match(/^\s*(\d+)\s+(\S+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(.{1,32}?)\s{1,}(.*)$/); if (!m) continue;
      const pid = +m[1], n = now.m.get(pid); if (!n || pid === 2 || n.ppid === 2) continue; // gone already, or a kernel thread
      const p = prev.m.get(pid); const same = p && p.start === n.start;
      const comm = (() => { try { return fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim(); } catch { return m[8].trim(); } })();
      out.push({ pid, ppid: n.ppid, start: n.start, user: m[2], state: m[4][0], elapsed: +m[5], rss: +m[6] * 1024, threads: +m[7], name: comm, cmd: argsOf(pid) || m[9], unit: unitOf(pid),
        cpu: same ? +(100 * (n.ticks - p.ticks) / TICKS / dt).toFixed(1) : 0, own: +m[3] === uid && !protectedPid(pid) });
    }
    prev = now;
    cache = { t: Date.now(), v: { processes: out, total: out.length, cores: require('os').cpus().length } };
    return cache.v;
  }
  const argsOf = (pid) => { try { return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0+$/, '').replace(/\0/g, ' ').slice(0, 400); } catch { return ''; } };
  const protectedPid = (pid) => pid <= 1 || pid === process.pid || pid === process.ppid;
  function processes() {
    if (cache && Date.now() - cache.t < 1500) return Promise.resolve(cache.v);
    return (pending ||= build().finally(() => { pending = null; }));
  }

  // Only processes owned by the user Kuro runs as; `start` guards against the pid having been reused since the list was shown.
  function signal(pid, sig, start) {
    if (!Number.isInteger(pid) || !['TERM', 'KILL'].includes(sig)) return { status: 400, body: { error: 'bad request' } };
    if (protectedPid(pid)) return { status: 403, body: { error: 'Kuro cannot end its own process' } };
    const s = statOf(pid);
    if (!s || s.start !== String(start)) return { status: 409, body: { error: 'That process has already exited' } };
    let owner; try { owner = fs.statSync(`/proc/${pid}`).uid; } catch { return { status: 409, body: { error: 'That process has already exited' } }; }
    if (owner !== uid) return { status: 403, body: { error: 'That process belongs to another user' } };
    try { process.kill(pid, 'SIG' + sig); } catch (e) { return { status: 409, body: { error: e.code === 'ESRCH' ? 'That process has already exited' : e.message } }; }
    cache = null;
    return { status: 200, body: { ok: true } };
  }

  // ---------- journal ----------
  // Members of these groups can read the whole journal directly; avoiding sudo keeps Kuro's own calls out of the log it is showing.
  let direct = null;
  const canReadJournal = async () => (direct ??= /\b(adm|systemd-journal|root)\b/.test((await run('id', ['-Gn'])).stdout));
  async function logs({ unit, level, since, q, n }) {
    if (unit && !UNIT_RE.test(unit)) return { error: 'bad unit' };
    const limit = Math.min(Math.max(parseInt(n, 10) || 300, 50), 1000);
    const args = ['--no-pager', '-r', '-o', 'json', '--output-fields=MESSAGE,PRIORITY,_SYSTEMD_UNIT,UNIT,SYSLOG_IDENTIFIER', '-n', String(limit), '--since', SINCE[since] || SINCE['24h']];
    if (/^[0-7]$/.test(level || '')) args.push('-p', level);
    if (unit === 'kernel') args.push('-k'); else if (unit) args.push('-u', unit);
    const term = String(q || '').trim().slice(0, 200);
    if (term) args.push('--case-sensitive=no', '--grep=' + term.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'));
    const opts = { timeout: 20000, maxBuffer: 16 * 1024 * 1024 };
    const r = await (await canReadJournal() ? run('journalctl', args, opts) : run('sudo', ['-n', 'journalctl', ...args], opts));
    const lines = r.stdout.split('\n').filter(Boolean).map((l) => {
      try {
        const o = JSON.parse(l); const msg = Array.isArray(o.MESSAGE) ? Buffer.from(o.MESSAGE.filter((x) => typeof x === 'number')).toString('utf8') : String(o.MESSAGE ?? '');
        return { id: o.__CURSOR, ts: Math.round(+o.__REALTIME_TIMESTAMP / 1000), level: o.PRIORITY == null ? 6 : +o.PRIORITY, unit: (o.UNIT || o._SYSTEMD_UNIT || '').replace(/\.service$/, ''), source: o.SYSLOG_IDENTIFIER || '', msg: msg.slice(0, 4000) };
      } catch { return null; }
    }).filter(Boolean);
    // journalctl exits 1 when --grep matches nothing; only report real failures
    if (!r.ok && !lines.length && (r.code === null || r.stderr.trim())) return { error: r.code === null ? 'The search took too long. Try a shorter time range.' : r.stderr.trim().slice(0, 300) };
    return { lines, limit, truncated: lines.length >= limit };
  }
  async function units() {
    const r = await run('systemctl', ['list-units', '--type=service', '--state=running,failed', '--no-legend', '--plain', '--no-pager']);
    const mine = conf.services.map((s) => ({ unit: s.unit, label: s.label || s.name }));
    const known = new Set(mine.map((m) => m.unit));
    const other = r.stdout.split('\n').map((l) => l.trim().split(/\s+/)[0]).filter(Boolean).map((u) => u.replace(/\.service$/, '')).filter((u) => !known.has(u) && UNIT_RE.test(u)).sort();
    return { services: mine, other };
  }
  return { processes, signal, logs, units };
};
