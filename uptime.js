// Uptime history for public monitors: 24 h of raw checks, 30 days of hourly buckets, and incidents. Persisted.
'use strict';
const DAY = 864e5, HOUR = 36e5;

module.exports = function uptime({ loadJson, saveJson }) {
  let db = loadJson('uptime.json', {});     // host -> { raw:[[ts,ok,ms]], hours:{ts:[n,up,msSum,msN]}, incidents:[{start,end,reason}], first }
  let dirty = false;
  const flush = () => { if (dirty) { dirty = false; saveJson('uptime.json', db); } };
  setInterval(flush, 30000).unref();
  process.on('exit', flush);

  function record(host, r) {
    const now = Date.now();
    const h = (db[host] ||= { raw: [], hours: {}, incidents: [], first: now });
    h.raw.push([now, r.ok ? 1 : 0, r.ms ?? null]);
    while (h.raw.length && h.raw[0][0] < now - DAY) h.raw.shift();
    const k = String(Math.floor(now / HOUR) * HOUR);
    const b = (h.hours[k] ||= [0, 0, 0, 0]);
    b[0]++; if (r.ok) b[1]++; if (r.ms != null) { b[2] += r.ms; b[3]++; }
    for (const t of Object.keys(h.hours)) if (+t < now - 31 * DAY) delete h.hours[t];
    const open = h.incidents[h.incidents.length - 1];
    if (!r.ok && (!open || open.end)) h.incidents.push({ start: now, end: null, reason: r.error || (r.status ? `HTTP ${r.status}` : 'unreachable') });
    else if (r.ok && open && !open.end) open.end = now;
    if (h.incidents.length > 50) h.incidents.shift();
    dirty = true;
  }
  const prune = (hosts) => { for (const k of Object.keys(db)) if (!hosts.includes(k)) { delete db[k]; dirty = true; } };

  function windowPct(h, ms) {
    const from = Date.now() - ms; let n = 0, up = 0;
    for (const [t, v] of Object.entries(h.hours)) if (+t + HOUR > from) { n += v[0]; up += v[1]; }
    return n ? +(100 * up / n).toFixed(3) : null;
  }
  function summary(host, tls) {
    const h = db[host];
    if (!h || !h.raw.length) return { host, tls, checked: false };
    const now = Date.now(), last = h.raw[h.raw.length - 1];
    const msList = h.raw.filter((x) => x[2] != null).map((x) => x[2]);
    // 48 half-hour bars covering the last 24 h
    const SLOT = 30 * 60e3, end = Math.ceil(now / SLOT) * SLOT, bars = [];
    for (let i = 47; i >= 0; i--) {
      const a = end - (i + 1) * SLOT, z = a + SLOT; let n = 0, up = 0, s = 0, sn = 0;
      for (const [t, ok, ms] of h.raw) if (t >= a && t < z) { n++; up += ok; if (ms != null) { s += ms; sn++; } }
      bars.push({ t: a, n, up, ms: sn ? Math.round(s / sn) : null });
    }
    const days = [];
    const dayEnd = Math.ceil(now / DAY) * DAY;
    for (let i = 29; i >= 0; i--) {
      const a = dayEnd - (i + 1) * DAY; let n = 0, up = 0;
      for (const [t, v] of Object.entries(h.hours)) if (+t >= a && +t < a + DAY) { n += v[0]; up += v[1]; }
      days.push({ t: a, n, up });
    }
    // response series: 5-minute averages over 24 h for the detail chart
    const R = 5 * 60e3, rs = [];
    for (let a = Math.floor((now - DAY) / R) * R; a <= now; a += R) {
      let s = 0, sn = 0; for (const [t, , ms] of h.raw) if (t >= a && t < a + R && ms != null) { s += ms; sn++; }
      rs.push({ t: a, ms: sn ? Math.round(s / sn) : null });
    }
    // current state duration
    let since = h.raw[0][0];
    for (let i = h.raw.length - 1; i >= 0; i--) if (h.raw[i][1] !== last[1]) { since = h.raw[i + 1][0]; break; }
    const incidents = h.incidents.slice().reverse().slice(0, 15).map((i) => ({ ...i, duration: (i.end || now) - i.start }));
    return {
      host, tls, checked: true, ok: !!last[1], ms: last[2], at: last[0], since, first: h.first,
      uptime: { h24: windowPct(h, DAY), d7: windowPct(h, 7 * DAY), d30: windowPct(h, 30 * DAY) },
      response: { avg: msList.length ? Math.round(msList.reduce((a, b) => a + b, 0) / msList.length) : null, min: msList.length ? Math.min(...msList) : null, max: msList.length ? Math.max(...msList) : null },
      bars, days, rs, incidents, incidents24h: h.incidents.filter((i) => i.start > now - DAY).length,
    };
  }
  return { record, prune, summary, flush };
};
