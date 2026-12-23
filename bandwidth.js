// Network bandwidth monitor: samples /proc/net/dev, keeps minute buckets (48 h) and hourly buckets (90 d).
'use strict';
const fs = require('fs');

const MIN = 60e3, HOUR = 36e5;
const SKIP = /^(lo|veth|docker|br-|virbr|cni|flannel|cali)/;

module.exports = function bandwidth({ loadJson, saveJson, conf, evaluate }) {
  const cfgv = () => conf.bandwidth || {};
  let db = loadJson('bandwidth.json', { mins: [], hours: [] });
  const dayOf = (t) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
  if (!db.days) { db.days = []; for (const h of db.hours) { const t = dayOf(h.t); let d = db.days[db.days.length - 1]; if (!d || d.t !== t) { d = { t, i: {} }; db.days.push(d); } mergeInto(d.i, h.i); } } // bucket: { t, i: { iface: [rxBytes, txBytes, rxPeakBps, txPeakBps] } }
  let last = null, cur = null, live = {}, totals = {}; const recent = { rx: [], tx: [] }; // last 10 min, 5 s apart

  function read() {
    const out = {};
    for (const l of fs.readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2)) {
      const [name, rest] = l.split(':'); if (!rest) continue;
      const n = name.trim(); if (SKIP.test(n)) continue;
      const f = rest.trim().split(/\s+/).map(Number);
      out[n] = [f[0], f[8]];
    }
    return out;
  }
  function mergeInto(dst, src) { for (const [k, v] of Object.entries(src)) { const d = (dst[k] ||= [0, 0, 0, 0]); d[0] += v[0]; d[1] += v[1]; d[2] = Math.max(d[2], v[2]); d[3] = Math.max(d[3], v[3]); } }

  function flush(b) {
    db.mins.push(b); if (db.mins.length > 2880) db.mins.shift();
    const ht = Math.floor(b.t / HOUR) * HOUR;
    let h = db.hours[db.hours.length - 1];
    if (!h || h.t !== ht) { h = { t: ht, i: {} }; db.hours.push(h); if (db.hours.length > 2160) db.hours.shift(); }
    mergeInto(h.i, b.i);
    const dt = dayOf(b.t); let dd = db.days[db.days.length - 1];
    if (!dd || dd.t !== dt) { dd = { t: dt, i: {} }; db.days.push(dd); if (db.days.length > 800) db.days.shift(); }
    mergeInto(dd.i, b.i);
    saveJson('bandwidth.json', db);
    quota();
  }
  const liveTotal = () => Object.values(live).reduce((a, v) => [a[0] + v[0], a[1] + v[1]], [0, 0]);
  function sample() {
    try {
      const now = Date.now(), c = read(); totals = c;
      const tMin = Math.floor(now / MIN) * MIN;
      if (cur && cur.t !== tMin) { flush(cur); cur = null; }
      if (!cur) cur = { t: tMin, i: {} };
      if (last) {
        const dt = (now - last.t) / 1000; live = {};
        for (const [n, v] of Object.entries(c)) {
          const p = last.c[n]; if (!p || dt <= 0) continue;
          const rx = Math.max(0, v[0] - p[0]), tx = Math.max(0, v[1] - p[1]); // counter reset => 0
          live[n] = [rx / dt, tx / dt];
          const b = (cur.i[n] ||= [0, 0, 0, 0]); b[0] += rx; b[1] += tx; b[2] = Math.max(b[2], rx / dt); b[3] = Math.max(b[3], tx / dt);
        }
      }
      if (last) { const [r, t] = liveTotal(); recent.rx.push(Math.round(r)); recent.tx.push(Math.round(t)); if (recent.rx.length > 120) { recent.rx.shift(); recent.tx.shift(); } }
      last = { t: now, c };
    } catch (e) { console.error('[bandwidth]', e.message); }
  }
  sample(); setInterval(sample, 5000).unref();

  const pick = (b, iface) => { let r = 0, t = 0, rp = 0, tp = 0; for (const [n, v] of Object.entries(b.i)) if (iface === 'all' || n === iface) { r += v[0]; t += v[1]; rp += v[2]; tp += v[3]; } return [r, t, rp, tp]; };
  const allBuckets = () => ({ mins: cur ? [...db.mins, cur] : db.mins, hours: db.hours });

  function usageSince(from, iface = 'all') {
    let rx = 0, tx = 0;
    const hrs = db.hours.filter((h) => h.t + HOUR > from);
    for (const h of hrs) { const [r, t] = pick(h, iface); rx += r; tx += t; }
    if (cur) { const [r, t] = pick(cur, iface); rx += r; tx += t; } // minute not yet merged into an hour
    return { rx, tx };
  }
  // usage since `from` (a local-midnight timestamp) using daily buckets — works for cycles longer than the 90 days of hourly data
  function usageDaily(from, iface = 'all') {
    let rx = 0, tx = 0;
    for (const d of db.days) if (d.t >= from) { const [r, t] = pick(d, iface); rx += r; tx += t; }
    if (cur && dayOf(cur.t) >= from) { const [r, t] = pick(cur, iface); rx += r; tx += t; }
    return { rx, tx };
  }
  // The billing cycle containing `now`: monthly resets on `day` of each month, yearly on `month`/`day` each year.
  function cycleBounds(c, now = new Date()) {
    const day = Math.min(Math.max(parseInt(c.cycleDay, 10) || 1, 1), 31), mon = Math.min(Math.max(parseInt(c.cycleMonth, 10) || 1, 1), 12) - 1;
    const at = (y, m) => new Date(y, m, Math.min(day, new Date(y, m + 1, 0).getDate())); // clamp e.g. 31 -> 30/28
    if (c.quotaCycle === 'yearly') {
      let start = at(now.getFullYear(), mon); if (start > now) start = at(now.getFullYear() - 1, mon);
      return { start: start.getTime(), end: at(start.getFullYear() + 1, mon).getTime() };
    }
    let start = at(now.getFullYear(), now.getMonth()); if (start > now) start = at(now.getFullYear(), now.getMonth() - 1);
    return { start: start.getTime(), end: at(start.getFullYear(), start.getMonth() + 1).getTime() };
  }
  const monthStart = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1).getTime(); };
  const dayStart = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
  function quota() {
    const cfg = cfgv();
    if (!cfg.quotaGB) { if (evaluate) evaluate('bw:quota', false, 'Bandwidth quota', '', 1); return null; }
    const cb = cycleBounds(cfg); const u = usageDaily(cb.start); const count = cfg.quotaCount || 'out';
    const used = count === 'both' ? u.rx + u.tx : count === 'in' ? u.rx : u.tx; const lim = cfg.quotaGB * 1e9;
    const pct = +(100 * used / lim).toFixed(1);
    const cycle = cfg.quotaCycle === 'yearly' ? 'yearly' : 'monthly';
    if (evaluate) evaluate('bw:quota', pct >= (cfg.alertPct || 90), `Bandwidth: ${pct}% of the ${cycle} ${cfg.quotaGB} GB quota used`, `counting ${count}bound traffic; cycle resets ${new Date(cb.end).toLocaleDateString()}`, 1);
    return { gb: cfg.quotaGB, count, used, pct, alertPct: cfg.alertPct || 90, cycle, day: cfg.cycleDay || 1, month: cfg.cycleMonth || 1, cycleStart: cb.start, cycleEnd: cb.end, since: db.days[0] ? db.days[0].t : null };
  }
  const RANGES = { '1h': [HOUR, 'mins'], '6h': [6 * HOUR, 'mins'], '24h': [24 * HOUR, 'mins'], '7d': [7 * 24 * HOUR, 'hours'], '30d': [30 * 24 * HOUR, 'hours'] };

  function query(range, iface) {
    const [span, src] = RANGES[range] || RANGES['24h'];
    const { mins, hours } = allBuckets(); const buckets = src === 'mins' ? mins : hours; const bd = src === 'mins' ? MIN : HOUR;
    const step = Math.max(bd, Math.round(span / 180 / bd) * bd);
    const now = Date.now(), from = Math.floor((now - span) / step) * step;
    const cells = new Map();
    for (const b of buckets) {
      if (b.t < from) continue;
      const k = Math.floor((b.t - from) / step); const [r, t, rp, tp] = pick(b, iface);
      const c = cells.get(k) || { rx: 0, tx: 0, rxPk: 0, txPk: 0, n: 0 };
      c.rx += r; c.tx += t; c.rxPk = Math.max(c.rxPk, rp); c.txPk = Math.max(c.txPk, tp); c.n++; cells.set(k, c);
    }
    const series = []; let rxB = 0, txB = 0, rxPk = 0, txPk = 0, covered = 0;
    for (let k = 0; from + k * step <= now; k++) {
      const c = cells.get(k); const t = from + k * step;
      if (!c) { series.push({ t, rx: null, tx: null, rxPk: null, txPk: null }); continue; }
      const dur = c.n * bd / 1000; // seconds actually covered
      series.push({ t, rx: c.rx / dur, tx: c.tx / dur, rxPk: c.rxPk, txPk: c.txPk });
      rxB += c.rx; txB += c.tx; rxPk = Math.max(rxPk, c.rxPk); txPk = Math.max(txPk, c.txPk); covered += dur;
    }
    return { series, step, bytes: { rx: rxB, tx: txB }, avg: covered ? { rx: rxB / covered, tx: txB / covered } : null, peak: { rx: rxPk, tx: txPk } };
  }

  function overview(range, iface) {
    const names = [...new Set([...Object.keys(totals), ...Object.keys(live)])].sort();
    const sel = iface === 'all' || names.includes(iface) ? iface : 'all';
    const lv = Object.entries(live).filter(([n]) => sel === 'all' || n === sel).reduce((a, [, v]) => [a[0] + v[0], a[1] + v[1]], [0, 0]);
    const first = db.mins[0] ? db.mins[0].t : cur ? cur.t : Date.now();
    return {
      range: RANGES[range] ? range : '24h', iface: sel, ifaces: names, live: { rx: lv[0], tx: lv[1] },
      ...query(range, sel), since: first,
      usage: { today: usageSince(dayStart(), sel), month: usageSince(monthStart(), sel), d30: usageSince(Date.now() - 30 * 864e5, sel) },
      sinceBoot: Object.fromEntries(Object.entries(totals).filter(([n]) => sel === 'all' || n === sel).map(([n, v]) => [n, { rx: v[0], tx: v[1] }])),
      quota: quota(),
    };
  }
  // Set (or clear, with gb = 0/null) the monthly quota. Caller persists conf.
  function setQuota({ gb, count, alertPct, cycle, day, month }) {
    if (!gb) { if (conf.bandwidth) for (const k of ['quotaGB', 'quotaCount', 'alertPct', 'quotaCycle', 'cycleDay', 'cycleMonth']) delete conf.bandwidth[k]; return null; }
    const g = Number(gb); if (!(g > 0 && g <= 1e6)) return 'Quota must be a positive number of GB';
    if (!['out', 'in', 'both'].includes(count)) return 'Count must be out, in or both';
    const a = alertPct == null || alertPct === '' ? 90 : Number(alertPct); if (!(a >= 1 && a <= 100)) return 'Alert threshold must be 1-100%';
    const cy = cycle || 'monthly'; if (!['monthly', 'yearly'].includes(cy)) return 'Cycle must be monthly or yearly';
    const d = day == null || day === '' ? 1 : Number(day); if (!Number.isInteger(d) || d < 1 || d > 31) return 'Reset day must be 1-31';
    const m = month == null || month === '' ? 1 : Number(month); if (!Number.isInteger(m) || m < 1 || m > 12) return 'Reset month must be 1-12';
    conf.bandwidth = { ...(conf.bandwidth || {}), quotaGB: g, quotaCount: count, alertPct: a, quotaCycle: cy, cycleDay: d, cycleMonth: m };
    return null;
  }
  return { overview, setQuota, live: () => { const [rx, tx] = liveTotal(); return { rx, tx }; }, recent: () => recent };
};
