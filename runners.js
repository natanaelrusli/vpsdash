// Runners: machines (e.g. a Mac) that build apps and upload the result, in the spirit of GitLab Runner.
//
// The runner always dials out (long poll), so it works behind NAT. The server never sends it commands: a job only says
// "build the app you linked, at this git ref". What to run comes from vpsdash.json in the project on the runner's side.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const POLL_MS = 25e3;          // below the ~60-100s idle limits of nginx and Cloudflare
const LOST_MS = 90e3;          // a building runner that is silent this long is considered gone
const STATS_MAX_AGE = 45e3;    // runners report every 10s; older numbers are not "current"
const PENDING_MS = 3600e3;     // how long a job waits for a runner to come online
const REG_MS = 3600e3;
const MAX_ARTIFACT = 2 * 1024 ** 3;
const MAX_CHUNK = 8 * 1024 ** 2;
const REF_RE = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._\/-]{0,99}$/;

module.exports = function runners({ DATA, loadJson, saveJson, audit, jobs, apps }) {
  const ART = path.join(DATA, 'artifacts');
  fs.rmSync(ART, { recursive: true, force: true }); fs.mkdirSync(ART, { recursive: true, mode: 0o700 }); // uploads never outlive the process
  let db = loadJson('runners.json', []); // [{ id, name, platform, arch, hash, created, lastSeen, apps, spec, statsOff }]
  const save = () => saveJson('runners.json', db);
  setInterval(save, 5 * 60e3).unref();
  const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
  const regTokens = new Map(); // hash -> expiry; single use
  const polling = new Map();   // runner id -> last poll time
  const loads = new Map();     // runner id -> { ts, ...latest load }; not worth keeping across restarts
  const waiters = new Set();   // parked polls
  const active = new Map();    // job id -> { id, app, ref, runner, state, seen, canceled, tail, job, manifest }
  const isOnline = (r) => Date.now() - (polling.get(r.id) || 0) < POLL_MS + 15e3 || [...active.values()].some((j) => j.runner === r.id && j.state === 'building'); // no polls during a build
  const activeFor = (app) => [...active.values()].find((j) => j.app === app && j.state !== 'done');

  // ---------- jobs ----------
  function open(app, { ref = '', runner = null, state, who, title }) {
    const job = jobs.open(title || `Deploy ${app}${ref ? ' @ ' + ref : ''}`, who, 'deploy');
    const j = { id: job.id, app, ref, runner, state, seen: Date.now(), started: Date.now(), canceled: false, tail: '', job };
    active.set(j.id, j); return j;
  }
  function done(j, ok) {
    if (j.state === 'done') return;
    j.state = 'done'; j.ok = ok; j.job.finish(ok);
    fs.rm(path.join(ART, j.id), { force: true }, () => {});
    setTimeout(() => active.delete(j.id), 10 * 60e3).unref(); // the runner still reads the outcome
  }
  const say = (j, t) => { j.tail += t; j.job.log(t); }; // server-side output, also streamed back to the runner
  setInterval(() => {
    for (const j of active.values()) {
      if (j.state === 'pending' && Date.now() - j.started > PENDING_MS) { say(j, 'No runner picked this up within an hour.\n'); done(j, false); }
      if (j.state === 'building' && Date.now() - j.seen > LOST_MS) { say(j, '\nLost contact with the runner.\n'); j.canceled = true; done(j, false); }
    }
  }, 10e3).unref();

  function claim(runner, linked) {
    const j = [...active.values()].find((x) => x.state === 'pending' && linked.includes(x.app)); if (!j) return null;
    Object.assign(j, { state: 'building', runner: runner.id, seen: Date.now() }); j.job.log(`Building on ${runner.name}\n`);
    return { id: j.id, app: j.app, ref: j.ref };
  }
  const wake = () => { for (const w of [...waiters]) w.tryClaim(); };

  // ---------- dashboard side ----------
  function newToken(who) {
    for (const [k, e] of regTokens) if (e < Date.now()) regTokens.delete(k);
    const token = 'vdr_' + crypto.randomBytes(20).toString('hex'); regTokens.set(sha(token), Date.now() + REG_MS);
    audit(who, 'runner registration token created'); return { token, expires: Date.now() + REG_MS };
  }
  function removeRunner(id, who) {
    const r = db.find((x) => x.id === id); if (!r) return false;
    db = db.filter((x) => x !== r); loads.delete(id); save(); audit(who, `runner removed ${r.name}`);
    for (const j of active.values()) if (j.runner === id && j.state === 'building') { say(j, '\nThe runner was removed.\n'); j.canceled = true; done(j, false); }
    for (const w of [...waiters]) if (w.id === id) w.end(401, { error: 'runner was removed' });
    return true;
  }
  function trigger(app, ref, who) {
    const fail = (status, error) => ({ status, body: { error } });
    if (!apps.get(app)) return fail(404, 'unknown app');
    if (ref && !REF_RE.test(ref)) return fail(400, 'Invalid branch, tag or commit');
    if (activeFor(app)) return fail(409, 'A deploy of this app is already in progress');
    if (!db.some((r) => (r.apps || []).includes(app))) return fail(409, 'No runner has this project linked. Run "vpsdash deploy" in the project folder.');
    const j = open(app, { ref: ref || '', state: 'pending', who });
    j.job.log('Waiting for a runner…\n'); wake();
    return { status: 200, body: { ok: true, job: j.id } };
  }
  /** Work on an app that needs no runner, but must not overlap with a deploy. */
  function onServer(app, title, who, fn) {
    if (!apps.get(app)) return { status: 404, body: { error: 'unknown app' } };
    if (activeFor(app)) return { status: 409, body: { error: 'A deploy of this app is already in progress' } };
    const j = open(app, { state: 'deploying', who, title });
    fn((t) => say(j, t)).catch((e) => { say(j, e.message); return false; }).then((ok) => done(j, ok));
    return { status: 200, body: { ok: true, job: j.id } };
  }
  const rollback = (app, release, who) => onServer(app, `Roll back ${app}`, who, (log) => apps.rollback(app, String(release), log));
  const migrate = (app, who) => onServer(app, `Migrate the database of ${app}`, who, (log) => apps.migrate(app, log));
  function cancel(app, who) {
    const j = activeFor(app); if (!j) return { status: 404, body: { error: 'Nothing is running' } };
    if (j.state === 'deploying') return { status: 409, body: { error: 'Already switching over on the server; roll back afterwards instead' } };
    audit(who, `cancel deploy ${app}`); say(j, '\nCanceled.\n'); j.canceled = true; done(j, false);
    return { status: 200, body: { ok: true } };
  }
  const loadOf = (id) => { const l = loads.get(id); return l && Date.now() - l.ts < STATS_MAX_AGE ? l : null; };
  const list = () => db.map(({ hash, ...r }) => ({ ...r, load: r.statsOff ? null : loadOf(r.id), apps: (r.apps || []).filter(apps.get), online: isOnline(r) }));
  const activeJobs = () => Object.fromEntries([...active.values()].filter((j) => j.state !== 'done').map((j) => [j.app, { id: j.id, state: j.state }]));

  // ---------- runner side (bearer token, no cookies) ----------
  const body = (req, max) => new Promise((resolve, reject) => {
    const parts = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > max) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); } else parts.push(c); });
    req.on('end', () => resolve(Buffer.concat(parts))); req.on('error', reject);
  });
  const json = async (req) => { try { const v = JSON.parse((await body(req, 1024 ** 2)).toString() || '{}'); return v && typeof v === 'object' ? v : {}; } catch (e) { if (e.status) throw e; return {}; } };
  const str = (v, n) => (typeof v === 'string' ? v.replace(/[\x00-\x1f]/g, ' ').slice(0, n) : '');
  const strList = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 200) : []);
  const num = (v, max = Number.MAX_SAFE_INTEGER) => (Number.isFinite(v) && v >= 0 ? Math.min(v, max) : null);
  const fileSha = (f) => new Promise((resolve, reject) => { const h = crypto.createHash('sha256'); fs.createReadStream(f).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject); });

  async function handle(req, res, url, send) {
    const p = url.pathname.slice('/api/runner'.length), M = req.method;
    if (p === '/register' && M === 'POST') {
      const b = await json(req), h = sha(String(b.token || '')), exp = regTokens.get(h);
      if (!exp || exp < Date.now()) return send(res, 401, { error: 'Registration token is invalid or expired. Create a new one in the dashboard under Apps → Add runner.' });
      regTokens.delete(h);
      const token = 'vdk_' + crypto.randomBytes(32).toString('hex');
      const r = { id: crypto.randomBytes(4).toString('hex'), name: str(b.name, 60) || 'runner', platform: str(b.platform, 20), arch: str(b.arch, 20), hash: sha(token), created: Date.now(), lastSeen: Date.now(), apps: [] };
      db.push(r); save(); audit(r.name, 'runner registered');
      return send(res, 200, { id: r.id, token, name: r.name });
    }
    const h = sha((req.headers.authorization || '').replace(/^Bearer /, '')); // random 256-bit tokens, compared by hash
    const me = db.find((r) => r.hash === h); if (!me) return send(res, 401, { error: 'This runner is not registered (anymore)' });
    me.lastSeen = Date.now(); const who = `runner:${me.name}`;

    if (p === '/whoami' && M === 'GET') return send(res, 200, { id: me.id, name: me.name, server: os.hostname(), platform: process.platform, arch: process.arch });
    if (p === '/unregister' && M === 'POST') { removeRunner(me.id, who); return send(res, 200, { ok: true }); }
    if (p === '/apps' && M === 'GET') return send(res, 200, { apps: (await apps.list()).map((a) => ({ name: a.name, port: a.port, state: a.state, current: a.releases.find((r) => r.id === a.current) || null, url: apps.url(a.name) })) });
    if (p === '/apps' && M === 'POST') {
      const r = await apps.create((await json(req)).name, who);
      if (r.status === 200 && !(me.apps ||= []).includes(r.body.name)) { me.apps.push(r.body.name); save(); }
      return send(res, r.status, r.body);
    }
    if (p === '/database' && M === 'GET') return send(res, 200, { problem: await apps.databaseProblem(url.searchParams.get('app'), url.searchParams.get('type')) });
    if (p === '/poll' && M === 'POST') {
      const b = await json(req), linked = strList(b.apps), off = b.stats === false;
      if (off !== !!me.statsOff) { me.statsOff = off; if (off) loads.delete(me.id); save(); }
      polling.set(me.id, Date.now()); if (linked.join() !== (me.apps || []).join()) { me.apps = linked; save(); }
      const w = { id: me.id, end(status, v) { clearTimeout(w.t); waiters.delete(w); polling.set(me.id, Date.now()); send(res, status, v); }, tryClaim() { const job = claim(me, linked); if (job) w.end(200, { job }); return !!job; } };
      if (w.tryClaim()) return;
      w.t = setTimeout(() => w.end(200, { job: null }), POLL_MS); waiters.add(w);
      res.on('close', () => { clearTimeout(w.t); waiters.delete(w); });
      return;
    }
    if (p === '/stats' && M === 'POST') {
      const b = await json(req), s = b.spec || {}, l = b.load || {};
      const spec = { os: str(s.os, 80), model: str(s.model, 80), cpu: str(s.cpu, 80), cores: str(s.cores, 80), gpu: str(s.gpu, 80), node: str(s.node, 20), threads: num(s.threads), memory: num(s.memory) };
      if (JSON.stringify(spec) !== JSON.stringify(me.spec)) { me.spec = spec; save(); }
      loads.set(me.id, { ts: Date.now(), cpu: num(l.cpu, 100), avg: (Array.isArray(l.avg) ? l.avg : []).slice(0, 3).map((v) => num(v) ?? 0), uptime: num(l.uptime), memUsed: num(l.memUsed), swapUsed: num(l.swapUsed), swapTotal: num(l.swapTotal), diskTotal: num(l.diskTotal), diskFree: num(l.diskFree) });
      return send(res, 200, { ok: true });
    }
    if (p === '/jobs' && M === 'POST') { // "vpsdash deploy" on the runner
      const app = str((await json(req)).app, 40);
      if (!apps.get(app)) return send(res, 404, { error: `Unknown app ${app}. Run "vpsdash init" in the project folder first.` });
      if (activeFor(app)) return send(res, 409, { error: 'A deploy of this app is already in progress' });
      return send(res, 200, { id: open(app, { runner: me.id, state: 'building', who }).id, app });
    }
    const m = p.match(/^\/jobs\/(\w+)(?:\/(log|artifact|finish))?$/); const j = m && active.get(m[1]);
    if (!m) return send(res, 404, { error: 'not found' });
    if (!j || j.runner !== me.id) return send(res, 410, { error: 'This deploy no longer exists on the server (the dashboard may have restarted)' });
    if (!m[2] && M === 'GET') { const from = +url.searchParams.get('from') || 0; return send(res, 200, { state: j.state, ok: !!j.ok, text: j.tail.slice(from), next: j.tail.length, url: apps.url(j.app), port: (apps.get(j.app) || {}).port }); }
    j.seen = Date.now();
    if (j.state !== 'building') return send(res, 200, { canceled: j.canceled, state: j.state });
    if (m[2] === 'log' && M === 'POST') { const t = (await json(req)).text; if (typeof t === 'string' && t) j.job.log(t); return send(res, 200, { canceled: j.canceled }); }
    if (m[2] === 'artifact' && M === 'PUT') { // chunks may arrive in any order and may be retried
      const offset = Number(url.searchParams.get('offset')); const buf = await body(req, MAX_CHUNK);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset + buf.length > MAX_ARTIFACT) return send(res, 413, { error: 'Upload is too large (limit 2 GB)' });
      if (j.state !== 'building') return send(res, 200, { canceled: true });
      const fh = await fs.promises.open(path.join(ART, j.id), fs.constants.O_CREAT | fs.constants.O_WRONLY, 0o600);
      try { await fh.write(buf, 0, buf.length, offset); } finally { await fh.close(); }
      return send(res, 200, { canceled: j.canceled });
    }
    if (m[2] === 'finish' && M === 'POST') {
      const b = await json(req);
      if (b.ok !== true) { say(j, `\n${str(b.error, 500) || 'Build failed'}\n`); done(j, false); return send(res, 200, { ok: true }); }
      const bad = apps.checkManifest(b.manifest); if (bad) { say(j, `\n${bad}\n`); done(j, false); return send(res, 400, { error: bad }); }
      j.state = 'deploying'; const file = path.join(ART, j.id);
      const got = await fileSha(file).catch(() => null);
      if (got !== b.sha256) { say(j, '\nUpload is corrupt (checksum mismatch)\n'); done(j, false); return send(res, 400, { error: 'checksum mismatch' }); }
      const { install, database, migrate, release, start, health, persist } = b.manifest, k = b.meta || {};
      const meta = { sha: str(k.sha, 12), branch: str(k.branch, 100), subject: str(k.subject, 200), dirty: k.dirty === true };
      audit(who, `deploy ${j.app} ${meta.sha}`);
      apps.deploy(j.app, { artifact: file, manifest: { install, database, migrate, release, start, health, persist }, meta, by: me.name }, (t) => say(j, t))
        .catch((e) => { say(j, e.message); return false; }).then((ok) => done(j, ok));
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'not found' });
  }
  return { handle, newToken, removeRunner, trigger, rollback, migrate, cancel, list, activeJobs, busyWith: (app) => !!activeFor(app) };
};
