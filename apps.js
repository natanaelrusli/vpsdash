// Apps deployed by runners: each upload becomes a release that is installed, switched to, health-checked and kept for rollback.
//
//   <appsDir>/<name>/releases/<id>/   one directory per release (the last KEEP are kept)
//   <appsDir>/<name>/current          symlink to the live release
//   <appsDir>/<name>/shared/          survives deploys: .env and everything listed under "persist" in vpsdash.json
//
// The app runs as systemd unit vpsdash-app-<name> on its own port, and shows up under Services once it has deployed.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const util = require('util');
const { spawn } = require('child_process');

const NAME_RE = /^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/;
const PERSIST_RE = /^[\w.-]+(\/[\w.-]+)*$/;
const KEEP = 4;
const FIRST_PORT = 4200;
const HEALTH_MS = 60e3;

module.exports = function apps({ conf, run, loadJson, saveJson, persistConf, audit, busy, probe, makeBackup, pushAlert, doms, byName, databases }) {
  const ROOT = (conf.appsDir || path.join(process.env.HOME, 'apps')).replace(/\/$/, '');
  let db = loadJson('apps.json', []); // [{ name, port, created, current, db, releases: [{ id, ts, by, meta, manifest }] }]
  const save = () => saveJson('apps.json', db);
  const get = (name) => db.find((a) => a.name === name) || null;
  const unitOf = (a) => `vpsdash-app-${a.name}`;
  const dirOf = (a) => path.join(ROOT, a.name);
  const relDir = (a, id) => path.join(dirOf(a), 'releases', id);
  const sharedDir = (a) => path.join(dirOf(a), 'shared');
  const sudo = (...args) => run('sudo', ['-n', ...args], { timeout: 60000 });
  const fail = (status, error) => ({ status, body: { error } });

  const portFree = (port) => new Promise((resolve) => {
    const s = net.createServer(); s.once('error', () => resolve(false)); s.listen(port, () => s.close(() => resolve(true)));
  });
  async function pickPort() {
    const taken = new Set([...db.map((a) => a.port), ...conf.services.map((s) => s.port), conf.port]);
    for (let p = FIRST_PORT; p < FIRST_PORT + 1000; p++) if (!taken.has(p) && await portFree(p)) return p;
    throw new Error('no free port');
  }

  let creating = Promise.resolve(); // one at a time, so two new apps never get the same port
  const create = (name, who) => (creating = creating.catch(() => {}).then(async () => {
    if (!NAME_RE.test(name || '')) return fail(400, 'App names use lowercase letters, digits and dashes (max 40)');
    const known = get(name); if (known) return { status: 200, body: { name, port: known.port, created: false } };
    if (byName(name)) return fail(409, `A service called ${name} already exists on this server; pick another app name`);
    const a = { name, port: await pickPort(), created: Date.now(), current: null, releases: [] };
    fs.mkdirSync(path.join(dirOf(a), 'releases'), { recursive: true }); fs.mkdirSync(sharedDir(a), { recursive: true, mode: 0o700 });
    db.push(a); save(); audit(who, `app create ${name} (port ${a.port})`);
    return { status: 200, body: { name, port: a.port, created: true } };
  }));

  // ---------- environment ----------
  const envFile = (a) => path.join(sharedDir(a), '.env');
  const readEnv = (a) => { try { return fs.readFileSync(envFile(a), 'utf8'); } catch { return ''; } };
  const envOf = (a) => ({ ...databases.env(a.db), ...util.parseEnv(readEnv(a)), PORT: String(a.port) }); // your own DATABASE_URL wins
  // systemd reads quotes and comments differently from dotenv, so it gets a normalised copy.
  function writeUnitEnv(a) {
    const q = (v) => `"${v.replace(/[\\"$`]/g, '\\$&')}"`;
    fs.writeFileSync(path.join(sharedDir(a), 'unit.env'), Object.entries(envOf(a)).map(([k, v]) => `${k}=${q(v)}\n`).join(''), { mode: 0o600 });
  }
  function setEnv(name, text, who) {
    const a = get(name); if (!a) return fail(404, 'unknown app');
    if (typeof text !== 'string') return fail(400, 'missing text');
    const bad = text.split('\n').findIndex((l) => l.trim() && !/^\s*#/.test(l) && !/^\s*[A-Za-z_]\w*\s*=/.test(l));
    if (bad >= 0) return fail(400, `Line ${bad + 1} is not KEY=value`);
    if ('PORT' in util.parseEnv(text)) return fail(400, `PORT is set by Kuro (${a.port}); remove it`);
    fs.writeFileSync(envFile(a), text.replace(/\r/g, ''), { mode: 0o600 }); writeUnitEnv(a);
    audit(who, `app env ${name}`);
    return { status: 200, body: { ok: true } };
  }

  // ---------- releases ----------
  /** Checks the deploy settings a runner sent along (from vpsdash.json). Returns an error or null. */
  function checkManifest(m) {
    if (!m || typeof m !== 'object') return 'missing settings';
    for (const k of ['install', 'migrate', 'release', 'start']) if (m[k] != null && (typeof m[k] !== 'string' || m[k].length > 4000)) return `"${k}" must be a command`;
    if (!m.start || !m.start.trim()) return '"start" is missing in vpsdash.json: the command that starts the app on the server';
    if (m.database && !databases.TYPES.includes(m.database)) return `"database" must be one of: ${databases.TYPES.join(', ')}`;
    if (m.health !== false && (typeof m.health !== 'string' || !/^\/[^\s]*$/.test(m.health))) return '"health" must be a path like "/" or false';
    if (!Array.isArray(m.persist) || m.persist.some((p) => typeof p !== 'string' || !PERSIST_RE.test(p) || p.split('/').some((x) => x === '..' || x === '.') || p === '.env')) return '"persist" must list relative paths, e.g. ["data"]';
    return null;
  }

  /** Run a command in a login shell. `env.VPSDASH_BIN` goes first on the PATH, which the login profile would otherwise reset. */
  function shell(command, cwd, env, log, timeout = 15 * 60e3) {
    return new Promise((resolve) => {
      log(`$ ${command}\n`);
      const p = spawn('bash', ['-lc', (env.VPSDASH_BIN ? 'PATH="$VPSDASH_BIN:$PATH"\n' : '') + command], { cwd, env: { ...process.env, NODE_ENV: 'production', ...env }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
      p.stdout.on('data', (d) => log(d.toString())); p.stderr.on('data', (d) => log(d.toString()));
      const t = setTimeout(() => { log('\n[timed out]\n'); try { process.kill(-p.pid, 'SIGKILL'); } catch {} }, timeout);
      p.on('error', (e) => { clearTimeout(t); log(`[failed to start: ${e.message}]\n`); resolve(false); });
      p.on('close', (code) => { clearTimeout(t); resolve(code === 0); });
    });
  }

  // ---------- database ----------
  const ownDb = (a) => 'DATABASE_URL' in util.parseEnv(readEnv(a));
  /** Why a deploy that wants this kind of database would fail, or null. Asked by the runner before it builds. */
  async function databaseProblem(name, type) {
    const a = get(name); if (!a) return 'unknown app';
    if (a.db && a.db.type !== type) return `${name} already has a ${a.db.type} database, but vpsdash.json asks for ${type}`;
    if (a.db || type !== 'postgres' || ownDb(a) || await databases.postgres()) return null;
    return `vpsdash.json asks for a PostgreSQL database, but the server has no PostgreSQL. ${databases.INSTALL}. To use a database elsewhere, set DATABASE_URL under Apps → ${name} → Environment`;
  }
  async function ensureDb(a, type, log) {
    if (!a.db && ownDb(a)) return log('Using the DATABASE_URL from the environment settings\n');
    const problem = await databaseProblem(a.name, type); if (problem) throw new Error(problem);
    if (a.db) return;
    a.db = await databases.provision(type, a.name, sharedDir(a)); save(); writeUnitEnv(a);
    log(`Created a ${type === 'postgres' ? `PostgreSQL database ${a.db.name}` : 'SQLite database'}; the app gets it as $DATABASE_URL\n`);
  }
  const addDatabase = (name, type, who) => {
    const a = get(name); if (!a) return fail(404, 'unknown app');
    if (!databases.TYPES.includes(type)) return fail(400, 'unknown database type');
    if (a.db) return fail(409, 'This app already has a database');
    if (ownDb(a)) return fail(409, 'Remove DATABASE_URL from the environment first; it would override the new database');
    if (busy.has(name)) return fail(409, 'another action is running for this app');
    audit(who, `app database ${name} ${type}`);
    return exclusive(name, () => {}, async () => {
      try { await ensureDb(a, type, () => {}); } catch (e) { return fail(400, e.message); }
      const s = byName(name); if (s) { backupDb(a, s); persistConf(); }
      return { status: 200, body: { ok: true } };
    });
  };
  /** Back up a new database by default, unless this service already has backups set up. Done once, so it can be turned off. */
  function backupDb(a, s) {
    if (!a.db || a.db.backupSet || (a.db.type === 'sqlite' && !fs.existsSync(a.db.path))) return;
    a.db.backupSet = true; save();
    if (!s.backup) s.backup = a.db.type === 'postgres' ? { type: 'postgres', path: a.db.name, keep: 20 } : { type: 'sqlite', path: a.db.path, keep: 20 };
  }
  async function databaseInfo(name) {
    const a = get(name); if (!a) return null;
    const pg = await databases.postgres(), rel = a.releases.find((r) => r.id === a.current), m = rel && rel.manifest;
    return { type: a.db ? a.db.type : null, name: a.db ? a.db.name || a.db.path : null, port: a.db ? a.db.port || null : null, url: databases.env(a.db).DATABASE_URL || null, overridden: ownDb(a), size: a.db ? await databases.size(a.db) : null, postgres: pg, migrate: (m && m.migrate) || null };
  }
  /** Backup, then the migrations of the given release. The app keeps running on its current version meanwhile. */
  async function backupAndMigrate(a, manifest, dir, log) {
    const s = byName(a.name); let b = null;
    if (s && s.backup) {
      b = await makeBackup(s, 'pre-deploy');
      if (!b.ok) { log(`\n✘ Backup failed (${b.error}). Nothing was migrated.\n`); return false; }
      log(`Backup: ${b.file}\n`);
    }
    for (const k of ['migrate', 'release']) if (manifest[k] && !await shell(manifest[k], dir, envOf(a), log)) {
      log(`\n✘ "${k}" failed. The running version was not switched, but the database may be partly migrated.${b ? ` The backup ${b.file} is under Services → ${a.name} → Backups.` : ''}\n`); return false;
    }
    return true;
  }
  const migrate = (name, log) => exclusive(name, log, async () => {
    const a = get(name), rel = a && a.releases.find((r) => r.id === a.current);
    if (!rel || !rel.manifest.migrate) { log('The live release has no "migrate" command in vpsdash.json.\n'); return false; }
    return backupAndMigrate(a, { migrate: rel.manifest.migrate }, relDir(a, rel.id), log);
  });

  function linkShared(a, dir, manifest) {
    const link = (rel, target) => { fs.rmSync(path.join(dir, rel), { recursive: true, force: true }); fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.symlinkSync(target, path.join(dir, rel)); };
    for (const rel of manifest.persist) {
      const target = path.join(sharedDir(a), rel), shipped = path.join(dir, rel);
      if (!fs.existsSync(target)) { // first deploy: start from what the release contains
        fs.mkdirSync(path.dirname(target), { recursive: true });
        if (fs.existsSync(shipped)) fs.cpSync(shipped, target, { recursive: true }); else fs.mkdirSync(target);
      }
      link(rel, target);
    }
    if (!fs.existsSync(envFile(a))) fs.writeFileSync(envFile(a), '', { mode: 0o600 });
    link('.env', envFile(a));
    writeUnitEnv(a);
  }

  async function installUnit(a) {
    const dir = dirOf(a), dest = `/etc/systemd/system/${unitOf(a)}.service`;
    const text = `# Managed by vpsdash; overwritten on every deploy.
[Unit]
Description=${a.name} (deployed with vpsdash)
After=network.target
StartLimitIntervalSec=0

[Service]
User=${os.userInfo().username}
WorkingDirectory=${dir}/current
Environment=NODE_ENV=production HOST=127.0.0.1
EnvironmentFile=${dir}/shared/unit.env
ExecStart=/bin/bash -l ${dir}/current/.vpsdash-start
Restart=always
RestartSec=3
NoNewPrivileges=yes

[Install]
WantedBy=multi-user.target
`;
    let old = null; try { old = fs.readFileSync(dest, 'utf8'); } catch {}
    if (old === text) return null;
    const tmp = path.join(dir, 'unit.tmp'); fs.writeFileSync(tmp, text);
    let r = await sudo('install', '-m', '644', tmp, dest); fs.unlinkSync(tmp);
    if (r.ok) r = await sudo('systemctl', 'daemon-reload');
    if (r.ok) r = await sudo('systemctl', 'enable', unitOf(a));
    return r.ok ? null : (r.stderr || r.stdout).trim();
  }

  function pointTo(a, id) { // atomic swap
    const tmp = path.join(dirOf(a), 'current.tmp'); fs.rmSync(tmp, { force: true });
    fs.symlinkSync(path.join('releases', id), tmp); fs.renameSync(tmp, path.join(dirOf(a), 'current'));
  }
  const healthUrl = (a, m) => (m.health === false ? undefined : `http://127.0.0.1:${a.port}${m.health}`);

  /** Restart onto a release and wait until it answers. Returns an error or null. */
  async function bringUp(a, rel, log) {
    pointTo(a, rel.id);
    const r = await sudo('systemctl', 'restart', unitOf(a)); if (!r.ok) return `could not restart: ${(r.stderr || r.stdout).trim()}`;
    const show = async () => Object.fromEntries((await run('systemctl', ['show', unitOf(a), '-p', 'ActiveState,NRestarts'])).stdout.trim().split('\n').map((l) => l.split('=')));
    const url = healthUrl(a, rel.manifest), base = +(await show()).NRestarts || 0, t0 = Date.now();
    log(url ? `Waiting for ${url}\n` : 'No health check configured; watching the process for 8s\n');
    let last = 'no answer', refused = 0;
    while (Date.now() - t0 < HEALTH_MS) {
      await new Promise((res) => setTimeout(res, 1500));
      const s = await show();
      if ((+s.NRestarts || 0) - base >= 2) return 'the app keeps crashing on start';
      if (!url) { if (Date.now() - t0 > 8000) return s.ActiveState === 'active' && (+s.NRestarts || 0) === base ? null : `systemd reports it as ${s.ActiveState}`; continue; }
      const h = await probe(url);
      if (h.status >= 200 && h.status < 400 && s.ActiveState === 'active') { log(`Healthy: HTTP ${h.status} in ${h.ms} ms\n`); return null; }
      if (h.status >= 400 && h.status < 500) { // it is up, just not on this path: no point in waiting a minute
        if (++refused >= 5) return `the app is running, but ${rel.manifest.health} answers HTTP ${h.status}. Set "health" in vpsdash.json to a path that answers 200, or to false`;
      } else refused = 0;
      last = h.status ? `HTTP ${h.status}` : 'no answer';
    }
    return `health check failed after ${HEALTH_MS / 1000}s (${last}). The app must listen on $PORT (${a.port}) and "health" in vpsdash.json must return 2xx or 3xx`;
  }

  function registerService(a, rel) {
    let s = byName(a.name);
    if (!s) { s = { name: a.name, label: a.name, unit: unitOf(a), group: 'apps', actions: ['restart', 'start', 'stop'], port: a.port }; conf.services.push(s); }
    const url = healthUrl(a, rel.manifest); if (url) s.health = url; else delete s.health;
    backupDb(a, s);
    persistConf();
  }

  /** Make `rel` live; if it does not come up, go back to the release that was live before. */
  async function activate(a, rel, log) {
    const prev = a.releases.find((r) => r.id === a.current) || null;
    const since = Math.floor(Date.now() / 1000);
    const err = await installUnit(a) || await bringUp(a, rel, log);
    if (!err) { a.current = rel.id; save(); registerService(a, rel); return true; }
    log(`\n✘ ${err}\n`);
    const j = await sudo('journalctl', '-u', unitOf(a), '--since', `@${since}`, '-n', '40', '--no-pager', '-o', 'cat');
    if (j.stdout.trim()) log(`--- app log ---\n${j.stdout.trim()}\n---------------\n`);
    if (prev && prev.id !== rel.id) {
      log(`\nGoing back to release ${prev.id}\n`);
      const e2 = await bringUp(a, prev, log); log(e2 ? `✘ The previous release did not come up either: ${e2}\n` : 'The previous release is live again. Database migrations are not undone.\n');
    } else if (!prev) {
      await sudo('systemctl', 'disable', '--now', unitOf(a)); fs.rmSync(path.join(dirOf(a), 'current'), { force: true });
      await sudo('rm', '-f', `/etc/systemd/system/${unitOf(a)}.service`); await sudo('systemctl', 'daemon-reload');
      log('This was the first deploy, so the app was stopped.\n');
    }
    return false;
  }

  // Service actions, backups and deploys of the same app take turns.
  async function exclusive(name, log, fn) {
    for (let i = 0; busy.has(name); i++) { if (i === 0) log('Waiting for another action on this app to finish…\n'); if (i > 300) { log('Gave up waiting.\n'); return false; } await new Promise((r) => setTimeout(r, 1000)); }
    busy.add(name); try { return await fn(); } finally { busy.delete(name); }
  }

  const deploy = (name, { artifact, manifest, meta, by }, log) => exclusive(name, log, async () => {
    const a = get(name); if (!a) { log('This app was deleted.\n'); return false; }
    const id = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15), dir = relDir(a, id);
    const rel = { id, ts: Date.now(), by, meta, manifest };
    let ok = false;
    try {
      fs.mkdirSync(dir, { recursive: true });
      log(`Unpacking release ${id}\n`);
      const x = await run('tar', ['-xzf', artifact, '-C', dir, '--no-same-owner', '--warning=no-unknown-keyword'], { timeout: 10 * 60e3 });
      if (!x.ok) { log(`Could not unpack: ${x.stderr.slice(-500)}\n`); return false; }
      fs.writeFileSync(path.join(dir, '.vpsdash-start'), manifest.start + '\n');
      if (manifest.database) await ensureDb(a, manifest.database, log);
      linkShared(a, dir, manifest);
      if (manifest.install && !await shell(manifest.install, dir, envOf(a), log)) { log('\n✘ "install" failed. The running version was not touched.\n'); return false; }
      if (!await backupAndMigrate(a, manifest, dir, log)) return false;
      ok = await activate(a, rel, log);
      if (ok) {
        a.releases.push(rel);
        for (const old of a.releases.slice(0, -KEEP)) if (old.id !== a.current) { fs.rmSync(relDir(a, old.id), { recursive: true, force: true }); a.releases = a.releases.filter((r) => r !== old); }
        save();
      }
      return ok;
    } catch (e) { log(`\n✘ ${e.message}\n`); return false; } finally {
      if (!ok) { fs.rmSync(dir, { recursive: true, force: true }); pushAlert('alert', 'deploy:' + name, `Deploy of ${name} failed`, meta && meta.sha ? `${meta.sha} ${meta.subject || ''}` : ''); }
    }
  });

  const rollback = (name, id, log) => exclusive(name, log, async () => {
    const a = get(name), rel = a && a.releases.find((r) => r.id === id); if (!rel) { log('Release not found.\n'); return false; }
    log(`Switching ${name} to release ${id}\n`); return activate(a, rel, log);
  });

  async function remove(name, confirm, who) {
    const a = get(name); if (!a) return fail(404, 'unknown app');
    if (confirm !== name) return fail(400, 'Type the app name to confirm');
    if (busy.has(name)) return fail(409, 'another action is running for this app');
    if (doms.summary(name).length) return fail(409, 'Remove its domains first (Services → Domains)');
    busy.add(name);
    try {
      audit(who, `app delete ${name}`);
      if (fs.existsSync(`/etc/systemd/system/${unitOf(a)}.service`)) {
        const r = await sudo('systemctl', 'disable', '--now', unitOf(a)); if (!r.ok) return fail(500, r.stderr.trim());
        await sudo('rm', '-f', `/etc/systemd/system/${unitOf(a)}.service`); await sudo('systemctl', 'daemon-reload');
      }
      if (a.db) { try { await databases.drop(a.db); } catch (e) { return fail(500, `The app was stopped, but its database could not be deleted: ${e.message}`); } }
      const i = conf.services.findIndex((s) => s.name === name); if (i >= 0) { conf.services.splice(i, 1); persistConf(); }
      fs.rmSync(dirOf(a), { recursive: true, force: true });
      db = db.filter((x) => x !== a); save();
      return { status: 200, body: { ok: true } };
    } finally { busy.delete(name); }
  }

  const list = () => Promise.all(db.map(async (a) => ({
    name: a.name, port: a.port, created: a.created, current: a.current, path: dirOf(a),
    state: a.current ? (await run('systemctl', ['is-active', unitOf(a)])).stdout.trim() : null,
    domains: doms.summary(a.name), database: a.db ? a.db.type : null,
    releases: a.releases.map(({ id, ts, by, meta }) => ({ id, ts, by, meta })).reverse(),
  })));
  const url = (name) => { const d = doms.summary(name).find((x) => x.kind === 'primary'); return d ? `${d.tls ? 'https' : 'http'}://${d.host}` : null; };
  const version = (name) => { const a = get(name), r = a && a.releases.find((x) => x.id === a.current), m = r && r.meta; return m && m.sha ? { tag: '', ahead: 0, sha: m.sha, branch: m.branch || '' } : null; };

  return { shell, databaseProblem, databaseInfo, addDatabase, migrate, dbName: (name) => { const a = get(name); return a && a.db && a.db.type === 'postgres' ? a.db.name : null; }, get, create, setEnv, readEnv, checkManifest, deploy, rollback, remove, list, url, version };
};
