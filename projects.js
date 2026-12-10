// Projects: clone GitHub (or other git) repos into a workspace folder, detect + run setup, pull, delete.
'use strict';
const fs = require('fs');
const path = require('path');

const NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;
const BRANCH_RE = /^[A-Za-z0-9._\/-]{1,100}$/;
const SSH_RE = /^git@(github\.com|gitlab\.com|bitbucket\.org):([\w.-]+)\/([\w.-]+?)(\.git)?$/;
const HTTPS_RE = /^https:\/\/(github\.com|gitlab\.com|bitbucket\.org)\/([\w.-]+)\/([\w.-]+?)(\.git)?\/?$/;
const SHORT_RE = /^([\w.-]+)\/([\w.-]+?)(\.git)?$/;

module.exports = function projects({ conf, run, jobs }) {
  const ROOT = (conf.projectsDir || path.join(process.env.HOME, 'projects')).replace(/\/$/, '');
  fs.mkdirSync(ROOT, { recursive: true });

  function parseRepo(input) {
    const s = String(input || '').trim();
    let m;
    if ((m = s.match(HTTPS_RE))) return { url: `https://${m[1]}/${m[2]}/${m[3]}.git`, name: m[3] };
    if ((m = s.match(SSH_RE))) return { url: `git@${m[1]}:${m[2]}/${m[3]}.git`, name: m[3] };
    if ((m = s.match(SHORT_RE)) && !s.includes('..')) return { url: `https://github.com/${m[1]}/${m[2]}.git`, name: m[2] };
    return null;
  }
  function dirOf(name) {
    if (!NAME_RE.test(name) || name === '.' || name === '..') return null;
    const d = path.join(ROOT, name);
    try { const st = fs.lstatSync(d); return st.isDirectory() ? d : null; } catch { return null; }
  }
  const has = (d, f) => fs.existsSync(path.join(d, f));

  function detect(d) {
    const pkg = (() => { try { return JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); } catch { return null; } })();
    let kind = null, command = null;
    if (pkg) {
      kind = 'node';
      command = has(d, 'pnpm-lock.yaml') ? 'pnpm install --frozen-lockfile' : has(d, 'yarn.lock') ? 'yarn install --frozen-lockfile' : (has(d, 'bun.lock') || has(d, 'bun.lockb')) ? 'bun install' : has(d, 'package-lock.json') ? 'npm ci' : 'npm install';
    } else if (has(d, 'requirements.txt')) { kind = 'python'; command = 'python3 -m venv .venv && .venv/bin/pip install -r requirements.txt'; }
    else if (has(d, 'pyproject.toml')) { kind = 'python'; command = 'python3 -m venv .venv && .venv/bin/pip install -e .'; }
    else if (has(d, 'go.mod')) { kind = 'go'; command = 'go mod download'; }
    else if (has(d, 'Cargo.toml')) { kind = 'rust'; command = 'cargo fetch'; }
    else if (has(d, 'Gemfile')) { kind = 'ruby'; command = 'bundle install'; }
    else if (has(d, 'composer.json')) { kind = 'php'; command = 'composer install'; }
    const envExample = ['.env.example', '.env.sample', 'example.env'].find((f) => has(d, f)) || null;
    return { kind, command, envExample, hasEnv: has(d, '.env'), scripts: pkg && pkg.scripts ? Object.keys(pkg.scripts).slice(0, 12) : [] };
  }

  async function info(name) {
    const d = path.join(ROOT, name);
    const isGit = has(d, '.git');
    let git = null;
    if (isGit) {
      const [st, lg, rm] = await Promise.all([
        run('git', ['-C', d, 'status', '--porcelain=v1', '-b'], { timeout: 8000 }),
        run('git', ['-C', d, 'log', '-1', '--format=%h%x09%cI%x09%s'], { timeout: 5000 }),
        run('git', ['-C', d, 'remote', 'get-url', 'origin'], { timeout: 5000 }),
      ]);
      const lines = st.stdout.split('\n').filter(Boolean);
      const head = (lines[0] || '').replace(/^## /, '');
      const ab = head.match(/\[(.*)\]/);
      const [sha, date, subject] = (lg.stdout.trim() || '').split('\t');
      git = {
        branch: head.split('...')[0].replace(/^No commits yet on /, ''), dirty: Math.max(0, lines.length - 1),
        ahead: +((ab && ab[1].match(/ahead (\d+)/)) || [])[1] || 0, behind: +((ab && ab[1].match(/behind (\d+)/)) || [])[1] || 0,
        remote: rm.ok ? rm.stdout.trim() : '', sha: sha || '', date: date || '', subject: subject || '',
      };
    }
    return { name, path: d, git, setup: detect(d) };
  }
  async function list() {
    let names = [];
    try { names = fs.readdirSync(ROOT, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.') && NAME_RE.test(e.name)).map((e) => e.name); } catch {}
    return { root: ROOT, projects: (await Promise.all(names.map(info))).sort((a, b) => (b.git?.date || '').localeCompare(a.git?.date || '')) };
  }
  async function ghStatus() {
    const r = await run('gh', ['auth', 'status', '--hostname', 'github.com'], { timeout: 8000, env: { ...process.env, PATH: `${process.env.HOME}/.local/bin:${process.env.PATH}` } });
    const out = r.stdout + r.stderr;
    const m = out.match(/account\s+(\S+)/);
    return { installed: !/ENOENT|not found/.test(out) && r.code !== 'ENOENT', loggedIn: r.ok, account: m ? m[1] : null };
  }

  const setupSteps = (d, command, copyEnv) => {
    const steps = [];
    const det = detect(d);
    if (copyEnv && det.envExample && !det.hasEnv) steps.push({ shell: `[ -e .env ] || cp '${det.envExample}' .env`, cwd: d });
    if (command) steps.push({ shell: command, cwd: d, timeout: 20 * 60e3 });
    return steps;
  };

  function clone({ repo, name, branch, setup, command }, who) {
    const r = parseRepo(repo); if (!r) return { status: 400, body: { error: 'Enter a repo like owner/name or https://github.com/owner/name' } };
    const dirName = (name || r.name).trim();
    if (!NAME_RE.test(dirName) || dirName === '.' || dirName === '..') return { status: 400, body: { error: 'Folder name may only contain letters, digits, . _ -' } };
    if (branch && !BRANCH_RE.test(branch)) return { status: 400, body: { error: 'Invalid branch name' } };
    const dest = path.join(ROOT, dirName);
    if (fs.existsSync(dest)) return { status: 409, body: { error: `${dirName} already exists in ${ROOT}` } };
    const steps = [{ cmd: 'git', args: ['clone', ...(branch ? ['--branch', branch] : []), '--', r.url, dest], timeout: 15 * 60e3 }];
    if (setup !== false) steps.push({ lazy: () => setupSteps(dest, (command && command.trim()) || detect(dest).command, true) });
    const job = jobs.start(`Clone ${r.url.replace(/^https:\/\/|\.git$/g, '')}`, steps, who, null, 'git');
    return { status: 200, body: { ok: true, job: job.id, name: dirName } };
  }
  function setup(name, { command, copyEnv }, who) {
    const d = dirOf(name); if (!d) return { status: 404, body: { error: 'unknown project' } };
    const cmd = (command && String(command).trim()) || detect(d).command;
    const steps = setupSteps(d, cmd, copyEnv !== false);
    if (!steps.length) return { status: 400, body: { error: 'Nothing to set up — no recognised project type. Enter a custom command.' } };
    return { status: 200, body: { ok: true, job: jobs.start(`Setup ${name}`, steps, who, null, 'git').id } };
  }
  function pull(name, who) {
    const d = dirOf(name); if (!d || !has(d, '.git')) return { status: 404, body: { error: 'not a git project' } };
    return { status: 200, body: { ok: true, job: jobs.start(`Pull ${name}`, [{ cmd: 'git', args: ['-C', d, 'pull', '--ff-only'], timeout: 5 * 60e3 }], who, null, 'git').id } };
  }
  async function remove(name, confirm, who) {
    const d = dirOf(name); if (!d) return { status: 404, body: { error: 'unknown project' } };
    if (confirm !== name) return { status: 400, body: { error: 'Type the project name to confirm' } };
    fs.rmSync(d, { recursive: true, force: true });
    return { status: 200, body: { ok: true } };
  }
  // directories the terminal may open in
  function termDirs() {
    const home = process.env.HOME; const out = [{ label: 'Home', path: home }];
    try { for (const l of fs.readFileSync(path.join(home, '.config/vpsctl/apps.conf'), 'utf8').split('\n')) { if (l.startsWith('#') || !l.includes('|')) continue; const [app, dir] = l.split('|'); if (dir && fs.existsSync(dir)) out.push({ label: `${app} (app)`, path: dir }); } } catch {}
    try { for (const e of fs.readdirSync(ROOT, { withFileTypes: true })) if (e.isDirectory() && !e.name.startsWith('.')) out.push({ label: e.name, path: path.join(ROOT, e.name) }); } catch {}
    out.push({ label: 'vpsdash', path: path.join(home, 'vpsdash') });
    return out;
  }
  return { ROOT, list, info, clone, setup, pull, remove, detect, ghStatus, termDirs, dirOf };
};
