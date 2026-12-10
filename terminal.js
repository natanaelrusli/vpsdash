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
const sessionName = (dir) => 'vd-' + path.basename(dir).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 30) + '-' + crypto.createHash('sha1').update(dir).digest('hex').slice(0, 6);

module.exports = function terminal({ server, isAuthed, run, audit, clientIp }) {
  const HOME = process.env.HOME;
  const HELPER = path.join(__dirname, 'term-pty.py');
  const allowedDir = (d) => { try { const r = fs.realpathSync(d); return (r === HOME || r.startsWith(HOME + path.sep)) && fs.statSync(r).isDirectory() ? r : null; } catch { return null; } };
  let live = 0;

  server.on('upgrade', (req, socket) => {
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
    socket.write(['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Accept: ${crypto.createHash('sha1').update(key + GUID).digest('base64')}`, '', ''].join('\r\n'));
    socket.setNoDelay(true);

    const sess = sessionName(dir);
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

  const sessions = async () => {
    const r = await run('tmux', ['list-sessions', '-F', '#{session_name}\t#{session_path}\t#{session_attached}\t#{session_created}']);
    return r.stdout.split('\n').filter((l) => l.startsWith('vd-')).map((l) => { const [name, p, att, created] = l.split('\t'); return { name, path: p, attached: +att, created: +created * 1000 }; });
  };
  const kill = async (dir) => { const d = allowedDir(dir); if (!d) return false; return (await run('tmux', ['kill-session', '-t', sessionName(d)])).ok; };
  return { sessions, kill, allowedDir };
};
