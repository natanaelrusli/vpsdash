// Web terminal: minimal WebSocket server (RFC 6455) bridging to a PTY (term-pty.py, tmux-backed).
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const frame = (op, payload) => {
  const len = payload.length;
  const head = len < 126 ? Buffer.from([0x80 | op, len]) : len < 65536 ? Buffer.from([0x80 | op, 126, len >> 8, len & 255]) : (() => { const b = Buffer.alloc(10); b[0] = 0x80 | op; b[1] = 127; b.writeBigUInt64BE(BigInt(len), 2); return b; })();
  return Buffer.concat([head, payload]);
};
const NAME_RE = /^[A-Za-z0-9_-]{1,40}$/;
const sessionName = (dir) => 'vd-' + path.basename(dir).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 30) + '-' + crypto.createHash('sha1').update(dir).digest('hex').slice(0, 6);

module.exports = function terminal({ server, isAuthed, run, audit, clientIp }) {
  const HOME = process.env.HOME;
  const HELPER = path.join(__dirname, 'term-pty.py');
  const allowedDir = (d) => { try { const r = fs.realpathSync(d); return (r === HOME || r.startsWith(HOME + path.sep)) && fs.statSync(r).isDirectory() ? r : null; } catch { return null; } };
  let live = 0;

  // Everything in the dashboard's own cgroup dies when its service restarts, so the tmux server gets a systemd scope of its own.
  // Without a systemd user session this does nothing, and tmux starts inside the service as a fallback.
  let starting = null;
  const ensureTmux = () => starting ??= (async () => {
    if ((await run('tmux', ['list-sessions'])).ok) return;
    const env = { ...process.env, XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid()}` };
    await run('systemd-run', ['--user', '--scope', '--quiet', '--collect', 'tmux', 'start-server', ';', 'set-option', '-s', 'exit-empty', 'off'], { env, timeout: 8000 });
  })().finally(() => { starting = null; });

  server.on('upgrade', async (req, socket) => {
    socket.on('error', () => {}); // the browser may leave while tmux starts
    const url = new URL(req.url, 'http://x');
    const deny = (code, msg) => { socket.write(`HTTP/1.1 ${code} ${msg}\r\nConnection: close\r\n\r\n`); socket.destroy(); };
    if (url.pathname !== '/api/terminal') return deny(404, 'Not Found');
    if (!isAuthed(req)) return deny(401, 'Unauthorized');
    const o = req.headers.origin;
    if (!o || new URL(o).host !== req.headers.host) return deny(403, 'Forbidden');
    const dir = allowedDir(url.searchParams.get('dir') || HOME);
    if (!dir) return deny(400, 'Bad directory');
    if (live >= 8) return deny(429, 'Too many terminals');
    const key = req.headers['sec-websocket-key']; if (!key) return deny(400, 'Bad Request');
    await ensureTmux();
    if (socket.destroyed) return;
    socket.write(['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Accept: ${crypto.createHash('sha1').update(key + GUID).digest('base64')}`, '', ''].join('\r\n'));
    socket.setNoDelay(true);

    const named = url.searchParams.get('session');
    if (named && !NAME_RE.test(named)) return deny(400, 'Bad session');
    const sess = named ? 'vd-' + named : sessionName(dir);
    audit(clientIp(req), `terminal open ${dir}`);
    live++;
    const child = spawn('python3', ['-I', HELPER, dir, sess], { stdio: ['pipe', 'pipe', 'inherit', 'pipe'], env: process.env });
    const ctl = child.stdio[3];
    const send = (op, buf) => { if (!socket.destroyed) socket.write(frame(op, buf)); };
    child.stdout.on('data', (d) => send(2, d));
    let closed = false;
    const end = (why) => { if (closed) return; closed = true; live--; try { child.kill('SIGHUP'); } catch {} if (!socket.destroyed) { send(8, Buffer.from([3, 232])); socket.end(); } if (why) audit(clientIp(req), `terminal closed ${dir} (${why})`); };
    child.on('exit', () => end('shell exited'));
    child.on('error', () => end('spawn error'));
    socket.on('close', () => end('client left')); socket.on('error', () => end('socket error'));

    let buf = Buffer.alloc(0); let msg = []; let msgOp = 0;
    const onMessage = (op, data) => {
      if (op === 1) {
        let m; try { m = JSON.parse(data.toString()); } catch { return; }
        if (m.t === 'i' && typeof m.d === 'string') child.stdin.write(m.d);
        else if (m.t === 'r') { const c = Math.max(2, Math.min(500, m.c | 0)), r = Math.max(2, Math.min(200, m.r | 0)); ctl.write(`${c} ${r}\n`); }
      }
    };
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        if (buf.length < 2) return;
        const fin = !!(buf[0] & 0x80), op = buf[0] & 15, masked = !!(buf[1] & 0x80);
        let len = buf[1] & 127, off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
        if (len > 1 << 20 || !masked) return end('protocol');
        if (buf.length < off + 4 + len) return;
        const mask = buf.subarray(off, off + 4); const data = Buffer.from(buf.subarray(off + 4, off + 4 + len));
        for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
        buf = buf.subarray(off + 4 + len);
        if (op === 8) return end('close frame');
        if (op === 9) { send(10, data); continue; }
        if (op === 10) continue;
        if (op !== 0) { msgOp = op; msg = []; }
        msg.push(data);
        if (fin) { onMessage(msgOp, Buffer.concat(msg)); msg = []; }
      }
    });
  });

  const lastLine = async (name) => {
    const r = await run('tmux', ['capture-pane', '-p', '-t', name, '-S', '-8']);
    return r.stdout.split('\n').map((l) => l.trimEnd()).filter(Boolean).slice(-1)[0] || '';
  };
  const sessions = async () => {
    const r = await run('tmux', ['list-sessions', '-F', '#{session_name}\t#{session_path}\t#{session_attached}\t#{session_created}']);
    const rows = r.stdout.split('\n').filter((l) => l.startsWith('vd-')).map((l) => { const [name, p, att, created] = l.split('\t'); return { name: name.slice(3), path: p, attached: +att, created: +created * 1000 }; });
    return Promise.all(rows.map(async (x) => ({ ...x, preview: (await lastLine('vd-' + x.name)).slice(0, 160) })));
  };
  // Start a detached session running argv (a login shell when empty).
  const launch = async (name, dir, argv, who, note = '') => {
    await ensureTmux();
    // tmux takes a ';' at the end of an argument as its own command separator
    const args = ['new-session', '-d', '-s', 'vd-' + name, '-c', dir, ...argv].map((a) => a.replace(/;$/, '\\;'));
    const r = await run('tmux', args);
    if (!r.ok) return { status: /duplicate/.test(r.stderr) ? 409 : 500, body: { error: /duplicate/.test(r.stderr) ? `A terminal named "${name}" already exists` : (r.stderr || 'could not start tmux').trim() } };
    await run('tmux', ['set-option', '-t', 'vd-' + name, 'status', 'off']); await run('tmux', ['set-option', '-t', 'vd-' + name, 'mouse', 'on']);
    audit(who, `terminal create ${name}${note}`);
    return { status: 200, body: { ok: true } };
  };
  // A named terminal; with a command it runs in the background and the shell stays open afterwards.
  const create = async ({ name, dir, command }, who) => {
    if (!NAME_RE.test(String(name || ''))) return { status: 400, body: { error: 'Name: letters, digits, - and _ (max 40)' } };
    const d = allowedDir(dir || HOME); if (!d) return { status: 400, body: { error: 'Folder must exist inside the home directory' } };
    const cmd = String(command || '').trim(); if (cmd.length > 4000) return { status: 400, body: { error: 'Command too long' } };
    return launch(name, d, cmd ? ['bash', '-lc', `${cmd}\n\nexec bash -l`] : [], who, cmd ? ' (command)' : '');
  };
  // '=' asks for the exact name; otherwise tmux falls back to any session that starts with it
  const killSession = async (name) => NAME_RE.test(String(name)) && (await run('tmux', ['kill-session', '-t', '=vd-' + name])).ok;
  const kill = async (dir) => { const d = allowedDir(dir); if (!d) return false; return (await run('tmux', ['kill-session', '-t', sessionName(d)])).ok; };
  return { sessions, launch, create, killSession, kill, allowedDir };
};
