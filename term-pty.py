#!/usr/bin/env python3
# PTY bridge for the vpsdash web terminal.
#   stdin/stdout = terminal data, fd 3 = control channel ("cols rows\n").
# Uses tmux (if present) so shells survive browser disconnects.
import os, pty, sys, select, fcntl, termios, struct, signal, shutil

cwd, sess = sys.argv[1], sys.argv[2]
env = dict(os.environ, TERM='xterm-256color', COLORTERM='truecolor')
if shutil.which('tmux'):
    argv = ['tmux', 'new-session', '-A', '-s', sess, '-c', cwd, ';', 'set-option', 'status', 'off', ';', 'set-option', 'mouse', 'on']
else:
    argv = [os.environ.get('SHELL', '/bin/bash'), '-l']

pid, fd = pty.fork()
if pid == 0:
    os.chdir(cwd)
    os.execvpe(argv[0], argv, env)

def resize(cols, rows):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))

buf = b''
try:
    while True:
        r, _, _ = select.select([0, 3, fd], [], [])
        if fd in r:
            try:
                d = os.read(fd, 65536)
            except OSError:
                break
            if not d:
                break
            os.write(1, d)
        if 0 in r:
            d = os.read(0, 65536)
            if not d:
                break
            os.write(fd, d)
        if 3 in r:
            d = os.read(3, 256)
            if not d:
                break
            buf += d
            while b'\n' in buf:
                line, buf = buf.split(b'\n', 1)
                try:
                    c, rw = line.split()
                    resize(int(c), int(rw))
                except Exception:
                    pass
finally:
    try:
        os.kill(pid, signal.SIGHUP)
    except Exception:
        pass
