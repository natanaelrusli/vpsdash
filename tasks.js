// Background tasks: run a shell command detached from the dashboard (survives browser close and dashboard restarts),
// capture its output to a log file, and track/stop/re-run it.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

module.exports = function tasks({ DATA, loadJson, saveJson, audit, pushAlert }) {
  const HOME = process.env.HOME;
  const DIR = path.join(DATA, 'tasks'); fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  let db = loadJson('tasks.json', []);            // newest last
  const save = () => saveJson('tasks.json', db);
  const logPath = (id) => path.join(DIR, id + '.log');
  const exitPath = (id) => path.join(DIR, id + '.exit');
  const find = (id) => db.find((t) => t.id === id);
  const fail = (status, error) => ({ status, body: { error } });
  const allowedDir = (d) => { try { const r = fs.realpathSync(d); return (r === HOME || r.startsWith(HOME + path.sep)) && fs.statSync(r).isDirectory() ? r : null; } catch { return null; } };

  // pid + kernel start time identifies the process even if the pid is later reused
  const ticks = (pid) => { try { const s = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); return s.slice(s.lastIndexOf(')') + 2).split(' ')[19]; } catch { return null; } };
  const alive = (t) => !!t.pid && ticks(t.pid) === t.ticks;

  function settle(t) {
    if (t.status !== 'running' || alive(t)) return false;
    let code = null; try { code = parseInt(fs.readFileSync(exitPath(t.id), 'utf8'), 10); if (Number.isNaN(code)) code = null; } catch {}
    t.ended = Date.now(); t.exit = code;
    t.status = t.stopping ? 'stopped' : code === 0 ? 'done' : code == null ? 'lost' : 'failed';
    return true;
  }
  function refresh() {
    let changed = false;
    for (const t of db) if (settle(t)) {
      changed = true;
      if (t.notify && !t.stopping) pushAlert(t.status === 'done' ? 'ok' : 'alert', 'task:' + t.id, t.status === 'done' ? `Task finished: ${t.name}` : `Task ${t.status === 'lost' ? 'ended unexpectedly' : 'failed (exit ' + t.exit + ')'}: ${t.name}`, t.command.slice(0, 200));
    }
    if (changed) save();
  }
  refresh(); setInterval(refresh, 3000).unref();

  function start({ command, name, cwd, notify }, who) {
    command = String(command || '').trim();
    if (!command || command.length > 4000) return fail(400, 'Enter a command (up to 4000 characters)');
    const dir = allowedDir(cwd || HOME); if (!dir) return fail(400, 'Folder must exist inside the home directory');
    if (db.filter((t) => t.status === 'running').length >= 20) return fail(429, 'Too many running tasks (20)');
    const id = crypto.randomBytes(4).toString('hex');
    const fd = fs.openSync(logPath(id), 'a', 0o600);
    const env = { ...process.env, PATH: `${HOME}/.local/bin:${process.env.PATH}`, VD_CMD: command, VD_EXIT: exitPath(id), TERM: 'dumb', CI: '1' };
    const child = spawn('bash', ['-c', 'bash -lc "$VD_CMD"; echo $? > "$VD_EXIT"'], { cwd: dir, env, detached: true, stdio: ['ignore', fd, fd] });
    fs.closeSync(fd);
    if (!child.pid) return fail(500, 'Could not start the task');
    child.on('error', () => {}); child.unref();
    const t = { id, name: String(name || '').trim().slice(0, 60) || command.split('\n')[0].slice(0, 40), command, cwd: dir, notify: notify !== false, pid: child.pid, ticks: null, started: Date.now(), ended: null, exit: null, status: 'running' };
    // the kernel start time is available as soon as the process exists
    t.ticks = ticks(child.pid);
    db.push(t);
    const old = db.filter((x) => x.status !== 'running').slice(0, Math.max(0, db.length - 100));
    for (const o of old) { db = db.filter((x) => x !== o); try { fs.unlinkSync(logPath(o.id)); } catch {} try { fs.unlinkSync(exitPath(o.id)); } catch {} }
    save(); audit(who, `task start ${t.name}`);
    return { status: 200, body: { ok: true, id } };
  }
  function stop(id, who) {
    const t = find(id); if (!t) return fail(404, 'unknown task');
    refresh(); if (t.status !== 'running') return { status: 200, body: { ok: true } };
    t.stopping = true; save(); audit(who, `task stop ${t.name}`);
    const kill = (sig) => { try { process.kill(-t.pid, sig); } catch {} };
    kill('SIGTERM'); setTimeout(() => { if (alive(t)) kill('SIGKILL'); }, 5000).unref();
    return { status: 200, body: { ok: true } };
  }
  function rerun(id, who) {
    const t = find(id); if (!t) return fail(404, 'unknown task');
    return start({ command: t.command, name: t.name, cwd: t.cwd, notify: t.notify }, who);
  }
  function remove(id, who) {
    const t = find(id); if (!t) return fail(404, 'unknown task');
    refresh(); if (t.status === 'running') return fail(409, 'Stop the task before removing it');
    db = db.filter((x) => x !== t); save(); audit(who, `task remove ${t.name}`);
    try { fs.unlinkSync(logPath(id)); } catch {} try { fs.unlinkSync(exitPath(id)); } catch {}
    return { status: 200, body: { ok: true } };
  }
  const view = (t) => { let size = 0; try { size = fs.statSync(logPath(t.id)).size; } catch {} return { id: t.id, name: t.name, command: t.command, cwd: t.cwd, notify: t.notify, pid: t.status === 'running' ? t.pid : null, started: t.started, ended: t.ended, exit: t.exit, status: t.status, logSize: size }; };
  const list = () => { refresh(); return db.map(view).reverse(); };
  // Read the log from byte offset `from` (negative = last 64 KB).
  function tail(id, from) {
    const t = find(id); if (!t) return null;
    refresh();
    let size = 0; try { size = fs.statSync(logPath(id)).size; } catch {}
    const start = from < 0 ? Math.max(0, size - 65536) : Math.min(from, size);
    const len = Math.min(size - start, 262144);
    let text = '';
    if (len > 0) { const fd = fs.openSync(logPath(id), 'r'); const b = Buffer.alloc(len); fs.readSync(fd, b, 0, len, start); fs.closeSync(fd); text = b.toString('utf8'); }
    return { text, offset: start + len, size, truncatedStart: from < 0 && start > 0, status: t.status, exit: t.exit };
  }
  return { list, start, stop, rerun, remove, tail };
};
