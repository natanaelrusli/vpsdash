#!/usr/bin/env node
// vpsdash - small web console to monitor and manage services on this VM.
// Zero dependencies. Binds to localhost; put HTTPS (tunnel/proxy) in front.
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');

const ROOT = __dirname;
const CONF_PATH = process.env.VPSDASH_CONF || path.join(ROOT, 'config.json');
const conf = JSON.parse(fs.readFileSync(CONF_PATH, 'utf8'));


// ---------- version ----------
// Semver from package.json; git describe adds "commits since tag" and the short sha when running from a checkout.
const VERSION = (() => {
  let version = '0.0.0'; try { version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version; } catch {}
  const info = { version, tag: null, ahead: 0, sha: null, date: null, branch: null, dirty: false };
  const g = (...a) => { try { return require('child_process').execFileSync('git', ['-C', ROOT, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };
  info.sha = g('rev-parse', '--short', 'HEAD'); if (!info.sha) return info;
  const d = g('describe', '--tags', '--match', 'v[0-9]*', '--long'); const m = d && d.match(/^(v.+)-(\d+)-g[0-9a-f]+$/);
  if (m) { info.tag = m[1]; info.ahead = +m[2]; }
  info.date = g('log', '-1', '--format=%cI'); info.branch = g('branch', '--show-current'); info.dirty = !!g('status', '--porcelain');
  return info;
})();

// ---------- password handling ----------
function hashPw(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return salt + ':' + crypto.scryptSync(pw, salt, 32).toString('hex');
}
function checkPw(pw, stored) {
  const [salt, h] = stored.split(':');
  const a = Buffer.from(crypto.scryptSync(pw, salt, 32).toString('hex'));
  const b = Buffer.from(h);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
if (process.argv[2] === 'passwd') {
  const pw = process.argv[3];
  if (!pw || pw.length < 8) { console.error('usage: node server.js passwd <new password, 8+ chars>'); process.exit(1); }
  conf.passwordHash = hashPw(pw);
  fs.writeFileSync(CONF_PATH, JSON.stringify(conf, null, 2), { mode: 0o600 });
  console.log('password updated (restart the service: sudo systemctl restart vpsdash)');
  process.exit(0);
}

// ---------- helpers ----------
const run = (cmd, args, opts = {}) => new Promise((resolve) => {
  execFile(cmd, args, { timeout: 15000, maxBuffer: 4 * 1024 * 1024, ...opts }, (err, stdout, stderr) =>
    resolve({ ok: !err, code: err && err.code, stdout: stdout || '', stderr: stderr || '' }));
});
/** Like run(), but also passes the output on while the command is running. */
const runLive = (cmd, args, { timeout, ...opts }, log) => new Promise((resolve) => {
  const p = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] }); const got = { stdout: '', stderr: '' };
  for (const k of ['stdout', 'stderr']) p[k].on('data', (d) => { got[k] += d; log(d.toString()); });
  const t = setTimeout(() => { log('\n[timed out]\n'); p.kill('SIGTERM'); }, timeout);
  p.on('error', (e) => { clearTimeout(t); log(`${e.message}\n`); resolve({ ok: false, code: e.code, ...got }); });
  p.on('close', (code) => { clearTimeout(t); resolve({ ok: code === 0, code, ...got }); });
});
const byName = (n) => conf.services.find((s) => s.name === n);

// ---------- system metrics (sampled in background by metrics.js) ----------
function systemInfo() {
  const m = metrics.meminfo(), d = metrics.rootDisk(), hist = metrics.hist;
  return {
    hostname: os.hostname(), uptime: os.uptime(), cores: os.cpus().length, load: os.loadavg(),
    cpu: hist.cpu[hist.cpu.length - 1] || 0,
    mem: { total: m.MemTotal, available: m.MemAvailable, swapTotal: m.SwapTotal, swapFree: m.SwapFree },
    disk: { size: d.size, used: d.used, avail: d.avail }, disks: metrics.disks(), io: metrics.io(), net: bw.live(),
    history: { ...hist, ...bw.recent() },
  };
}

// ---------- services ----------
async function serviceInfo(s) {
  const r = await run('systemctl', ['show', s.unit, '-p', 'ActiveState,SubState,MainPID,MemoryCurrent,NRestarts,ActiveEnterTimestampMonotonic']);
  const p = {}; for (const l of r.stdout.split('\n')) { const i = l.indexOf('='); if (i > 0) p[l.slice(0, i)] = l.slice(i + 1); }
  let mem = /^\d+$/.test(p.MemoryCurrent || '') ? +p.MemoryCurrent : null;
  if (mem === null && +p.MainPID > 0) {
    try { const st = fs.readFileSync(`/proc/${p.MainPID}/status`, 'utf8'); const mm = st.match(/VmRSS:\s+(\d+)/); if (mm) mem = +mm[1] * 1024; } catch {}
  }
  let uptime = null;
  if (p.ActiveState === 'active' && +p.ActiveEnterTimestampMonotonic > 0) {
    const nowMono = parseFloat(fs.readFileSync('/proc/uptime', 'utf8').split(' ')[0]);
    uptime = Math.max(0, Math.round(nowMono - +p.ActiveEnterTimestampMonotonic / 1e6));
  }
  let health = null;
  if (s.health) health = await probe(s.health);
  return {
    name: s.name, label: s.label || s.name, group: s.group || 'apps', unit: s.unit,
    state: p.ActiveState || 'unknown', sub: p.SubState || '', pid: +p.MainPID || 0, mem, uptime,
    restarts: +p.NRestarts || 0, cpu: (metrics.service(s.name) || {}).cpu ?? null, muted: isMuted('svc:' + s.name), health, actions: s.actions || ['restart'], deployApp: s.deployApp || null,
    version: s.deployApp ? await runningVersion(s.deployApp) : apps.version(s.name),
    backup: !!s.backup,
    port: s.port || (s.health && +(s.health.match(/:(\d+)/) || [])[1]) || null, domains: doms.summary(s.name),
  };
}
function probe(url) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const req = http.get(url, { timeout: 3000 }, (res) => { res.resume(); resolve({ status: res.statusCode, ms: Date.now() - t0 }); });
    req.on('timeout', () => { req.destroy(); resolve({ status: 0, ms: null }); });
    req.on('error', () => resolve({ status: 0, ms: null }));
  });
}

const busy = new Set();
const audit = (who, msg) => console.log(`[audit] ${new Date().toISOString()} ${who} ${msg}`);

const VPSCTL_ENV = () => ({ ...process.env, PATH: `${process.env.HOME}/.local/bin:${process.env.PATH}` });
const TAG_RE = /^[A-Za-z0-9._-]{1,64}$/;

// Running version per app (git tag if exactly on one, else short sha), cached briefly.
const vcache = new Map();
function appDir(app) {
  try {
    const f = fs.readFileSync(path.join(process.env.HOME, '.config/vpsctl/apps.conf'), 'utf8');
    const line = f.split('\n').find((l) => !l.trim().startsWith('#') && l.split('|')[0] === app);
    return line ? line.split('|')[1] : null;
  } catch { return null; }
}
async function runningVersion(app) {
  const c = vcache.get(app);
  if (c && Date.now() - c.t < 15000) return c.v;
  const dir = appDir(app);
  let v = null;
  if (dir) {
    const tag = await run('git', ['-C', dir, 'describe', '--tags', '--abbrev=0'], { timeout: 5000 });
    const ahead = tag.ok ? await run('git', ['-C', dir, 'rev-list', '--count', `${tag.stdout.trim()}..HEAD`], { timeout: 5000 }) : null;
    const sha = await run('git', ['-C', dir, 'rev-parse', '--short', 'HEAD'], { timeout: 5000 });
    const br = await run('git', ['-C', dir, 'branch', '--show-current'], { timeout: 5000 });
    if (sha.ok) v = { tag: tag.ok ? tag.stdout.trim() : '', ahead: ahead && ahead.ok ? parseInt(ahead.stdout, 10) || 0 : 0, sha: sha.stdout.trim(), branch: br.stdout.trim() };
  }
  vcache.set(app, { t: Date.now(), v });
  return v;
}

