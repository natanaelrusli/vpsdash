#!/usr/bin/env node
// vpsdash runner: builds web apps on this machine and deploys them to the VPS that runs the vpsdash dashboard.
// Zero dependencies. Runs on macOS and Linux. State lives in ~/.vpsdash.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync, execFile, execFileSync } = require('child_process');

const HOME = path.join(os.homedir(), '.vpsdash');
const CONF = path.join(HOME, 'config.json');
const LOG = path.join(HOME, 'runner.log');
const LABEL = 'com.vpsdash.runner';
const MAC = process.platform === 'darwin';
const STATS_MS = 10e3;
const CHUNK = 768 * 1024; // stays under nginx's default 1 MB request limit
const FILE = 'vpsdash.json';

const HELP = `vpsdash: build web apps here, run them on your VPS

  vpsdash deploy [name]      build this folder (uncommitted changes included) and deploy it;
                             the first time it also sets the project up
  vpsdash init [name]        only set up: link this folder and write ${FILE}, without deploying
  vpsdash apps               list the apps on the server

  vpsdash run                wait for deploys started in the dashboard (foreground)
  vpsdash install            do that in the background, starting at login
  vpsdash uninstall          stop the background runner
  vpsdash status             show the connection, runner and linked projects

  vpsdash stats on|off       send this machine's specs and load to the dashboard, or stop doing so

  vpsdash register --url <dashboard> --token <token> [--name <name>]
  vpsdash set-url <url>      the dashboard moved to another address
  vpsdash update             get the latest version of this tool from the dashboard
  vpsdash unlink <name>      stop building an app on this machine
  vpsdash unregister         disconnect this machine
`;

class Stop extends Error {}
const die = (m) => { throw new Stop(m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const loadConf = () => { try { return JSON.parse(fs.readFileSync(CONF, 'utf8')); } catch { return null; } };
function saveConf(c) { fs.mkdirSync(HOME, { recursive: true, mode: 0o700 }); const t = CONF + '.tmp'; fs.writeFileSync(t, JSON.stringify(c, null, 2), { mode: 0o600 }); fs.renameSync(t, CONF); }
const needConf = () => loadConf() || die('This machine is not registered yet. In the dashboard, open Apps → Add runner and run the command it shows.');
const opt = (args, name) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : undefined; };

// ---------- API ----------
class ApiError extends Error { constructor(m, status) { super(m); this.status = status; } }
async function call(conf, method, p, { json, raw, timeout = 30e3 } = {}) {
  let r;
  try {
    r = await fetch(conf.url + '/api/runner' + p, { method, signal: AbortSignal.timeout(timeout), body: raw || (json ? JSON.stringify(json) : undefined),
      headers: { ...(conf.token ? { Authorization: `Bearer ${conf.token}` } : {}), 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } });
  } catch (e) { throw new ApiError(`Cannot reach ${conf.url} (${(e.cause && e.cause.code) || e.message})`, 0); }
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new ApiError((d && d.error) || `${conf.url} answered HTTP ${r.status}`, r.status);
  if (!d) throw new ApiError(`${conf.url} does not look like a vpsdash dashboard`, 502);
  return d;
}
// Network trouble and proxy errors are worth another try; a clear "no" from the server is not.
async function retry(fn, tries = 6) {
  for (let i = 1; ; i++) { try { return await fn(); } catch (e) { if (i >= tries || !(e.status === 0 || e.status >= 502)) throw e; await sleep(Math.min(1000 * 2 ** (i - 1), 15e3)); } }
}

function cleanUrl(u, insecure) {
  let x; try { x = new URL(u); } catch { die('--url must be a full address like https://dash.example.com'); }
  if (x.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(x.hostname) && !insecure) die('Refusing plain http: the token that lets this machine deploy would travel unencrypted. Use https, or an SSH tunnel (ssh -L 4100:127.0.0.1:4100 you@vps) with --url http://localhost:4100.');
  return x.origin;
}

// ---------- commands: setup ----------
async function register(args) {
  const token = opt(args, 'token'); if (!opt(args, 'url') || !token) die('usage: vpsdash register --url <dashboard> --token <token>');
  const url = cleanUrl(opt(args, 'url'), args.includes('--insecure'));
  const old = loadConf();
  const r = await call({ url }, 'POST', '/register', { json: { token, name: opt(args, 'name') || os.hostname().replace(/\.local$/, ''), platform: process.platform, arch: process.arch } });
  if (old && old.token) await call(old, 'POST', '/unregister', { timeout: 5000 }).catch(() => {});
  saveConf({ url, id: r.id, token: r.token, name: r.name, projects: old && old.url === url ? old.projects || {} : {}, ...(old && old.stats === false ? { stats: false } : {}) });
  console.log(`Registered as "${r.name}" with ${url}`);
}

const git = (cwd, ...a) => { try { return execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 ** 2 }).trim(); } catch { return null; } };

