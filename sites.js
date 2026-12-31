// Sites: every domain nginx serves from this machine, the project behind it, and "pull the latest version and put it live".
//
// The domain is followed through nginx to a service (by port) or to a folder of static files. How it is then deployed:
//   vpsctl   the service has a deployApp: vpsctl pulls, builds and restarts it
//   runner   an app built by a runner (apps.js): the runner builds the newest pushed commit
//   git      linked here (data/sites.json) to a git checkout on this server: pull, build, migrate, go live, check, and back
//            to the previous commit if that fails
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');

const ENABLED = '/etc/nginx/sites-enabled';
const HOST_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const OUTPUT_RE = /^(?!\.)[\w.-]+(\/(?!\.)[\w.-]+)*$/;
const FETCH_MS = 5 * 60e3;     // how old "is there something new?" may get while the page is open
const HEALTH_MS = 60e3;

// ---------- nginx ----------
/** nginx config text -> [{ d: [directive, ...args], c: children | undefined }] */
function parseNginx(text) {
  const toks = text.match(/#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[{};]|(?:\$\{\w+\}|[^\s{};"'])+/g) || [];
  const root = []; const stack = [root]; let d = [];
  for (const t of toks) {
    if (t[0] === '#') continue;
    const top = stack[stack.length - 1];
    if (t === ';') { if (d.length) top.push({ d }); d = []; }
    else if (t === '{') { const n = { d, c: [] }; top.push(n); stack.push(n.c); d = []; }
    else if (t === '}') { if (stack.length > 1) stack.pop(); d = []; }
    else d.push(/^["']/.test(t) ? t.slice(1, -1) : t);
  }
  return root;
}
/** What each hostname in an nginx file leads to. Blocks that only redirect are left out. */
function hostsIn(text) {
  const arg = (list, name) => (list.find((n) => n.d[0] === name) || { d: [] }).d[1];
  const port = (loc) => { const m = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):(\d+)/.exec(arg(loc.c, 'proxy_pass') || ''); return m ? +m[1] : null; };
  const out = [];
  for (const s of parseNginx(text)) {
    if (s.d[0] !== 'server' || !s.c || s.c.some((n) => n.d[0] === 'return')) continue;
    const names = s.c.filter((n) => n.d[0] === 'server_name').flatMap((n) => n.d.slice(1)).filter((h) => HOST_RE.test(h));
    const locs = s.c.filter((n) => n.d[0] === 'location' && n.c), main = locs.find((l) => l.d.length === 2 && l.d[1] === '/');
    const proxied = main && arg(main.c, 'proxy_pass');
    const to = { port: main ? port(main) : null, root: proxied ? null : (main && arg(main.c, 'root')) || arg(s.c, 'root') || null, others: locs.map(port).filter(Boolean) };
    const tls = s.c.some((n) => n.d[0] === 'listen' && n.d.includes('ssl'));
    for (const host of names) out.push({ host: host.toLowerCase(), tls, ...to });
  }
  return out;
}

module.exports = function sites({ conf, run, DATA, loadJson, saveJson, audit, jobs, doms, apps, runners, projects, byName, busy, probe, makeBackup, pushAlert, doAction, appDir }) {
  const HOME = fs.realpathSync(process.env.HOME);
  const links = loadJson('sites.json', {}); // site key -> { dir, build, migrate, output, deployed: { sha, ts } | null }
  const save = () => saveJson('sites.json', links);
  const active = new Map(); // site key -> id of the running job
  const fail = (status, error) => ({ status, body: { error } });
  const inside = (dir, p) => p === dir || p.startsWith(dir + path.sep);
  const real = (p) => { if (!p || !path.isAbsolute(p)) return null; try { return fs.realpathSync(p); } catch { return null; } }; // '' would mean the current folder

  // ---------- which project is behind which domain ----------
  const portOf = (s) => s.port || (s.health && +(s.health.match(/:(\d+)/) || [])[1]) || null;
  const serviceOn = (port) => conf.services.find((s) => s.port === port) || conf.services.find((s) => portOf(s) === port) || null;
  function find() {
    let files = []; try { files = fs.readdirSync(ENABLED); } catch {}
    const all = new Map();
    for (const f of files) {
      let hosts = []; try { hosts = hostsIn(fs.readFileSync(path.join(ENABLED, f), 'utf8')); } catch {}
      for (const { host, tls, port, root, others } of hosts) {
        const own = port !== null && port === (conf.port || 4100);
        const s = own ? null : byName(doms.serviceOf(host)) || (port && serviceOn(port)) || (root && others.map(serviceOn).find((x) => x && x.deployApp)) || null;
        const key = own ? 'self' : s ? `svc:${s.name}` : port ? `port:${port}` : root ? `root:${root}` : `host:${host}`;
        const site = all.get(key) || { key, id: crypto.createHash('sha256').update(key).digest('hex').slice(0, 10), hosts: [], service: s, port, root: s ? null : root };
        if (!site.hosts.some((h) => h.host === host)) site.hosts.push({ host, tls });
        all.set(key, site);
      }
    }
    for (const site of all.values()) {
      const s = site.service;
      site.label = s ? s.label || s.name : site.root ? path.basename(site.root) : site.key === 'self' ? 'This dashboard' : site.port ? `Port ${site.port}` : site.hosts[0].host;
      site.via = site.key === 'self' ? 'self' : s && s.deployApp ? 'vpsctl' : s && apps.get(s.name) ? 'runner' : !s && !site.root ? 'unknown' : links[site.key] ? 'git' : 'none';
      site.dir = site.via === 'vpsctl' ? appDir(s.deployApp) : site.via === 'git' ? links[site.key].dir : null;
    }
    return [...all.values()].sort((a, b) => a.hosts[0].host.localeCompare(b.hosts[0].host));
  }
  const byId = (id) => find().find((s) => s.id === id) || null;

  // ---------- git ----------
  const gitEnv = () => ({ ...process.env, PATH: `${process.env.HOME}/.local/bin:${process.env.PATH}`, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new' });
  const git = (dir, ...args) => run('git', ['-C', dir, ...args], { timeout: 15000, env: gitEnv() });
  const out = async (dir, ...args) => { const r = await git(dir, ...args); return r.ok ? r.stdout.trim() : ''; };
  /** The branch that "latest" means: the upstream of the current branch, or origin's default while pinned to a tag. */
  const upstream = async (dir) => await out(dir, 'rev-parse', '--abbrev-ref', '@{u}') || (await out(dir, 'branch', '--show-current') ? '' : await out(dir, 'rev-parse', '--abbrev-ref', 'origin/HEAD') || 'origin/main');
  const fetched = new Map(); // dir -> { at, error, running: promise | null }
  function fetchLatest(dir, maxAge = FETCH_MS) {
    const f = fetched.get(dir) || { at: 0, error: null, running: null }; fetched.set(dir, f);
    if (!f.running && Date.now() - f.at >= maxAge) {
      f.running = run('git', ['-C', dir, 'fetch', '--quiet', 'origin'], { timeout: 60e3, env: gitEnv() })
        .then((r) => { f.at = Date.now(); f.error = r.ok ? null : (r.stderr.trim().split('\n').pop() || 'git fetch failed').slice(0, 200); f.running = null; });
    }
    return f;
  }
  /** Wait for a fetch in progress: git locks its refs, so a pull at the same moment could fail. */
  const settled = async (dir) => { const f = fetched.get(dir); if (f && f.running) await f.running; };
  const LOG = '--format=%h%x09%cI%x09%s';
  const commit = (l) => { const [sha, date, ...s] = l.split('\t'); return { sha, date, subject: s.join('\t') }; };
  async function repoState(dir) {
    if (!dir || !real(dir)) return null;
    const [head, branch, dirty, up] = await Promise.all([out(dir, 'log', '-1', LOG), out(dir, 'branch', '--show-current'), out(dir, 'status', '--porcelain', '--untracked-files=no'), upstream(dir)]);
    if (!head) return null;
    const [n, list] = up ? await Promise.all([out(dir, 'rev-list', '--left-right', '--count', `HEAD...${up}`), out(dir, 'log', '-n', '20', LOG, `HEAD..${up}`)]) : ['', ''];
    const [ahead, behind] = n.split(/\s+/).map(Number);
    return { ...commit(head), branch, upstream: up, dirty: dirty ? dirty.split('\n').length : 0, ahead: ahead || 0, behind: behind || 0, incoming: list ? list.split('\n').map(commit) : [] };
  }

  // ---------- views ----------
  async function list(fresh) {
    const all = find(), builds = runners.activeJobs(), machines = runners.list();
    await Promise.all(all.map(async (s) => {
      if (!s.dir || active.has(s.key) || (s.service && busy.has(s.service.name))) return; // never fetch under a running deploy
      const f = fetchLatest(s.dir, fresh ? 0 : FETCH_MS); if (fresh) await f.running;
    }));
    return { sites: await Promise.all(all.map(async ({ key, id, hosts, label, via, dir, service, root, port }) => {
      const v = { id, hosts, label, via, dir, root, port, service: service ? service.name : null, job: active.get(key) || null, git: await repoState(dir), checkedAt: null, fetchError: null, blocked: null };
      if (dir) { const f = fetched.get(dir); if (f) { v.checkedAt = f.at || null; v.fetchError = f.error; } if (!v.git) v.blocked = `${dir} is not a git checkout`; }
      if (via === 'runner') {
        const a = apps.get(service.name), rel = a.releases.find((r) => r.id === a.current), linked = machines.filter((r) => r.apps.includes(a.name));
        v.job = (builds[a.name] || {}).id || null;
        v.release = rel ? { sha: rel.meta ? rel.meta.sha : '', subject: rel.meta ? rel.meta.subject : '', ts: rel.ts, by: rel.by } : null;
        if (!linked.length) v.blocked = 'No runner has this project linked';
        else if (rel && !v.release.sha) v.blocked = `Deployed from a folder without git. Run "vpsdash deploy" on ${linked[0].name}`;
        else if (!linked.some((r) => r.online)) v.blocked = `${linked.map((r) => r.name).join(', ')} is offline`;
      }
      if (via === 'git') { const { build, migrate, output, deployed } = links[key]; Object.assign(v, { link: { dir, build, migrate, output }, deployed, backup: !!(service && service.backup) }); }
      if (via === 'vpsctl') v.backup = !!service.backup;
      if (via === 'unknown') v.blocked = port ? `No service in Kuro uses port ${port}` : 'nginx sends this domain somewhere else';
      return v;
    })) };
  }

  // ---------- linking a domain to a checkout ----------
  function repos() {
    const found = new Set();
    for (const base of [HOME, projects.ROOT]) {
      try { for (const e of fs.readdirSync(base, { withFileTypes: true })) if (e.isDirectory() && !e.name.startsWith('.') && fs.existsSync(path.join(base, e.name, '.git'))) found.add(real(path.join(base, e.name))); } catch {}
    }
    found.delete(real(__dirname));
    return [...found].sort();
  }
  const OUTPUTS = ['dist', 'build', 'out', 'public'];
  const unitInfo = async (s) => Object.fromEntries((await run('systemctl', ['show', s.unit, '-p', 'WorkingDirectory,ExecStart,ActiveState,NRestarts'])).stdout.split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  async function guessDir(site) {
    if (site.service) { const wd = (await unitInfo(site.service)).WorkingDirectory; return wd && path.isAbsolute(wd) && real(wd) ? await out(wd, 'rev-parse', '--show-toplevel') : ''; }
    const live = real(site.root); if (!live) return '';
    const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
    const index = read(path.join(live, 'index.html'));
    return repos().find((d) => inside(d, live) || (index && OUTPUTS.some((o) => read(path.join(d, o, 'index.html')) === index))) || '';
  }
  /** Prefill for the link form: which checkout this probably is, and how such a project is built. */
  async function suggest(id, dir) {
    const site = byId(id); if (!site) return fail(404, 'unknown site');
    const known = repos(), d = real(String(dir || '') || await guessDir(site)) || '';
    const body = { repos: known, dir: d, build: '', migrate: '', output: '', needsOutput: !!site.root && !(d && inside(d, real(site.root) || '/')) };
    if (!d || !inside(HOME, d)) return { status: 200, body };
    const install = projects.detect(d).command || ''; let scripts = {};
    try { scripts = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')).scripts || {}; } catch {}
    const pm = install.split(' ')[0];
    body.build = [install, scripts.build && `${pm} run build`].filter(Boolean).join(' && ');
    if (site.service && scripts['db:migrate']) body.migrate = `${pm} run db:migrate`;
    if (body.needsOutput) body.output = OUTPUTS.find((o) => fs.existsSync(path.join(d, o, 'index.html'))) || 'dist';
    return { status: 200, body };
  }
  async function link(id, b, who) {
    const site = byId(id); if (!site) return fail(404, 'unknown site');
    if (site.via !== 'none' && site.via !== 'git') return fail(400, 'This domain already has its own way to deploy');
    if (active.has(site.key)) return fail(409, 'A deploy of this site is in progress');
    const text = (v) => (typeof v === 'string' ? v.trim() : ''), build = text(b.build), migrate = text(b.migrate), output = text(b.output).replace(/\/+$/, '');
    const dir = path.isAbsolute(text(b.dir)) ? real(text(b.dir)) : null;
    if (!dir || !fs.statSync(dir).isDirectory()) return fail(400, 'Project folder not found');
    if (!inside(HOME, dir)) return fail(400, `The project folder must be inside ${HOME}`);
    if (build.length > 4000 || migrate.length > 4000) return fail(400, 'Command is too long');
    if (!await out(dir, 'remote', 'get-url', 'origin')) return fail(400, 'That folder is not a git checkout with a remote called "origin"');
    if (!await out(dir, 'rev-parse', '--abbrev-ref', '@{u}')) return fail(400, 'That checkout is not on a branch that follows origin, so there is nothing to pull');
    const publish = site.root && !inside(dir, real(site.root) || '/');
    if (publish && !OUTPUT_RE.test(output)) return fail(400, 'Enter the folder the build writes to, e.g. dist');
    const old = links[site.key];
    links[site.key] = { dir, build, migrate: site.service ? migrate : '', output: publish ? output : '', deployed: old && old.dir === dir ? old.deployed : null };
    save(); audit(who, `site link ${site.hosts[0].host} -> ${dir}`);
    return { status: 200, body: { ok: true } };
  }
  function unlink(id, who) {
    const site = byId(id); if (!site || !links[site.key]) return fail(404, 'unknown site');
    if (active.has(site.key)) return fail(409, 'A deploy of this site is in progress');
    delete links[site.key]; save(); audit(who, `site unlink ${site.hosts[0].host}`);
    return { status: 200, body: { ok: true } };
  }

  // ---------- deploying a linked checkout ----------
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function serviceUp(s, log) {
    log(s.health ? `Waiting for ${s.health}\n` : 'No health check configured; watching the process for 8s\n');
    const t0 = Date.now(); let last = 'no answer';
    while (Date.now() - t0 < HEALTH_MS) {
      await wait(1500);
      const u = await unitInfo(s); // NRestarts starts at 0 after a restart
      if (+u.NRestarts >= 2) return 'the service keeps crashing on start';
      if (!s.health) { if (Date.now() - t0 > 8000) return u.ActiveState === 'active' && !+u.NRestarts ? null : `systemd reports it as ${u.ActiveState}`; continue; }
      const h = await probe(s.health);
      if (h.status >= 200 && h.status < 400 && u.ActiveState === 'active') { log(`Healthy: HTTP ${h.status} in ${h.ms} ms\n`); return null; }
      last = h.status ? `HTTP ${h.status}` : 'no answer';
    }
    return `health check failed after ${HEALTH_MS / 1000}s (${last})`;
  }
  /** Ask nginx on this machine for the site, so DNS or a CDN in between does not matter. A password prompt (401) is fine. */
  const pageUp = ({ host, tls }, log) => new Promise((resolve) => {
    const req = (tls ? https : http).get({ host: '127.0.0.1', port: tls ? 443 : 80, path: '/', servername: host, rejectUnauthorized: false, timeout: 10000, headers: { Host: host } }, (res) => {
      res.resume(); const s = res.statusCode;
      if (s < 400 || s === 401) { log(`${host} answers HTTP ${s}\n`); resolve(null); } else resolve(`${host} answers HTTP ${s}`);
    });
    req.on('timeout', () => req.destroy(new Error('timeout'))); req.on('error', (e) => resolve(`${host} does not answer: ${e.message}`));
  });

  async function deployLinked(site, { force }, log) {
    const l = links[site.key], { dir } = l, s = site.service, host = site.hosts[0];
    const head = () => out(dir, 'rev-parse', 'HEAD');
    // Build with the Node (or other runtime) the service itself runs on, which need not be the one on the PATH.
    const exe = s ? ((await unitInfo(s)).ExecStart || '').match(/path=(\/[^ ;]+)/) : null;
    const env = { ...gitEnv(), NODE_ENV: undefined, ...(exe && !/^\/(usr\/)?s?bin\//.test(exe[1]) ? { VPSDASH_BIN: path.dirname(exe[1]) } : {}) };
    const sh = (command, minutes = 20) => apps.shell(command, dir, env, log, minutes * 60e3);
    const rsync = async (from, to, ...opts) => {
      let sudo = false; try { fs.accessSync(to, fs.constants.W_OK); } catch { sudo = fs.existsSync(to); }
      const args = ['-a', ...opts, from + '/', to + '/'], r = await run(sudo ? 'sudo' : 'rsync', sudo ? ['-n', 'rsync', ...args] : args, { timeout: 10 * 60e3 });
      return r.ok ? null : `could not copy the files: ${(r.stderr || 'rsync failed').trim().slice(-300)}`;
    };
    const snapshot = path.join(DATA, 'site-previous', site.id);

    const before = await head();
    if (!await sh('git pull --ff-only', 5)) { log('\n✘ Could not pull. Nothing was changed.\n'); return false; }
    const after = await head(), deployed = l.deployed && l.deployed.sha;
    if (after === deployed && !force) { log('\nThis version is already live.\n'); return true; }
    if (before !== after) log(`\nNew commits:\n${await out(dir, 'log', '--oneline', '-n', '30', `${before}..${after}`)}\n\n`);

    let restarted = false, published = false, migrated = false;
    async function goBack(why) {
      log(`\n✘ ${why}\n`);
      if (migrated) log('Database migrations are not undone.\n');
      if (published) { const e = await rsync(snapshot, site.root, '--delete'); log(e ? `✘ Could not put the previous files back: ${e}. They are in ${snapshot}\n` : 'The previous files are live again.\n'); }
      if (before === after) { log(published ? '' : restarted ? 'There is no earlier commit to go back to: nothing new was pulled.\n' : 'Nothing was switched over.\n'); return false; }
      log(`\nGoing back to ${before.slice(0, 7)}\n`);
      if (!await sh(`git reset --keep ${before}`, 2)) { log('✘ Could not go back; the folder stays on the new commit.\n'); return false; }
      if (l.output) { if (!published) log('The live files were not touched.\n'); return false; } // they are a separate copy
      if (l.build && !await sh(l.build)) { log('✘ The previous version did not build either. This needs a look by hand.\n'); return false; }
      if (!restarted) { log('The running version was not touched.\n'); return false; }
      const r = await run('sudo', ['-n', 'systemctl', 'restart', s.unit], { timeout: 60000 }), e = r.ok ? await serviceUp(s, log) : r.stderr.trim();
      log(e ? `✘ The previous version did not come up either: ${e}\n` : 'The previous version is live again.\n'); return false;
    }

    if (s && s.backup) {
      const b = await makeBackup(s, 'pre-deploy');
      if (!b.ok) { log(`\n✘ Backup failed (${b.error}). The running version was not touched.\n`); if (before !== after) await sh(`git reset --keep ${before}`, 2); return false; }
      log(`Backup: ${b.file}\n`);
    }
    if (l.build && !await sh(l.build)) return goBack('The build failed.');
    let from = null;
    if (l.output) {
      from = real(path.join(dir, l.output));
      if (!from || !inside(dir, from) || !fs.existsSync(path.join(from, 'index.html'))) return goBack(`The build did not write ${l.output}/index.html.`);
    }
    if (l.migrate) { migrated = true; if (!await sh(l.migrate)) return goBack('The migration failed; the database may be partly migrated.'); }

    if (l.output) {
      fs.mkdirSync(snapshot, { recursive: true, mode: 0o700 });
      const kept = await rsync(site.root, snapshot, '--delete'); if (kept) return goBack(`The live files were not touched: ${kept}`);
      published = true; log(`Copying ${l.output} to ${site.root}\n`);
      // Old files stay: open tabs still ask for the previous build's assets, and some sites keep extra downloads there.
      const e = await rsync(from, site.root, '--delay-updates'); if (e) return goBack(e);
    }
    if (s) {
      restarted = true; log(`Restarting ${s.unit}\n`);
      const r = await run('sudo', ['-n', 'systemctl', 'restart', s.unit], { timeout: 60000 }); if (!r.ok) return goBack(`Could not restart: ${r.stderr.trim()}`);
    }
    const err = s ? await serviceUp(s, log) : await pageUp(host, log);
    if (err) {
      if (s) { const j = await run('sudo', ['-n', 'journalctl', '-u', s.unit, '-n', '40', '--no-pager', '-o', 'cat']); if (j.stdout.trim()) log(`--- service log ---\n${j.stdout.trim()}\n-------------------\n`); }
      return goBack(err);
    }
    l.deployed = { sha: after, ts: Date.now() }; save();
    log(`\n${host.host} now runs ${after.slice(0, 7)}\n`);
    return true;
  }

  function deploy(id, { force }, who) {
    const site = byId(id); if (!site) return fail(404, 'unknown site');
    if (site.via === 'runner') return runners.trigger(site.service.name, '', who);
    if (site.via !== 'vpsctl' && site.via !== 'git') return fail(400, 'This domain is not linked to a project yet');
    // Two sites can come from one checkout, so the checkout is locked as well.
    const s = site.service, repo = `repo:${site.dir}`, locks = site.via === 'git' ? [s ? s.name : site.key, repo] : [repo]; // doAction locks the service itself
    if (active.has(site.key) || busy.has(repo) || (s && busy.has(s.name))) return fail(409, 'Another action is running for this project');
    const job = jobs.open(`Pull and deploy ${site.hosts[0].host}`, who, 'deploy');
    active.set(site.key, job.id); for (const k of locks) busy.add(k);
    (async () => {
      await settled(site.dir);
      if (site.via === 'git') return deployLinked(site, { force: force === true }, job.log);
      const r = await doAction(s, 'deploy', who, { force: force === true, log: job.log });
      if (r.body.error) job.log(`${r.body.error}\n`);
      return !!r.body.ok;
    })().catch((e) => { job.log(`\n✘ ${e.message}\n`); return false; }).then((ok) => {
      active.delete(site.key); for (const k of locks) busy.delete(k);
      if (!ok && site.via === 'git') pushAlert('alert', 'deploy:' + site.key, `Deploy of ${site.hosts[0].host} failed`);
      job.finish(ok);
    });
    return { status: 200, body: { ok: true, job: job.id } };
  }

  return { list, suggest, link, unlink, deploy, settled };
};
module.exports.hostsIn = hostsIn;