async function getVersions(s) {
  if (!s.deployApp) return null;
  const r = await run(conf.vpsctl || 'vpsctl', ['versions', s.deployApp], { timeout: 30000, env: VPSCTL_ENV() });
  if (!r.ok) return null;
  const rows = r.stdout.split('\n').filter(Boolean).map((l) => l.split('\t'));
  const cur = rows.shift() || [];
  return {
    current: { ref: cur[1] || '', sha: cur[2] || '', tag: cur[3] || '' },
    tags: rows.map(([tag, sha, date, subject]) => ({ tag, sha, date, subject })),
  };
}


// ---------- persistent data: deploy history, backups, alerts ----------
const DATA = path.join(ROOT, 'data');
const BACKUPS = path.join(DATA, 'backups');
fs.mkdirSync(BACKUPS, { recursive: true, mode: 0o700 });
const loadJson = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')); } catch { return d; } };
const saveJson = (f, v) => { const t = path.join(DATA, f + '.tmp'); fs.writeFileSync(t, JSON.stringify(v), { mode: 0o600 }); fs.renameSync(t, path.join(DATA, f)); };
let history = loadJson('history.json', []);        // newest last
let alertLog = loadJson('alerts.json', []);        // newest last
const addHistory = (e) => { history.push({ id: crypto.randomBytes(4).toString('hex'), ts: Date.now(), ...e }); history = history.slice(-300); saveJson('history.json', history); };

const zlib = require('zlib');
const { pipeline } = require('stream/promises');
const stamp = () => new Date().toISOString().replace(/[:T.]/g, '-').slice(0, 23);

const off = require('./offsite')(conf);
let offsiteState = loadJson('offsite.json', {});   // "service/file" -> upload ts
const isDirBackup = (cfg) => cfg && cfg.type === 'dir';

// Backup of an app's data: consistent online SQLite snapshot (VACUUM INTO) or a tarball of a directory; gzipped, with
// local retention and optional off-site upload (S3-compatible).
async function makeBackup(s, label = '') {
  const cfg = s.backup; if (!cfg || !cfg.path) return { ok: false, error: 'no backup configured' };
  const dir = path.join(BACKUPS, s.name); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tag = `${s.name}-${stamp()}${label ? '-' + label.replace(/[^\w.-]/g, '') : ''}`;
  let file, raw;
  try {
    if (isDirBackup(cfg)) {
      file = tag + '.tar.gz'; raw = path.join(dir, file);
      const t = spawn('sudo', ['-n', 'tar', '-czf', '-', '-C', path.dirname(cfg.path), path.basename(cfg.path)], { stdio: ['ignore', 'pipe', 'pipe'] });
      let err = ''; t.stderr.on('data', (d) => { err += d; });
      await Promise.all([pipeline(t.stdout, fs.createWriteStream(raw, { mode: 0o600 })), new Promise((res, rej) => t.on('close', (c) => (c === 0 || c === 1 ? res() : rej(new Error(err.trim().slice(-300) || 'tar failed')))))]);
    } else if (cfg.type === 'postgres') {
      file = tag + '.sql.gz'; raw = path.join(dir, file); await databases.dump(cfg.path, raw);
    } else {
      raw = path.join(dir, tag + '.sqlite'); file = tag + '.sqlite.gz';
      const { DatabaseSync } = require('node:sqlite');
      const db = new DatabaseSync(cfg.path, { readOnly: true });
      try { db.exec(`VACUUM INTO '${raw.replace(/'/g, "''")}'`); } finally { db.close(); }
      await pipeline(fs.createReadStream(raw), zlib.createGzip({ level: 6 }), fs.createWriteStream(raw + '.gz', { mode: 0o600 }));
      fs.unlinkSync(raw);
    }
  } catch (e) { try { fs.unlinkSync(raw); } catch {} try { fs.unlinkSync(raw + '.gz'); } catch {} return { ok: false, error: String(e.message || e) }; }
  const keep = cfg.keep || 20;
  for (const f of listBackups(s.name).slice(keep)) { try { fs.unlinkSync(path.join(dir, f.file)); delete offsiteState[`${s.name}/${f.file}`]; } catch {} }
  let offsite = null, offsiteError;
  if (off.enabled()) {
    try { await off.put(off.keyFor(s.name, file), path.join(dir, file)); offsiteState[`${s.name}/${file}`] = Date.now(); offsite = true; }
    catch (e) { offsite = false; offsiteError = e.message; }
    saveJson('offsite.json', offsiteState);
  }
  return { ok: true, file, offsite, offsiteError };
}
function listBackups(name) {
  const dir = path.join(BACKUPS, name);
  try {
    return fs.readdirSync(dir).filter((f) => f.endsWith('.gz')).map((f) => { const st = fs.statSync(path.join(dir, f)); return { file: f, size: st.size, mtime: st.mtimeMs, offsite: !!offsiteState[`${name}/${f}`] }; }).sort((a, b) => b.mtime - a.mtime);
  } catch { return []; }
}