function detect(dir) {
  const has = (f) => fs.existsSync(path.join(dir, f));
  const read = (f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch { return ''; } };
  const c = { build: '', install: '', start: '', health: '/', persist: [] };
  let pkg = null; if (has('package.json')) { try { pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch (e) { die(`package.json is not valid JSON: ${e.message}`); } }
  if (pkg) {
    const s = pkg.scripts || {};
    const [pm, ci, prod] = has('pnpm-lock.yaml') ? ['pnpm', 'pnpm install --frozen-lockfile', 'pnpm install --prod --frozen-lockfile']
      : has('yarn.lock') ? ['yarn', 'yarn install --frozen-lockfile', 'yarn install --production --frozen-lockfile']
      : has('bun.lock') || has('bun.lockb') ? ['bun', 'bun install --frozen-lockfile', 'bun install --production']
      : has('package-lock.json') ? ['npm', 'npm ci', 'npm ci --omit=dev'] : ['npm', 'npm install', 'npm install --omit=dev'];
    if (s.build) c.build = `${ci} && ${pm} run build`;
    // "prepare" (husky and friends) needs dev dependencies, which the server does not install.
    c.install = (s.prepare && pm === 'npm' ? 'npm pkg delete scripts.prepare && ' : '') + prod;
    if (/^next start\s*$/.test(s.start || '')) c.start = 'npx next start -H 127.0.0.1';
    else if (s.start) c.start = `${pm} ${pm === 'bun' ? 'run ' : ''}start`;
    const deps = pkg.dependencies || {}, all = { ...pkg.devDependencies, ...deps };
    // Migration tools are usually dev dependencies, which the server does not install: fetch the same version there.
    const npx = (tool) => (deps[tool] ? `npx ${tool}` : `npx --yes '${tool}${/^[\^~]?\d[\w.-]*$/.test(all[tool] || '') ? '@' + all[tool] : ''}'`);
    const schema = ['prisma/schema.prisma', 'schema.prisma'].map(read).find(Boolean), drizzle = ['ts', 'js', 'mjs'].map((e) => read(`drizzle.config.${e}`)).find(Boolean);
    if (all.prisma && schema) {
      c.install += ` && ${npx('prisma')} generate`;
      if (has('prisma/migrations')) c.migrate = `${npx('prisma')} migrate deploy`;
      const p = (schema.match(/datasource\s+\w+\s*\{[^}]*?provider\s*=\s*"(\w+)"/) || [])[1]; if (p === 'postgresql') c.database = 'postgres'; else if (p === 'sqlite') c.database = 'sqlite';
    } else if (all['drizzle-kit'] && drizzle) {
      c.migrate = `${npx('drizzle-kit')} migrate`; const p = (drizzle.match(/dialect\s*:\s*['"](\w+)['"]/) || [])[1]; if (p === 'postgresql') c.database = 'postgres'; else if (p === 'sqlite') c.database = 'sqlite';
    } else if (all.knex && (has('knexfile.js') || has('knexfile.cjs') || has('knexfile.mjs'))) c.migrate = 'npx knex migrate:latest --env production';
    else { const k = ['db:migrate', 'migrate'].find((x) => s[x] && !/\b(dev|push|reset|generate)\b/.test(s[x])); if (k) c.migrate = `${pm} run ${k}`; }
    if (!c.database && (deps.pg || deps.postgres)) c.database = 'postgres';
  } else if (has('requirements.txt')) {
    c.install = 'python3 -m venv .venv && .venv/bin/pip install -r requirements.txt';
    if (has('manage.py')) c.migrate = '.venv/bin/python manage.py migrate --noinput'; else if (has('alembic.ini')) c.migrate = '.venv/bin/alembic upgrade head';
    if (/^(psycopg|asyncpg)/im.test(read('requirements.txt'))) c.database = 'postgres';
  } else if (has('go.mod')) { c.build = 'CGO_ENABLED=0 GOOS=linux GOARCH=$VPSDASH_ARCH go build -o server .'; c.start = './server'; }
  return c;
}

const slug = (s) => String(s).toLowerCase().replace(/^@.*\//, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');

async function init(args, deploying = false) {
  const conf = needConf(), dir = fs.realpathSync(process.cwd()), f = path.join(dir, FILE);
  if (dir === fs.realpathSync(os.homedir()) || dir === '/') die('Run this inside your project folder.');
  let cfg, isNew = false;
  if (fs.existsSync(f)) cfg = readProject(dir);
  else {
    let name = args[0]; if (!name) { try { name = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name; } catch {} }
    cfg = { app: slug(name || path.basename(dir)) || 'app', ...detect(dir) }; isNew = true;
    if (deploying && !cfg.start) { // nothing to deploy yet, so don't create an app on the server either
      fs.writeFileSync(f, JSON.stringify(cfg, null, 2) + '\n');
      die(`Could not tell how to start this app. Set "start" in ${FILE} (the command that starts it on the server, listening on $PORT), then run vpsdash deploy again.`);
    }
  }
  const r = await call(conf, 'POST', '/apps', { json: { name: cfg.app } });
  if (isNew) { fs.writeFileSync(f, JSON.stringify(cfg, null, 2) + '\n'); console.log(`Wrote ${FILE}:\n${JSON.stringify(cfg, null, 2)}\n`); }
  const c = loadConf(); c.projects = { ...c.projects, [cfg.app]: dir }; saveConf(c);
  console.log(`Linked "${cfg.app}" to ${dir}. On the server it will listen on port ${r.port} (passed as $PORT).`);
  if (!cfg.start) console.log(`\n! Set "start" in ${FILE}: the command that starts your app on the server, listening on $PORT.`);
  if (cfg.database) console.log(`\nIt gets its own ${cfg.database === 'postgres' ? 'PostgreSQL' : 'SQLite'} database on the server, passed as $DATABASE_URL. To use another one, set DATABASE_URL in its environment.${cfg.migrate ? `\nEvery deploy backs it up and runs: ${cfg.migrate}` : ''}`);
  if (!cfg.persist || !cfg.persist.length) console.log('\nEach deploy starts from a fresh folder. If the app writes files (uploads, its own SQLite file), list those folders in "persist", e.g. ["data"].');
  if (MAC && /^\/Users\/[^/]+\/(Documents|Desktop|Downloads)(\/|$)/.test(dir)) console.log('\n! macOS keeps background programs out of Documents, Desktop and Downloads. "vpsdash deploy" works here, but deploys started from the dashboard need the project elsewhere (e.g. ~/code) or Full Disk Access for node.');
  console.log(`\nProduction environment variables (DATABASE_URL etc.): set them in the dashboard under Apps → ${cfg.app} → Environment.${deploying ? '\n' : '\nThen run: vpsdash deploy'}`);
}

function readProject(dir) {
  let c; try { c = JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8')); } catch (e) { die(e.code === 'ENOENT' ? `No ${FILE} found. Run "vpsdash deploy" in the project folder once, and commit the file if you deploy from the dashboard.` : `${FILE} is not valid JSON: ${e.message}`); }
  if (!c.app || c.app !== slug(c.app)) die(`"app" in ${FILE} must be lowercase letters, digits and dashes`);
  for (const k of ['exclude', 'persist']) if (c[k] !== undefined && !(Array.isArray(c[k]) && c[k].every((x) => typeof x === 'string'))) die(`"${k}" in ${FILE} must be a list of paths`);
  return c;
}

// ---------- building ----------
/** One deploy, reported to the server as it goes. */
class Deploy {
  constructor(conf, id, echo) { this.conf = conf; this.id = id; this.echo = echo; this.buf = ''; this.canceled = false; this.child = null; this.sending = Promise.resolve(); this.beat = setInterval(() => this.flush(), 3000); }
  log(t) { if (this.echo) process.stdout.write(t); this.buf += t; if (this.buf.length > 400e3) this.buf = '…(truncated)\n' + this.buf.slice(-300e3); }
  flush() { // also serves as the heartbeat and tells us about a cancel
    return (this.sending = this.sending.then(async () => {
      if (this.canceled) return;
      const text = this.buf; this.buf = '';
      try { const r = await call(this.conf, 'POST', `/jobs/${this.id}/log`, { json: { text } }); if (r.canceled) this.abort('Canceled from the dashboard'); }
      catch (e) { if (e.status === 410 || e.status === 401) this.abort(e.message); else this.buf = text + this.buf; }
    }));
  }
  abort(why) { this.canceled = true; this.why = why; if (this.child) { try { process.kill(-this.child.pid, 'SIGTERM'); } catch {} } }
  check() { if (this.canceled) die(this.why || 'Canceled'); }
  sh(command, cwd, env) {
    this.check(); this.log(`$ ${command}\n`);
    return new Promise((resolve, reject) => {
      const p = this.child = spawn('/bin/sh', ['-c', command], { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
      p.stdout.on('data', (d) => this.log(d.toString())); p.stderr.on('data', (d) => this.log(d.toString()));
      p.on('error', reject);
      p.on('close', (code) => { this.child = null; if (this.canceled) reject(new Stop(this.why)); else if (code === 0) resolve(); else reject(new Stop(`Build failed (exit ${code})`)); });
    });
  }
}

/** Production build-time variables that git ignores are used for the build, but never uploaded. */
function copyEnvFiles(from, to) {
  const copied = [];
  for (const f of ['.env.production', '.env.production.local']) if (fs.existsSync(path.join(from, f)) && !fs.existsSync(path.join(to, f))) { fs.copyFileSync(path.join(from, f), path.join(to, f)); copied.push(f); }
  return copied;
}

/** Copy of the folder as it is now: tracked and new files, not the git-ignored ones. */
function stageLocal(dir, to) {
  const out = git(dir, 'ls-files', '-co', '--exclude-standard', '-z');
  if (out === null) { const skip = new Set(['node_modules', '.git', '.next', '.venv', '.env', '.env.local']); fs.cpSync(dir, to, { recursive: true, verbatimSymlinks: true, filter: (s) => !skip.has(path.basename(s)) }); return {}; }
  for (const f of new Set(out.split('\0').filter(Boolean))) {
    const src = path.join(dir, f); let st; try { st = fs.lstatSync(src); } catch { continue; } // deleted but not committed
    fs.cpSync(src, path.join(to, f), { recursive: true, verbatimSymlinks: true, filter: (s) => path.basename(s) !== '.git' });
    if (st.isFile()) fs.chmodSync(path.join(to, f), st.mode);
  }
  return { ...describe(dir, 'HEAD'), branch: git(dir, 'branch', '--show-current') || '', dirty: !!git(dir, 'status', '--porcelain', '.') };
}
const describe = (dir, ref) => { const [sha, subject] = (git(dir, 'log', '-1', '--format=%h%x09%s', ref) || '').split('\t'); return { sha: sha || '', subject: subject || '' }; };

/** Copy of a pushed commit, without touching the working folder. */
async function stageRef(d, dir, ref, to) {
  if (!git(dir, 'remote', 'get-url', 'origin')) die('This project has no git remote called "origin"; use "vpsdash deploy" on this machine instead.');
  await d.sh('git fetch --quiet --tags --prune origin', dir, { GIT_TERMINAL_PROMPT: '0' });
  if (!ref) ref = (git(dir, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD') || '').replace(/^origin\//, '') || ['main', 'master'].find((b) => git(dir, 'rev-parse', '-q', '--verify', `refs/remotes/origin/${b}`)) || die('Cannot tell which branch to deploy; enter one in the dashboard.');
  if (!/^[A-Za-z0-9][\w./-]*$/.test(ref)) die('Invalid ref');
  const tries = [`refs/remotes/origin/${ref}`, `refs/tags/${ref}`, ...(/^[0-9a-f]{7,40}$/.test(ref) ? [ref] : [])];
  const sha = tries.map((t) => git(dir, 'rev-parse', '-q', '--verify', `${t}^{commit}`)).find(Boolean); if (!sha) die(`There is no branch, tag or commit "${ref}" on origin`);
  const tar = to + '.src.tar';
  try { execFileSync('git', ['archive', '--format=tar', '-o', tar, sha], { cwd: dir, stdio: ['ignore', 'ignore', 'pipe'] }); execFileSync('tar', ['-xf', tar, '-C', to]); } finally { fs.rmSync(tar, { force: true }); }
  return { ...describe(dir, sha), branch: ref, dirty: false };
}

function pack(d, dir, exclude, server) {
  const ex = exclude.map((e) => e.replace(/^\.?\/+|\/+$/g, '')).filter(Boolean), files = [], native = [];
  const skip = (rel, base) => base === '.git' || base === '.DS_Store' || base === '.vpsdash-start' || rel === '.next/cache' || rel === '.venv' || rel === '.env' || /^\.env(\..+)?\.local$/.test(rel)
    || (base === 'node_modules' && !/^\.(next|output)\//.test(rel)) // bundled servers (.next/standalone, .output) carry their own
    || ex.includes(rel) || ex.includes(base);
  (function walk(rel) {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name; if (skip(r, e.name)) continue;
      if (e.isDirectory()) walk(r); else if (e.isFile() || e.isSymbolicLink()) { files.push('./' + r); if (e.name.endsWith('.node')) native.push(r); }
    }
  })('');
  if (!files.length) die('Nothing to upload');
  if (native.length && (server.platform !== process.platform || server.arch !== process.arch)) d.log(`! ${native.length} native module(s) were built for ${process.platform}/${process.arch}, the server is ${server.platform}/${server.arch}; they will not load there (first: ${native[0]})\n`);
  const list = dir + '.list', out = dir + '.tgz'; fs.writeFileSync(list, files.join('\0') + '\0');
  // COPYFILE_DISABLE and --no-xattrs keep macOS metadata out of the archive.
  const r = spawnSync('tar', ['--no-xattrs', '-czf', out, '-C', dir, '--null', '-T', list], { env: { ...process.env, COPYFILE_DISABLE: '1' }, encoding: 'utf8' });
  if (r.status !== 0) die(`tar failed: ${(r.stderr || String(r.error)).slice(-400)}`);
  d.log(`Packed ${files.length} files, ${(fs.statSync(out).size / 1024 ** 2).toFixed(1)} MB\n`);
  return out;
}

async function upload(d, file) {
  const fh = await fs.promises.open(file), size = (await fh.stat()).size, t0 = Date.now(); let next = 0;
  try {
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (next < size) {
        d.check(); const offset = next; next += CHUNK;
        const buf = Buffer.alloc(Math.min(CHUNK, size - offset)); await fh.read(buf, 0, buf.length, offset);
        const r = await retry(() => call(d.conf, 'PUT', `/jobs/${d.id}/artifact?offset=${offset}`, { raw: buf, timeout: 120e3 })); if (r.canceled) d.abort('Canceled from the dashboard');
      }
    }));
  } finally { await fh.close(); }
  d.check(); d.log(`Uploaded in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);
  const h = crypto.createHash('sha256'); for await (const c of fs.createReadStream(file)) h.update(c); return h.digest('hex');
}

/** stage → build → pack → upload → hand over to the server. `ref` null builds the folder as it is. */
async function build(conf, job, dir, ref, echo) {
  const d = new Deploy(conf, job.id, echo);
  const onInt = () => d.abort('Interrupted'); if (echo) process.on('SIGINT', onInt);
  fs.mkdirSync(path.join(HOME, 'builds'), { recursive: true });
  const stage = path.join(HOME, 'builds', `${job.app}-${job.id}`); fs.mkdirSync(stage);
  try {
    const server = await retry(() => call(conf, 'GET', '/whoami'));
    if (!fs.existsSync(dir)) die(`${dir} does not exist (anymore). Run "vpsdash init" in the project's new location.`);
    const meta = ref === null ? stageLocal(dir, stage) : await stageRef(d, dir, ref, stage);
    if (meta.sha) d.log(`${job.app} ${meta.branch}@${meta.sha} ${meta.subject}${meta.dirty ? ' (with uncommitted changes)' : ''}\n`);
    const cfg = readProject(stage); if (cfg.app !== job.app) die(`${FILE} is for "${cfg.app}", not "${job.app}"`);
    if (!cfg.start) die(`Set "start" in ${FILE}: the command that starts your app on the server, listening on $PORT.`);
    if (cfg.database) { const { problem } = await retry(() => call(conf, 'GET', `/database?app=${job.app}&type=${encodeURIComponent(cfg.database)}`)); if (problem) die(problem); }
    const secret = copyEnvFiles(dir, stage);
    if (cfg.build) await d.sh(cfg.build, stage, { VPSDASH: '1', VPSDASH_ARCH: server.arch === 'x64' ? 'amd64' : server.arch });
    const sha256 = await upload(d, pack(d, stage, [...(cfg.exclude || []), ...secret], server));
    await d.flush(); d.check();
    const manifest = { install: cfg.install || '', database: cfg.database || '', migrate: cfg.migrate || '', release: cfg.release || '', start: cfg.start, health: cfg.health === undefined ? '/' : cfg.health, persist: cfg.persist || [] };
    await retry(() => call(conf, 'POST', `/jobs/${job.id}/finish`, { json: { ok: true, sha256, manifest, meta }, timeout: 120e3 }));
  } catch (e) {
    clearInterval(d.beat); await d.flush();
    if (e.status !== 400) await call(conf, 'POST', `/jobs/${job.id}/finish`, { json: { ok: false, error: e.message } }).catch(() => {});
    throw e;
  } finally {
    clearInterval(d.beat); process.off('SIGINT', onInt);
    for (const x of ['', '.tgz', '.list']) fs.rmSync(stage + x, { recursive: true, force: true });
  }
}

async function follow(conf, job) {
  for (let from = 0; ;) {
    const r = await retry(() => call(conf, 'GET', `/jobs/${job.id}?from=${from}`));
    if (r.text) process.stdout.write(r.text); from = r.next;
    if (r.state === 'done') return r;
    await sleep(1000);
  }
}

async function deploy(args) {
  const conf = needConf(), dir = fs.realpathSync(process.cwd());
  const known = fs.existsSync(path.join(dir, FILE)) && readProject(dir).app;
  if (known && args[0] && args[0] !== known) die(`This folder is already set up as "${known}". To rename it, change "app" in ${FILE}.`);
  if (!known || !conf.projects || conf.projects[known] !== dir) await init(args, true);
  const cfg = readProject(dir);
  const job = await call(conf, 'POST', '/jobs', { json: { app: cfg.app } });
  await build(conf, job, dir, null, true);
  const r = await follow(conf, job);
  if (!r.ok) die(`Deploy of ${cfg.app} failed`);
  console.log(`\n✔ ${cfg.app} is live${r.url ? `: ${r.url}` : ` on port ${r.port} of the server. Give it a domain in the dashboard: Services → ${cfg.app} → Domains`}`);
}

// ---------- this machine: specs and load, shown in the dashboard ----------
/** Output of a system tool, or '' if it is missing or fails. Never blocks a build that is running. */
const probe = (c, ...a) => new Promise((r) => { execFile(c, a, { timeout: 20e3, env: { ...process.env, LC_ALL: 'C' }, maxBuffer: 8 * 1024 ** 2 }, (e, out) => r(out || '')); });
const readText = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return ''; } };

async function specs() {
  const cpus = os.cpus(), s = { cpu: cpus.length ? cpus[0].model.trim() : '', threads: cpus.length, memory: os.totalmem(), node: process.version };
  if (!MAC) {
    s.os = (readText('/etc/os-release').match(/^PRETTY_NAME="?([^"\n]+)/m) || [])[1] || `${os.type()} ${os.release()}`;
    s.model = readText('/sys/class/dmi/id/product_name');
    return s;
  }
  const [version, ctl, hw] = await Promise.all([probe('sw_vers', '-productVersion'), probe('/usr/sbin/sysctl', 'hw.model', 'hw.perflevel0.physicalcpu', 'hw.perflevel0.name', 'hw.perflevel1.physicalcpu', 'hw.perflevel1.name'),
    probe('/usr/sbin/system_profiler', '-json', 'SPHardwareDataType', 'SPDisplaysDataType')]);
  const key = (k) => (ctl.match(new RegExp(`^${k.replace(/\./g, '\\.')}: (.+)$`, 'm')) || [])[1] || '';
  let p = {}; try { p = JSON.parse(hw); } catch {}
  const gpu = (p.SPDisplaysDataType || [])[0] || {};
  s.os = `macOS ${version.trim()}`.trim();
  s.model = [((p.SPHardwareDataType || [])[0] || {}).machine_name, key('hw.model') && `(${key('hw.model')})`].filter(Boolean).join(' ');
  s.cores = [0, 1].map((i) => [key(`hw.perflevel${i}.physicalcpu`), key(`hw.perflevel${i}.name`).toLowerCase()]).filter(([n, name]) => n && name).map((x) => x.join(' ')).join(' + ');
  if (gpu.sppci_model) s.gpu = gpu.sppci_model + (gpu.sppci_cores ? `, ${gpu.sppci_cores} cores` : '');
  return s;
}

const cpuTimes = () => os.cpus().reduce((t, { times }) => { for (const [k, v] of Object.entries(times)) { t.total += v; if (k === 'idle') t.idle += v; } return t; }, { idle: 0, total: 0 });
/** Memory in use as the system's own tools count it: file caches are not "used", unlike in os.freemem() on a Mac. */
async function memory() {
  if (!MAC) {
    const t = readText('/proc/meminfo'), kb = (k) => 1024 * ((t.match(new RegExp(`^${k}:\\s+(\\d+)`, 'm')) || [])[1] || 0);
    return { memUsed: os.totalmem() - (kb('MemAvailable') || os.freemem()), swapUsed: kb('SwapTotal') - kb('SwapFree'), swapTotal: kb('SwapTotal') };
  }
  const [vm, sw] = await Promise.all([probe('/usr/bin/vm_stat'), probe('/usr/sbin/sysctl', '-n', 'vm.swapusage')]);
  const page = +(vm.match(/page size of (\d+)/) || [])[1], n = (k) => +(vm.match(new RegExp(`^"?${k}"?:\\s+(\\d+)`, 'm')) || [])[1] || 0;
  const mb = (k) => Math.round(1024 ** 2 * ((sw.match(new RegExp(`${k} = ([\\d.]+)M`)) || [])[1] || 0));
  // Activity Monitor's "Memory Used": app memory + wired + compressed
  const used = page ? (n('Anonymous pages') - n('Pages purgeable') + n('Pages wired down') + n('Pages occupied by compressor')) * page : os.totalmem() - os.freemem();
  return { memUsed: used, swapUsed: mb('used'), swapTotal: mb('total') };
}
async function load(before) {
  const now = cpuTimes(), span = now.total - before.total, l = { cpu: span > 0 ? 100 * (1 - (now.idle - before.idle) / span) : 0, avg: os.loadavg(), uptime: os.uptime(), ...(await memory()) };
  try { const d = fs.statfsSync(os.homedir()); l.diskTotal = d.blocks * d.bsize; l.diskFree = d.bavail * d.bsize; } catch {}
  return { now, l };
}
const statsOn = (conf) => conf.stats !== false;
/** Runs next to the poll loop, so the load also arrives during a build. Trouble is not reported: the poll loop does that.
 *  Ends when "vpsdash stats off" is set; the poll loop starts it again. */
async function statsLoop() {
  const spec = await specs(); let before = cpuTimes(); await sleep(1000);
  for (;;) {
    const conf = loadConf(); if (!conf || !statsOn(conf)) return;
    try { const r = await load(before); before = r.now; await call(conf, 'POST', '/stats', { json: { spec, load: r.l }, timeout: 10e3 }); } catch {}
    await sleep(STATS_MS);
  }
}

async function runLoop() {
  let conf = needConf(), wait = 0; const say = (m) => console.log(`${new Date().toISOString()} ${m}`);
  let stats = null; // the running statsLoop
  say(`Runner "${conf.name}" waiting for deploys from ${conf.url}`);
  fs.rmSync(path.join(HOME, 'builds'), { recursive: true, force: true });
  for (;;) {
    conf = loadConf() || die('Not registered anymore');
    if (!stats && statsOn(conf)) stats = statsLoop().catch((e) => say(`Cannot read this machine's load: ${e.message}`)).finally(() => { stats = null; });
    try {
      const { job } = await call(conf, 'POST', '/poll', { json: { apps: Object.keys(conf.projects || {}), stats: statsOn(conf) }, timeout: 45e3 });
      if (wait) { say('Connected again'); wait = 0; }
      if (!job) continue;
      say(`Building ${job.app} ${job.ref || ''}`);
      try { await build(conf, job, conf.projects[job.app], job.ref || '', false); say(`Handed ${job.app} to the server`); } catch (e) { say(`${job.app}: ${e.message}`); }
    } catch (e) {
      if (!wait || e.status === 401) say(e.message);
      wait = e.status === 401 ? 300e3 : Math.min((wait || 2500) * 2, 60e3); await sleep(wait);
    }
  }
}

// ---------- background service ----------
const plist = path.join(os.homedir(), 'Library/LaunchAgents', LABEL + '.plist');
const unit = path.join(os.homedir(), '.config/systemd/user/vpsdash-runner.service');
const cmd = (c, ...a) => { const r = spawnSync(c, a, { encoding: 'utf8' }); return { ok: r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() }; };
const target = () => `gui/${process.getuid()}`;

async function install() {
  needConf(); const self = path.join(HOME, 'vpsdash.js');
  if (!fs.existsSync(self)) fs.copyFileSync(__filename, self);
  // Background services get a bare PATH; keep the one from this terminal so npm, pnpm, go… are found.
  if (MAC) {
    const x = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    fs.mkdirSync(path.dirname(plist), { recursive: true });
    fs.writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array><string>${x(process.execPath)}</string><string>${x(self)}</string><string>run</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>${x(process.env.PATH || '')}</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>${x(LOG)}</string>
  <key>StandardErrorPath</key><string>${x(LOG)}</string>
</dict></plist>
`);
    cmd('launchctl', 'bootout', `${target()}/${LABEL}`);
    let r; for (let i = 0; i < 5; i++) { r = cmd('launchctl', 'bootstrap', target(), plist); if (r.ok) break; await sleep(1000); } // bootout finishes in the background
    if (!r.ok) die(`launchctl failed: ${r.out}`);
  } else {
    fs.mkdirSync(path.dirname(unit), { recursive: true });
    fs.writeFileSync(unit, `[Unit]\nDescription=vpsdash runner\n\n[Service]\nExecStart="${process.execPath}" "${self}" run\nEnvironment="PATH=${process.env.PATH}"\nRestart=always\nRestartSec=10\n\n[Install]\nWantedBy=default.target\n`);
    cmd('systemctl', '--user', 'daemon-reload'); cmd('systemctl', '--user', 'enable', 'vpsdash-runner');
    const r = cmd('systemctl', '--user', 'restart', 'vpsdash-runner'); if (!r.ok) die(`systemctl --user failed: ${r.out}`);
  }
  console.log(`Runner is running in the background and starts at login.${MAC ? ` Log: ${LOG}` : ' Log: journalctl --user -u vpsdash-runner'}`);
}
function uninstall() {
  if (MAC) { cmd('launchctl', 'bootout', `${target()}/${LABEL}`); fs.rmSync(plist, { force: true }); }
  else { cmd('systemctl', '--user', 'disable', '--now', 'vpsdash-runner'); fs.rmSync(unit, { force: true }); cmd('systemctl', '--user', 'daemon-reload'); }
  console.log('Background runner removed.');
}
const running = () => (MAC ? /state = running/.test(cmd('launchctl', 'print', `${target()}/${LABEL}`).out) : cmd('systemctl', '--user', 'is-active', 'vpsdash-runner').ok);

// ---------- other commands ----------
async function status() {
  const c = needConf(); const w = await call(c, 'GET', '/whoami').catch((e) => ({ error: e.message }));
  console.log(`Dashboard   ${c.url} ${w.error ? `(${w.error})` : `(connected to ${w.server})`}\nRunner      ${c.name}, ${running() ? 'running in the background' : 'not running in the background (vpsdash install)'}\nStats       ${statsOn(c) ? 'on, specs and load are sent to the dashboard' : 'off'}\nProjects${Object.keys(c.projects || {}).length ? '' : '    none, run "vpsdash deploy" in a project'}`);
  for (const [n, d] of Object.entries(c.projects || {})) console.log(`  ${n}  ${d}${fs.existsSync(d) ? '' : '  (missing)'}`);
}
async function listApps() {
  const { apps } = await call(needConf(), 'GET', '/apps'); if (!apps.length) return console.log('No apps yet. Run "vpsdash deploy" in a project.');
  for (const a of apps) console.log(`${a.name.padEnd(24)} ${(a.state || 'not deployed').padEnd(13)} ${a.url || 'port ' + a.port}${a.current && a.current.meta && a.current.meta.sha ? `  ${a.current.meta.sha} ${a.current.meta.subject}` : ''}`);
}
async function setUrl(args) { const c = needConf(), url = cleanUrl(args[0], args.includes('--insecure')); await call({ ...c, url }, 'GET', '/whoami'); saveConf({ ...c, url }); console.log(`Now using ${url}`); }
async function update() {
  const c = needConf(); const r = await fetch(c.url + '/cli/vpsdash.js', { signal: AbortSignal.timeout(30e3) }); const t = await r.text();
  if (!r.ok || !t.startsWith('#!/usr/bin/env node')) die(`${c.url} did not return the CLI`);
  const f = path.join(HOME, 'vpsdash.js'); fs.writeFileSync(f + '.new', t); fs.renameSync(f + '.new', f); console.log('Updated.');
  if (running()) { const x = spawnSync(process.execPath, [f, 'install'], { stdio: 'inherit' }); process.exitCode = x.status; }
}
function setStats(args) { // the background runner reads the config by itself, so a build in progress is not interrupted
  const c = needConf();
  if (args[0] && !['on', 'off'].includes(args[0])) die('usage: vpsdash stats on|off');
  if (args[0]) { c.stats = args[0] === 'on'; saveConf(c); }
  console.log(statsOn(c) ? `Stats are on: this machine's specs and load are sent to the dashboard.${args[0] ? ' It can take half a minute to start, or until a running build is done.' : ''}` : `Stats are off.${args[0] ? ' The background runner stops within 10 seconds; deploys keep working.' : ''}`);
}
function unlink(args) { const c = needConf(); if (!args[0] || !(c.projects || {})[args[0]]) die('usage: vpsdash unlink <name> (see: vpsdash status)'); delete c.projects[args[0]]; saveConf(c); console.log(`Unlinked ${args[0]}. The app on the server keeps running.`); }
async function unregister() { const c = needConf(); await call(c, 'POST', '/unregister').catch((e) => { if (e.status !== 401) console.log(`Could not tell the server (${e.message}); remove the runner in the dashboard too.`); }); uninstall(); fs.rmSync(CONF, { force: true }); console.log('Unregistered.'); }

const COMMANDS = { register, init, deploy, run: runLoop, install, uninstall, status, stats: setStats, apps: listApps, 'set-url': setUrl, update, unlink, unregister };
const [name, ...rest] = process.argv.slice(2);
if (!name || /^(-h|--help|help)$/.test(name)) console.log(HELP);
else if (!Object.hasOwn(COMMANDS, name)) { console.error(`Unknown command "${name}"\n\n${HELP}`); process.exit(1); }
else Promise.resolve().then(() => COMMANDS[name](rest)).catch((e) => { console.error(`error: ${e instanceof Stop || e instanceof ApiError ? e.message : e.stack}`); process.exit(1); });