// Restore a backup: validate, take a safety backup, stop the service, swap the data, start it again.
async function restoreBackup(s, file, who) {
  const cfg = s.backup;
  if (!cfg || !listBackups(s.name).some((f) => f.file === file)) return { status: 404, body: { error: 'backup not found' } };
  if (busy.has(s.name)) return { status: 409, body: { error: 'another action is running for this service' } };
  busy.add(s.name);
  const src = path.join(BACKUPS, s.name, file); const tmp = path.join(DATA, `restore-${s.name}.tmp`);
  const log = []; const step = (m) => log.push(m);
  let wasActive = false;
  try {
    audit(who, `restore ${s.name} <- ${file}`);
    if (isDirBackup(cfg)) {
      if (!file.endsWith('.tar.gz')) return { status: 400, body: { error: 'this backup is not a directory archive' } };
      const t = await run('tar', ['-tzf', src], { timeout: 60000 }); if (!t.ok) return { status: 400, body: { error: 'archive is corrupt: ' + t.stderr.slice(-200) } };
    } else if (cfg.type === 'postgres') {
      if (!file.endsWith('.sql.gz')) return { status: 400, body: { error: 'this backup is not a PostgreSQL dump' } };
      await pipeline(fs.createReadStream(src), zlib.createGunzip(), async (it) => { for await (const _ of it); }); // whole file readable
    } else {
      if (!file.endsWith('.sqlite.gz')) return { status: 400, body: { error: 'this backup is not a database snapshot' } };
      await pipeline(fs.createReadStream(src), zlib.createGunzip(), fs.createWriteStream(tmp, { mode: 0o600 }));
      const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(tmp, { readOnly: true });
      try { const r = db.prepare('PRAGMA integrity_check').get(); if (Object.values(r)[0] !== 'ok') throw new Error('integrity check failed'); } finally { db.close(); }
    }
    step('Backup verified.');
    const safety = await makeBackup(s, 'pre-restore');
    if (!safety.ok) return { status: 200, body: { ok: false, output: `Aborted: could not take a safety backup first (${safety.error}). Nothing was changed.` } };
    step(`Safety backup of current data: ${safety.file}`);
    wasActive = (await run('systemctl', ['is-active', s.unit])).stdout.trim() === 'active';
    if (wasActive) { const r = await run('sudo', ['-n', 'systemctl', 'stop', s.unit], { timeout: 60000 }); if (!r.ok) return { status: 200, body: { ok: false, output: 'Could not stop service: ' + r.stderr } }; step('Service stopped.'); }
    if (isDirBackup(cfg)) {
      const old = `${cfg.path}.pre-restore-${stamp()}`;
      let r = await run('sudo', ['-n', 'mv', cfg.path, old]); if (!r.ok) throw new Error(r.stderr);
      r = await run('sudo', ['-n', 'tar', '-xzf', src, '-C', path.dirname(cfg.path)], { timeout: 600000 });
      if (!r.ok) { await run('sudo', ['-n', 'rm', '-rf', cfg.path]); await run('sudo', ['-n', 'mv', old, cfg.path]); throw new Error('extract failed, original restored: ' + r.stderr.slice(-200)); }
      step(`Previous data kept at ${old} (delete it when you are sure).`);
    } else if (cfg.type === 'postgres') {
      await databases.restore(cfg.path, src);
    } else {
      const st = fs.statSync(cfg.path);
      const r = await run('sudo', ['-n', 'install', '-o', String(st.uid), '-g', String(st.gid), '-m', (st.mode & 0o777).toString(8), tmp, cfg.path]); if (!r.ok) throw new Error(r.stderr);
      await run('sudo', ['-n', 'rm', '-f', cfg.path + '-wal', cfg.path + '-shm']);
    }
    step('Data restored.');
    addHistory({ app: s.name, kind: 'restore', ok: true, who, backup: file });
    return { status: 200, body: { ok: true, output: log.join('\n') } };
  } catch (e) {
    addHistory({ app: s.name, kind: 'restore', ok: false, who, backup: file, note: String(e.message || e) });
    return { status: 200, body: { ok: false, output: log.join('\n') + '\nFailed: ' + (e.message || e) } };
  } finally {
    if (wasActive) { await run('sudo', ['-n', 'systemctl', 'start', s.unit], { timeout: 60000 }); }
    try { fs.unlinkSync(tmp); } catch {}
    busy.delete(s.name);
  }
}

// Save backup settings for a service into config.json.
function saveBackupConfig(s, b) {
  if (b.remove) { delete s.backup; }
  else if (b.type === 'postgres') {
    const name = apps.dbName(s.name); if (!name) return 'This service has no PostgreSQL database';
    s.backup = { type: 'postgres', path: name, keep: Math.min(Math.max(parseInt(b.keep, 10) || 20, 1), 100) };
  }
  else {
    const type = b.type === 'dir' ? 'dir' : 'sqlite'; const p = String(b.path || '').replace(/\/+$/, '');
    if (!path.isAbsolute(p) || p.split('/').includes('..') || p === '' ) return 'Path must be absolute';
    let st; try { st = fs.statSync(p); } catch { return `Cannot read ${p}`; }
    if (type === 'dir' && !st.isDirectory()) return 'Path is not a directory';
    if (type === 'sqlite') { if (!st.isFile()) return 'Path is not a file'; const h = Buffer.alloc(15); const fd = fs.openSync(p, 'r'); fs.readSync(fd, h, 0, 15, 0); fs.closeSync(fd); if (h.toString() !== 'SQLite format 3') return 'Not a SQLite database'; }
    const keep = Math.min(Math.max(parseInt(b.keep, 10) || 20, 1), 100);
    s.backup = { type, path: p, keep, ...(b.auto === false ? { auto: false } : {}) };
  }
  const tmp = CONF_PATH + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(conf, null, 2), { mode: 0o600 }); fs.renameSync(tmp, CONF_PATH);
  return null;
}

// Alerts: in-app feed always; optional Telegram / webhook in config.json -> "alerts".
const acfg = () => (conf.alerts ||= {});
// Percent thresholds (0 = off). CPU must stay high for `cpuMinutes` before it alerts, since short spikes are normal.
const TH_DEFAULTS = { cpu: 95, cpuMinutes: 5, disk: 85, mem: 90, swap: 80, downChecks: 2 };
const TH = { ...TH_DEFAULTS, ...(acfg().thresholds || {}) };
const channels = () => ({ telegram: !!(acfg().telegram && acfg().telegram.botToken && acfg().telegram.chatId), webhook: !!acfg().webhookUrl });
const persistConf = () => { const tmp = CONF_PATH + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(conf, null, 2), { mode: 0o600 }); fs.renameSync(tmp, CONF_PATH); };
// Telegram Bot API call; returns the parsed JSON ({ ok, description, result }).
async function tg(token, method, body = {}) {
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
    return await r.json().catch(() => ({ ok: false, description: `HTTP ${r.status}` }));
  } catch (e) { return { ok: false, description: e.message }; }
}
async function sendTelegram(text) {
  const c = acfg().telegram; if (!c || !c.botToken || !c.chatId) return { ok: false, error: 'Telegram is not configured' };
  const j = await tg(c.botToken, 'sendMessage', { chat_id: c.chatId, text });
  return { ok: !!j.ok, error: j.ok ? undefined : j.description || 'Telegram rejected the message' };
}
async function sendWebhook(text) {
  const u = acfg().webhookUrl; if (!u) return { ok: false, error: 'Webhook is not configured' };
  try {
    // `text` works for Slack/Mattermost/generic receivers, `content` for Discord
    const r = await fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, content: text }), signal: AbortSignal.timeout(8000) });
    return r.ok ? { ok: true } : { ok: false, error: `Webhook returned HTTP ${r.status}` };
  } catch (e) { return { ok: false, error: e.message }; }
}
async function notify(text) {
  const c = channels();
  const rs = await Promise.all([c.telegram && sendTelegram(text), c.webhook && sendWebhook(text)]);
  for (const r of rs) if (r && !r.ok) console.error('[alert] notify failed:', r.error);
}

// What the UI may know about notification settings — never the secrets themselves.
let botNameCache = { token: '', name: null };
async function botName(token) {
  if (botNameCache.token === token && botNameCache.name) return botNameCache.name;
  const j = await tg(token, 'getMe'); const name = j.ok ? j.result.username : null;
  botNameCache = { token, name }; return name;
}
async function alertConfigView() {
  const a = acfg(); const t = a.telegram && a.telegram.botToken ? a.telegram : null;
  let wh = null; if (a.webhookUrl) { try { const u = new URL(a.webhookUrl); wh = { host: u.host, hint: '…' + a.webhookUrl.slice(-6) }; } catch {} }
  return {
    telegram: t ? { configured: !!t.chatId, bot: await botName(t.botToken), chatId: t.chatId || '', tokenHint: t.botToken.split(':')[0] + ':••••' + t.botToken.slice(-4) } : null,
    webhook: wh,
  };
}
const TOKEN_RE = /^\d{5,}:[\w-]{30,}$/, CHAT_RE = /^(-?\d{1,20}|@[A-Za-z]\w{3,})$/;
const host = os.hostname();
function pushAlert(level, key, title, detail = '') {
  alertLog.push({ id: crypto.randomBytes(4).toString('hex'), ts: Date.now(), level, key, title, detail }); alertLog = alertLog.slice(-100); saveJson('alerts.json', alertLog);
  notify(`${level === 'ok' ? '✅' : level === 'info' ? 'ℹ️' : '🚨'} Kuro @ ${host}: ${title}${detail ? '\n' + detail : ''}`);
}
const CHECK_MS = 30000;
// key -> { bad: consecutive failing checks, firing, title, detail, since, seen }. Firing alerts are persisted so a restart
// neither repeats them nor forgets that they are still active.
const alertState = new Map(Object.entries(loadJson('alert-state.json', {})).map(([k, v]) => [k, { ...v, bad: 0, firing: true, seen: Date.now() }]));
let mutes = loadJson('mutes.json', {}); // key -> expiry timestamp, or 0 for "until unmuted"
const saveAlertState = () => saveJson('alert-state.json', Object.fromEntries([...alertState].filter(([, v]) => v.firing).map(([k, { title, detail, since }]) => [k, { title, detail, since }])));
function isMuted(key) { const u = mutes[key]; if (u === undefined) return false; if (u && u < Date.now()) { delete mutes[key]; saveJson('mutes.json', mutes); return false; } return true; }
function evaluate(key, bad, title, detail, need, okTitle) {
  const st = alertState.get(key) || { bad: 0, firing: false };
  st.bad = bad ? st.bad + 1 : 0; st.seen = Date.now();
  if (bad && st.firing) { st.title = title; st.detail = detail; }
  if (bad && !st.firing && !isMuted(key) && st.bad >= (need || TH.downChecks)) { Object.assign(st, { firing: true, title, detail, since: Date.now() }); alertState.set(key, st); saveAlertState(); pushAlert('alert', key, title, detail); }
  else if (!bad && st.firing) { st.firing = false; alertState.set(key, st); saveAlertState(); if (!isMuted(key)) pushAlert('ok', key, okTitle || `Recovered: ${title}`); }
  alertState.set(key, st);
}
// Forget alerts whose subject no longer exists (service, domain or certificate removed): nothing has evaluated them for hours.
setInterval(() => { let n = 0; for (const [k, v] of alertState) if (v.seen < Date.now() - 3 * 3600e3) { alertState.delete(k); n++; } if (n) saveAlertState(); }, 3600e3).unref();
const activeAlerts = () => [...alertState].filter(([, v]) => v.firing).map(([key, v]) => ({ key, title: v.title || key, detail: v.detail || '', since: v.since || null, muted: isMuted(key) }));
// Once firing, a resource alert clears only 5 points below its threshold, so a value hovering at the limit doesn't flap.
function evaluateLevel(key, label, pct, limit, need) {
  const firing = (alertState.get(key) || {}).firing;
  evaluate(key, limit > 0 && pct > (firing ? limit - 5 : limit), `${label} ${pct.toFixed(0)}% used`, `threshold ${limit}%`, need, `${label} back to normal (${pct.toFixed(0)}%)`);
}
async function checkAlerts() {
  try {
    const sys = systemInfo(), svcs = await Promise.all(conf.services.map(serviceInfo));
    for (const v of svcs) {
      const down = v.state !== 'active' || (v.health != null && !(v.health.status >= 200 && v.health.status < 400));
      evaluate('svc:' + v.name, down, `${v.label} is down`, v.state !== 'active' ? `systemd reports it as ${v.state}` : v.health && v.health.status ? `health check returned HTTP ${v.health.status}` : 'health check got no answer', 0, `${v.label} is back up`);
    }
    const recent = sys.history.cpu.slice(-CHECK_MS / 5000); // average since the previous check
    if (recent.length) evaluateLevel('cpu', 'CPU', recent.reduce((a, b) => a + b, 0) / recent.length, TH.cpu, Math.max(1, Math.round(TH.cpuMinutes * 60e3 / CHECK_MS)));
    for (const d of sys.disks) evaluateLevel(d.mount === '/' ? 'disk' : 'disk:' + d.mount, d.mount === '/' ? 'Disk' : `Disk ${d.mount}`, 100 * d.used / d.size, TH.disk);
    evaluateLevel('mem', 'Memory', 100 * (1 - sys.mem.available / sys.mem.total), TH.mem);
    evaluateLevel('swap', 'Swap', sys.mem.swapTotal ? 100 * (1 - sys.mem.swapFree / sys.mem.swapTotal) : 0, TH.swap);
  } catch (e) { console.error('[alert] check failed:', e.message); }
}
// Validate and store new thresholds. Returns an error message or null.
function setThresholds(b) {
  const next = {};
  for (const [k, lo, hi] of [['cpu', 10, 100], ['mem', 10, 100], ['swap', 10, 100], ['disk', 10, 100], ['cpuMinutes', 1, 60], ['downChecks', 1, 20]]) {
    const v = Number(b[k] ?? TH[k]);
    if (!Number.isInteger(v) || !((v === 0 && hi === 100) || (v >= lo && v <= hi))) return `${k} must be a whole number between ${lo} and ${hi}${hi === 100 ? ', or off' : ''}`;
    next[k] = v;
  }
  Object.assign(TH, next); acfg().thresholds = { ...(acfg().thresholds || {}), ...next }; persistConf(); return null;
}
setTimeout(checkAlerts, 15000).unref(); setInterval(checkAlerts, CHECK_MS).unref();

async function doAction(s, action, who, opts = {}) {
  if (action !== 'backup' && !(s.actions || ['restart']).includes(action)) return { status: 403, body: { error: 'action not allowed' } };
  if (busy.has(s.name)) return { status: 409, body: { error: 'another action is running for this service' } };
  busy.add(s.name);
  try {
    const ref = action === 'deploy' && opts.ref ? String(opts.ref) : '';
    if (ref && !TAG_RE.test(ref)) return { status: 400, body: { error: 'invalid version' } };
    audit(who, `${action} ${s.name}${ref ? ' @' + ref : ''}${opts.rollback ? ' (rollback)' : ''}`);
    if (action === 'deploy') {
      if (!s.deployApp) return { status: 400, body: { error: 'no deploy configured' } };
      vcache.delete(s.deployApp);
      const from = await runningVersion(s.deployApp);
      let backup = null;
      if (s.backup && opts.backup !== false) {
        const b = await makeBackup(s, 'pre-deploy');
        if (!b.ok) { addHistory({ app: s.name, kind: opts.rollback ? 'rollback' : 'deploy', ref: ref || 'latest', from, to: from, ok: false, who, note: 'aborted: backup failed: ' + b.error }); if (opts.log) opts.log(`Deploy aborted: pre-deploy backup failed (${b.error}). Nothing was changed.\n`); return { status: 200, body: { ok: false, output: `Deploy aborted: pre-deploy backup failed (${b.error}). Nothing was changed.` } }; }
        backup = b.file; if (opts.log) opts.log(`Backup before deploy: ${backup}\n`);
      }
      await sites.settled(appDir(s.deployApp));
      const args = ['deploy', s.deployApp, ...(ref ? ['--ref', ref] : []), ...(opts.force ? ['--force'] : [])], how = { timeout: 600000, env: VPSCTL_ENV() };
      const r = await (opts.log ? runLive(conf.vpsctl || 'vpsctl', args, how, opts.log) : run(conf.vpsctl || 'vpsctl', args, how));
      const out = (r.stdout + r.stderr);
      vcache.delete(s.deployApp);
      const to = await runningVersion(s.deployApp);
      const rolledBack = /AUTO-ROLLBACK: succeeded/.test(out);
      addHistory({ app: s.name, kind: opts.rollback ? 'rollback' : 'deploy', ref: ref || 'latest', from, to, ok: r.ok, rolledBack, who, backup, output: out.slice(-1500) });
      if (!r.ok) pushAlert('alert', 'deploy:' + s.name, `Deploy of ${s.label}${ref ? ' ' + ref : ''} failed${rolledBack ? ' and was rolled back automatically' : ''}`, out.slice(-300));
      return { status: 200, body: { ok: r.ok, output: ((backup ? `Backup before deploy: ${backup}\n` : '') + out).slice(-6000) } };
    }
    if (action === 'backup') {
      const b = await makeBackup(s, 'manual');
      addHistory({ app: s.name, kind: 'backup', ok: b.ok, who, backup: b.file, note: b.error });
      return { status: 200, body: { ok: b.ok, output: b.ok ? `Backup saved: ${b.file}${b.offsite === true ? ' (uploaded off-site)' : b.offsite === false ? `\nOff-site upload FAILED: ${b.offsiteError}` : ''}` : `Backup failed: ${b.error}` } };
    }
    const r = await run('sudo', ['-n', 'systemctl', action, s.unit], { timeout: 60000 });
    return { status: 200, body: { ok: r.ok, output: (r.stdout + r.stderr).trim() } };
  } finally { busy.delete(s.name); }
}

const metrics = require('./metrics')({ loadJson, saveJson, run, conf });
const system = require('./system')({ run, conf });
const doms = require('./domains')({ conf, run, DATA, loadJson, saveJson, audit, byName });
const jobs = require('./jobs')({ audit, loadJson, saveJson });
const bw = require('./bandwidth')({ loadJson, saveJson, conf, evaluate });
const uptime = require('./uptime')({ loadJson, saveJson });
const ops = require('./ops')({ conf, run, evaluate, doms, jobs, uptime });
const projects = require('./projects')({ conf, run, jobs });
const tasks = require('./tasks')({ DATA, loadJson, saveJson, audit, pushAlert });
const databases = require('./databases')({ jobs });
const apps = require('./apps')({ databases, conf, run, loadJson, saveJson, persistConf, audit, busy, probe, makeBackup, pushAlert, doms, byName });
const runners = require('./runners')({ DATA, loadJson, saveJson, audit, jobs, apps });
const sites = require('./sites')({ conf, run, DATA, loadJson, saveJson, audit, jobs, doms, apps, runners, projects, byName, busy, probe, makeBackup, pushAlert, doAction, appDir });
const activity = require('./activity')({ run, jobs, tasks, getHistory: () => history, ops, conf });

// Scheduled backups (default: daily) + alert when an app has no recent backup.
const BK_HOURS = (conf.backups && conf.backups.intervalHours) || 24;
async function autoBackups() {
  for (const s of conf.services) {
    if (!s.backup || s.backup.auto === false) continue;
    const last = listBackups(s.name)[0]; const age = last ? Date.now() - last.mtime : Infinity;
    if (age > BK_HOURS * 3600e3 && !busy.has(s.name)) {
      busy.add(s.name);
      try {
        const b = await makeBackup(s, 'auto');
        addHistory({ app: s.name, kind: 'backup', ok: b.ok, who: 'scheduler', backup: b.file, note: b.error || b.offsiteError });
        if (!b.ok) pushAlert('alert', 'backupfail:' + s.name, `Scheduled backup of ${s.label || s.name} failed`, b.error);
        else if (b.offsite === false) pushAlert('alert', 'offsite:' + s.name, `Off-site upload of ${s.label || s.name} backup failed`, b.offsiteError);
      } finally { busy.delete(s.name); }
    }
    const l2 = listBackups(s.name)[0];
    evaluate('backup:' + s.name, !l2 || Date.now() - l2.mtime > BK_HOURS * 2.5 * 3600e3, `${s.label || s.name} has no recent backup`, `Newest backup is older than ${Math.round(BK_HOURS * 2.5)}h`, 1);
  }
}
setTimeout(autoBackups, 60000).unref(); setInterval(autoBackups, 30 * 60e3).unref();

// ---------- auth ----------
const sessions = new Map(); // token -> expiry
const passkeySessions = new Map(); // token -> id of the passkey that opened it, so removing the passkey ends the session
const fails = new Map();    // ip -> {n, until}
const SESSION_MS = 12 * 3600e3;
const cookie = (req) => Object.fromEntries((req.headers.cookie || '').split(/;\s*/).filter(Boolean).map((c) => { const i = c.indexOf('='); return [c.slice(0, i), c.slice(i + 1)]; }));
const authed = (req) => { const t = cookie(req).vd; const e = t && sessions.get(t); if (e && e > Date.now()) return t; if (t) sessions.delete(t); return null; };
function openSession(req, res, passkey) {
  const now = Date.now(); for (const [t, e] of sessions) if (e < now) { sessions.delete(t); passkeySessions.delete(t); }
  const t = crypto.randomBytes(32).toString('hex'); sessions.set(t, now + SESSION_MS); if (passkey) passkeySessions.set(t, passkey);
  const secure = req.headers['x-forwarded-proto'] === 'https' || req.headers['cf-visitor'] ? '; Secure' : '';
  return send(res, 200, { ok: true }, { 'Set-Cookie': `vd=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}${secure}` });
}
const passkeys = require('./passkeys')({ loadJson, saveJson, audit });
const clientIp = (req) => req.headers['cf-connecting-ip'] || req.socket.remoteAddress;

// ---------- http ----------
const send = (res, status, body, headers = {}) => {
  const isStr = typeof body === 'string';
  res.writeHead(status, {
    'Content-Type': isStr ? 'text/html; charset=utf-8' : 'application/json',
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
    ...headers,
  });
  res.end(isStr ? body : JSON.stringify(body));
};

// ---------- static frontend (Vite build) ----------
const DIST = path.join(ROOT, 'web', 'dist');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.map': 'application/json' };
function serveStatic(p, res) {
  let rel; try { rel = decodeURIComponent(p); } catch { return send(res, 400, { error: 'bad path' }); }
  let file = path.normalize(path.join(DIST, rel === '/' ? 'index.html' : rel));
  if (file !== DIST && !file.startsWith(DIST + path.sep)) return send(res, 403, { error: 'forbidden' });
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html'); // SPA fallback
  if (!fs.existsSync(file)) return send(res, 503, 'Frontend not built. Run: cd web && npm run build');
  const ext = path.extname(file);
  const immutable = file.includes(path.sep + 'assets' + path.sep);
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-store',
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; font-src 'self'; frame-ancestors 'none'",
  });
  fs.createReadStream(file).pipe(res);
}

const readBody = (req, max = 10000) => new Promise((resolve) => {
  let b = ''; req.on('data', (c) => { b += c; if (b.length > max) req.destroy(); });
  req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch { resolve({}); } });
});

const CLI_FILES = { '/cli/install.sh': 'install.sh', '/cli/vpsdash.js': 'vpsdash.js' };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    if (req.method === 'GET' && CLI_FILES[p]) { // the runner CLI and its installer; nothing secret in them
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end(fs.readFileSync(path.join(ROOT, 'cli', CLI_FILES[p])));
    }
    if (req.method === 'GET' && !p.startsWith('/api/')) return serveStatic(p, res);

    if (p === '/api/login' && req.method === 'POST') {
      const ip = clientIp(req); const f = fails.get(ip) || { n: 0, until: 0 };
      if (f.until > Date.now()) return send(res, 429, { error: 'Too many attempts. Try again later.' });
      const { password } = await readBody(req);
      if (typeof password === 'string' && checkPw(password, conf.passwordHash)) {
        fails.delete(ip);
        audit(ip, 'login ok');
        return openSession(req, res);
      }
      f.n++; if (f.n >= 5) { f.until = Date.now() + 15 * 60e3; f.n = 0; } fails.set(ip, f);
      audit(ip, 'login FAILED');
      await new Promise((r) => setTimeout(r, 800));
      return send(res, 401, { error: 'Wrong password' });
    }

    if (p === '/api/login/methods' && req.method === 'GET') return send(res, 200, { passkey: passkeys.available(req) });
    if (p === '/api/login/passkey/options' && req.method === 'POST') { const r = passkeys.loginOptions(req); return send(res, r.status, r.body); }
    if (p === '/api/login/passkey' && req.method === 'POST') {
      const r = passkeys.login(await readBody(req), clientIp(req)); if (r.status !== 200) return send(res, r.status, r.body);
      fails.delete(clientIp(req)); return openSession(req, res, r.id);
    }

    if (p.startsWith('/api/runner/')) return await runners.handle(req, res, url, send); // bearer-token auth of its own

    const tok = authed(req);
    if (!tok) return send(res, 401, { error: 'unauthorized' });

    if (req.method === 'POST') { // CSRF guard on every state-changing call
      const o = req.headers.origin;
      if (req.headers['x-vpsdash'] !== '1' || (o && new URL(o).host !== req.headers.host)) return send(res, 403, { error: 'bad origin' });
    }
    if (p === '/api/logout' && req.method === 'POST') { sessions.delete(tok); passkeySessions.delete(tok); return send(res, 200, { ok: true }, { 'Set-Cookie': 'vd=; Max-Age=0; Path=/' }); }

    // ----- passkeys -----
    if (p === '/api/passkeys' && req.method === 'GET') return send(res, 200, passkeys.list(req));
    if (p === '/api/passkeys/options' && req.method === 'POST') { const r = passkeys.registerOptions(req, tok); return send(res, r.status, r.body); }
    if (p === '/api/passkeys' && req.method === 'POST') { const r = passkeys.register(await readBody(req), tok, clientIp(req)); return send(res, r.status, r.body); }
    if (p === '/api/passkeys/delete' && req.method === 'POST') {
      const { id } = await readBody(req); if (!passkeys.remove(id, clientIp(req))) return send(res, 404, { error: 'unknown passkey' });
      for (const [t, k] of passkeySessions) if (k === id && t !== tok) { sessions.delete(t); passkeySessions.delete(t); } // e.g. a lost phone
      return send(res, 200, { ok: true });
    }

    if (p === '/api/state' && req.method === 'GET') {
      const [system, services] = await Promise.all([systemInfo(), Promise.all(conf.services.map(serviceInfo))]);
      return send(res, 200, { system, services, links: conf.links || [], activeJobs: activity.runningCount(), activeAlerts: activeAlerts().filter((a) => !a.muted).length, version: VERSION });
    }
    let m;
    if ((m = p.match(/^\/api\/services\/([\w.-]+)\/logs$/)) && req.method === 'GET') {
      const s = byName(m[1]); if (!s) return send(res, 404, { error: 'unknown service' });
      const n = Math.min(Math.max(parseInt(url.searchParams.get('n') || '100', 10) || 100, 10), 500);
      const r = await run('sudo', ['-n', 'journalctl', '-u', s.unit, '-n', String(n), '--no-pager', '-o', 'short-iso']);
      return send(res, 200, { output: r.stdout || r.stderr });
    }
    if ((m = p.match(/^\/api\/services\/([\w.-]+)\/history$/)) && req.method === 'GET') {
      const s = byName(m[1]); if (!s) return send(res, 404, { error: 'unknown service' });
      return send(res, 200, { history: history.filter((h) => h.app === s.name).slice(-40).reverse() });
    }
    if ((m = p.match(/^\/api\/services\/([\w.-]+)\/check$/)) && req.method === 'GET') {
      const s = byName(m[1]); if (!s || !s.deployApp) return send(res, 404, { error: 'unknown service' });
      const r = await run(conf.vpsctl || 'vpsctl', ['check', s.deployApp], { timeout: 30000, env: VPSCTL_ENV() });
      const o = Object.fromEntries(r.stdout.trim().split('\t').map((kv) => kv.split('=')));
      return send(res, 200, { branch: o.branch || '', ahead: +o.ahead || 0, behind: +o.behind || 0, dirty: +o.dirty || 0, backup: !!s.backup });
    }
    if ((m = p.match(/^\/api\/services\/([\w.-]+)\/backups$/)) && req.method === 'GET') {
      const s = byName(m[1]); if (!s) return send(res, 404, { error: 'unknown service' });
      return send(res, 200, { backups: s.backup ? listBackups(s.name) : [], config: s.backup || null, postgres: apps.dbName(s.name), offsite: off.info(), intervalHours: BK_HOURS });
    }
    if ((m = p.match(/^\/api\/services\/([\w.-]+)\/backup-config$/)) && req.method === 'POST') {
      const s = byName(m[1]); if (!s) return send(res, 404, { error: 'unknown service' });
      const err = saveBackupConfig(s, await readBody(req)); audit(clientIp(req), `backup-config ${s.name}`);
      return err ? send(res, 400, { error: err }) : send(res, 200, { ok: true });
    }
    if ((m = p.match(/^\/api\/services\/([\w.-]+)\/restore$/)) && req.method === 'POST') {
      const s = byName(m[1]); if (!s) return send(res, 404, { error: 'unknown service' });
      const b = await readBody(req); const r = await restoreBackup(s, String(b.file || ''), clientIp(req)); return send(res, r.status, r.body);
    }
    if (p === '/api/offsite/test' && req.method === 'POST') {
      if (!off.enabled()) return send(res, 200, { ok: false, error: 'Off-site storage is not configured (see config.json → offsite)' });
      return send(res, 200, await off.test());
    }
    if ((m = p.match(/^\/api\/services\/([\w.-]+)\/backups\/([\w.-]+\.gz)$/)) && req.method === 'GET') {
      const s = byName(m[1]); const f = m[2];
      if (!s || !s.backup || !f.startsWith(s.name + '-') || f.includes('..')) return send(res, 404, { error: 'not found' });
      const fp = path.join(BACKUPS, s.name, f);
      if (!fs.existsSync(fp)) return send(res, 404, { error: 'not found' });
      res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': fs.statSync(fp).size, 'Content-Disposition': `attachment; filename="${f}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return fs.createReadStream(fp).pipe(res);
    }
    if (p === '/api/alerts/telegram' && req.method === 'POST') {
      const b = await readBody(req); const a = acfg(); const token = String(b.botToken || '').trim() || (a.telegram && a.telegram.botToken) || '';
      const chatId = String(b.chatId || '').trim();
      if (!TOKEN_RE.test(token)) return send(res, 400, { error: 'That doesn’t look like a bot token (123456:ABC…). Create one with @BotFather.' });
      if (!CHAT_RE.test(chatId)) return send(res, 400, { error: 'Chat ID should be a number (or @channelname)' });
      const me = await tg(token, 'getMe'); if (!me.ok) return send(res, 400, { error: 'Telegram rejected the token: ' + (me.description || 'unknown error') });
      a.telegram = { botToken: token, chatId }; persistConf(); botNameCache = { token, name: me.result.username };
      audit(clientIp(req), 'telegram configured');
      return send(res, 200, { ok: true, bot: me.result.username });
    }
    if (p === '/api/alerts/telegram/detect' && req.method === 'POST') {
      const b = await readBody(req); const a = acfg(); const token = String(b.botToken || '').trim() || (a.telegram && a.telegram.botToken) || '';
      if (!TOKEN_RE.test(token)) return send(res, 400, { error: 'Enter the bot token first' });
      const j = await tg(token, 'getUpdates', { timeout: 0, limit: 100 });
      if (!j.ok) return send(res, 200, { ok: false, error: j.description || 'Telegram error' });
      const chats = new Map();
      for (const u of j.result) { const c = (u.message || u.edited_message || u.channel_post || (u.my_chat_member && u.my_chat_member) || {}).chat; if (c) chats.set(c.id, { id: String(c.id), type: c.type, name: c.title || [c.first_name, c.last_name].filter(Boolean).join(' ') || (c.username ? '@' + c.username : String(c.id)) }); }
      return send(res, 200, { ok: true, chats: [...chats.values()] });
    }
    if (p === '/api/alerts/webhook' && req.method === 'POST') {
      const b = await readBody(req); let u; try { u = new URL(String(b.url || '').trim()); } catch { return send(res, 400, { error: 'Enter a full URL, e.g. https://hooks.slack.com/services/…' }); }
      if (!/^https?:$/.test(u.protocol)) return send(res, 400, { error: 'URL must start with http:// or https://' });
      acfg().webhookUrl = u.toString(); persistConf(); audit(clientIp(req), 'webhook configured');
      return send(res, 200, { ok: true });
    }
    if (p === '/api/alerts/disconnect' && req.method === 'POST') {
      const b = await readBody(req); const a = acfg();
      if (b.channel === 'telegram') delete a.telegram; else if (b.channel === 'webhook') delete a.webhookUrl; else return send(res, 400, { error: 'unknown channel' });
      persistConf(); audit(clientIp(req), `${b.channel} disconnected`); return send(res, 200, { ok: true });
    }
    if (p === '/api/alerts/test' && req.method === 'POST') {
      const b = await readBody(req); const msg = `✅ Kuro @ ${host}: test notification — alerts will arrive here.`;
      const r = b.channel === 'telegram' ? await sendTelegram(msg) : b.channel === 'webhook' ? await sendWebhook(msg) : { ok: false, error: 'unknown channel' };
      return send(res, 200, r);
    }
    if (p === '/api/alerts/thresholds' && req.method === 'POST') {
      const err = setThresholds(await readBody(req)); if (err) return send(res, 400, { error: err });
      audit(clientIp(req), 'alert thresholds updated'); return send(res, 200, { ok: true });
    }
    if (p === '/api/alerts/mute' && req.method === 'POST') {
      const b = await readBody(req); const key = String(b.key || '');
      if (!alertState.has(key) && !(key in mutes)) return send(res, 404, { error: 'unknown alert' });
      const h = Number(b.hours);
      if (b.unmute === true) delete mutes[key]; else if (h >= 0 && h <= 24 * 90) mutes[key] = h ? Date.now() + h * 3600e3 : 0; else return send(res, 400, { error: 'bad duration' });
      saveJson('mutes.json', mutes); audit(clientIp(req), `${b.unmute === true ? 'unmute' : 'mute'} ${key}`); return send(res, 200, { ok: true });
    }
    if (p === '/api/alerts' && req.method === 'GET') {
      return send(res, 200, { events: alertLog.slice().reverse(), active: activeAlerts(), mutes: Object.keys(mutes).filter(isMuted).map((key) => ({ key, until: mutes[key] })), thresholds: TH, defaults: TH_DEFAULTS, channels: channels(), config: await alertConfigView() });
    }
    if ((m = p.match(/^\/api\/services\/([\w.-]+)\/versions$/)) && req.method === 'GET') {
      const s = byName(m[1]); if (!s) return send(res, 404, { error: 'unknown service' });
      const v = await getVersions(s);
      return v ? send(res, 200, v) : send(res, 404, { error: 'no versions available' });
    }
    if ((m = p.match(/^\/api\/services\/([\w.-]+)\/(restart|start|stop|deploy|backup)$/)) && req.method === 'POST') {
      const s = byName(m[1]); if (!s) return send(res, 404, { error: 'unknown service' });
      const body = await readBody(req);
      const r = await doAction(s, m[2], clientIp(req), { ref: body.ref, backup: body.backup, rollback: body.rollback === true });
      return send(res, r.status, r.body);
    }
    if ((m = p.match(/^\/api\/services\/([\w.-]+)\/domains$/)) && req.method === 'GET') {
      if (!byName(m[1])) return send(res, 404, { error: 'unknown service' });
      return send(res, 200, await doms.forService(m[1]));
    }
    if (p === '/api/domains' && req.method === 'POST') {
      const b = await readBody(req); const r = await doms.addPrimary(b, clientIp(req)); return send(res, r.status, r.body);
    }
    if (p === '/api/domains/alias' && req.method === 'POST') {
      const b = await readBody(req); const r = await doms.addAlias(b, clientIp(req)); return send(res, r.status, r.body);
    }
    if ((m = p.match(/^\/api\/domains\/(\w+)\/(update|delete|cert)$/)) && req.method === 'POST') {
      const b = await readBody(req);
      const r = m[2] === 'update' ? await doms.update(m[1], b, clientIp(req)) : m[2] === 'delete' ? await doms.remove(m[1], clientIp(req)) : await doms.issueCert(m[1], clientIp(req));
      return send(res, r.status, r.body);
    }
    // ----- the projects behind the domains -----
    if (p === '/api/sites' && req.method === 'GET') return send(res, 200, await sites.list(url.searchParams.get('fresh') === '1'));
    if ((m = p.match(/^\/api\/sites\/(\w+)\/suggest$/)) && req.method === 'GET') { const r = await sites.suggest(m[1], url.searchParams.get('dir')); return send(res, r.status, r.body); }
    if ((m = p.match(/^\/api\/sites\/(\w+)\/(deploy|link|unlink)$/)) && req.method === 'POST') {
      const b = await readBody(req), who = clientIp(req);
      const r = m[2] === 'deploy' ? sites.deploy(m[1], b, who) : m[2] === 'link' ? await sites.link(m[1], b, who) : sites.unlink(m[1], who);
      return send(res, r.status, r.body);
    }
    // ----- domains overview, certs, security, firewall -----
    if (p === '/api/domains-overview' && req.method === 'GET') return send(res, 200, await ops.domainsOverview());
    if (p === '/api/uptime' && req.method === 'GET') {
      const monitors = (await ops.monitors()).sort((a, b) => (a.ok === false ? -1 : 0) - (b.ok === false ? -1 : 0) || a.host.localeCompare(b.host));
      const c = monitors.filter((m) => m.checked); const avg = (k) => { const v = c.map((m) => m.uptime[k]).filter((x) => x != null); return v.length ? +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(3) : null; };
      return send(res, 200, { monitors, interval: 60, totals: { up: c.filter((m) => m.ok).length, down: c.filter((m) => !m.ok).length, pending: monitors.length - c.length, h24: avg('h24'), d7: avg('d7'), d30: avg('d30'), incidents24h: c.reduce((a, m) => a + m.incidents24h, 0) } });
    }
    if (p === '/api/bandwidth' && req.method === 'GET') return send(res, 200, bw.overview(url.searchParams.get('range') || '24h', url.searchParams.get('iface') || 'all'));
    if (p === '/api/bandwidth/quota' && req.method === 'POST') {
      const err = bw.setQuota(await readBody(req)); if (err) return send(res, 400, { error: err });
      persistConf();
      audit(clientIp(req), 'bandwidth quota updated'); return send(res, 200, { ok: true });
    }
    if (p === '/api/certs/renew' && req.method === 'POST') { const b = await readBody(req); return send(res, 200, { ok: true, job: ops.renew(b.dryRun === true, clientIp(req)).id }); }
    if (p === '/api/firewall' && req.method === 'GET') return send(res, 200, await ops.firewall());
    if (p === '/api/security' && req.method === 'GET') return send(res, 200, await ops.security(url.searchParams.get('fresh') === '1'));
    if (p === '/api/system/updates' && req.method === 'POST') {
      const b = await readBody(req); if (!['refresh', 'security', 'all'].includes(b.mode)) return send(res, 400, { error: 'bad mode' });
      return send(res, 200, { ok: true, job: ops.updates(b.mode, clientIp(req)).id });
    }
    // ----- metrics history, processes, journal -----
    if (p === '/api/metrics' && req.method === 'GET') return send(res, 200, metrics.query(url.searchParams.get('range')));
    if (p === '/api/processes' && req.method === 'GET') return send(res, 200, await system.processes());
    if ((m = p.match(/^\/api\/processes\/(\d+)\/signal$/)) && req.method === 'POST') {
      const b = await readBody(req); const r = system.signal(+m[1], b.signal, b.start); if (r.status === 200) audit(clientIp(req), `SIG${b.signal} pid ${m[1]}`);
      return send(res, r.status, r.body);
    }
    if (p === '/api/logs' && req.method === 'GET') { const r = await system.logs(Object.fromEntries(url.searchParams)); return send(res, r.error ? 400 : 200, r); }
    if (p === '/api/logs/units' && req.method === 'GET') return send(res, 200, await system.units());
    // ----- jobs -----
    if (p === '/api/jobs' && req.method === 'GET') return send(res, 200, { jobs: jobs.list() });
    if ((m = p.match(/^\/api\/jobs\/(\w+)$/)) && req.method === 'GET') { const j = jobs.get(m[1]); return j ? send(res, 200, j) : send(res, 404, { error: 'unknown job' }); }
    // ----- apps built by runners -----
    if (p === '/api/apps' && req.method === 'GET') return send(res, 200, { apps: await apps.list(), runners: runners.list(), active: runners.activeJobs(), postgres: await databases.postgres() });
    if (p === '/api/postgres/install' && req.method === 'POST') return send(res, 200, { ok: true, job: databases.install(clientIp(req)).id });
    if ((m = p.match(/^\/api\/apps\/([a-z0-9-]+)\/database$/)) && req.method === 'GET') { const d = await apps.databaseInfo(m[1]); return d ? send(res, 200, d) : send(res, 404, { error: 'unknown app' }); }
    if (p === '/api/runners/token' && req.method === 'POST') return send(res, 200, runners.newToken(clientIp(req)));
    if ((m = p.match(/^\/api\/runners\/(\w+)\/delete$/)) && req.method === 'POST') return runners.removeRunner(m[1], clientIp(req)) ? send(res, 200, { ok: true }) : send(res, 404, { error: 'unknown runner' });
    if ((m = p.match(/^\/api\/apps\/([a-z0-9-]+)\/env$/)) && req.method === 'GET') { const a = apps.get(m[1]); return a ? send(res, 200, { text: apps.readEnv(a) }) : send(res, 404, { error: 'unknown app' }); }
    if ((m = p.match(/^\/api\/apps\/([a-z0-9-]+)\/(deploy|cancel|rollback|env|database|migrate|delete)$/)) && req.method === 'POST') {
      const b = await readBody(req, 100000), who = clientIp(req);
      const r = m[2] === 'deploy' ? runners.trigger(m[1], String(b.ref || '').trim(), who) : m[2] === 'cancel' ? runners.cancel(m[1], who)
        : m[2] === 'rollback' ? runners.rollback(m[1], b.release, who) : m[2] === 'env' ? apps.setEnv(m[1], b.text, who)
        : m[2] === 'migrate' ? runners.migrate(m[1], who) : m[2] === 'database' ? await apps.addDatabase(m[1], b.type, who)
        : runners.busyWith(m[1]) ? { status: 409, body: { error: 'A deploy of this app is in progress' } } : await apps.remove(m[1], b.confirm, who);
      return send(res, r.status, r.body);
    }
    // ----- projects -----
    if (p === '/api/projects' && req.method === 'GET') return send(res, 200, { ...(await projects.list()), gh: await projects.ghStatus() });
    if (p === '/api/projects/clone' && req.method === 'POST') { const r = projects.clone(await readBody(req), clientIp(req)); return send(res, r.status, r.body); }
    if ((m = p.match(/^\/api\/projects\/([\w.-]+)\/(setup|pull|delete)$/)) && req.method === 'POST') {
      const b = await readBody(req);
      const r = m[2] === 'setup' ? projects.setup(m[1], b, clientIp(req)) : m[2] === 'pull' ? projects.pull(m[1], clientIp(req)) : await projects.remove(m[1], b.confirm, clientIp(req));
      if (m[2] === 'delete') audit(clientIp(req), `project delete ${m[1]}`);
      return send(res, r.status, r.body);
    }
    // ----- activity (all background work) -----
    if (p === '/api/activity' && req.method === 'GET') return send(res, 200, await activity.overview());
    if (p === '/api/activity/log' && req.method === 'GET') { const r = await activity.log(url.searchParams.get('name')); return r ? send(res, 200, r) : send(res, 404, { error: 'unknown log' }); }
    // ----- background tasks -----
    if (p === '/api/tasks' && req.method === 'GET') return send(res, 200, { tasks: tasks.list(), home: process.env.HOME });
    if (p === '/api/tasks' && req.method === 'POST') { const r = tasks.start(await readBody(req), clientIp(req)); return send(res, r.status, r.body); }
    if ((m = p.match(/^\/api\/tasks\/(\w+)\/(stop|rerun|delete)$/)) && req.method === 'POST') {
      const r = m[2] === 'stop' ? tasks.stop(m[1], clientIp(req)) : m[2] === 'rerun' ? tasks.rerun(m[1], clientIp(req)) : tasks.remove(m[1], clientIp(req));
      return send(res, r.status, r.body);
    }
    if ((m = p.match(/^\/api\/tasks\/(\w+)\/log$/)) && req.method === 'GET') {
      const r = tasks.tail(m[1], parseInt(url.searchParams.get('from') || '-1', 10)); return r ? send(res, 200, r) : send(res, 404, { error: 'unknown task' });
    }
    // ----- background terminals -----
    if (p === '/api/terminal/sessions' && req.method === 'POST') { const r = await term.create(await readBody(req), clientIp(req)); return send(res, r.status, r.body); }
    // ----- Claude Code -----
    if (p === '/api/claude/folders' && req.method === 'GET') { const r = claude.folders(url.searchParams.get('dir')); return send(res, r.status, r.body); }
    if (p === '/api/claude/start' && req.method === 'POST') { const r = await claude.start(await readBody(req, 40000), clientIp(req)); return send(res, r.status, r.body); }
    // ----- terminal helpers -----
    if (p === '/api/terminal/dirs' && req.method === 'GET') return send(res, 200, { dirs: projects.termDirs(), sessions: await term.sessions() });
    if (p === '/api/terminal/kill' && req.method === 'POST') { const b = await readBody(req); return send(res, 200, { ok: b.session ? await term.killSession(b.session) : await term.kill(String(b.dir || '')) }); }
    send(res, 404, { error: 'not found' });
  } catch (e) { if (res.headersSent) return; if (e.status) return send(res, e.status, { error: e.message }); console.error(e); send(res, 500, { error: 'server error' }); }
});
const term = require('./terminal')({ server, isAuthed: authed, run, audit, clientIp });
const claude = require('./claude')({ term });
server.listen(conf.port || 4100, conf.host || '127.0.0.1', () => console.log(`vpsdash on ${conf.host || '127.0.0.1'}:${conf.port || 4100}`));
// Exit through process.exit so the 'exit' handlers save buffered metrics and uptime data (a bare signal skips them).
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => process.exit(0));
