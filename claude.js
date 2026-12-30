// Claude Code: pick a folder and start an interactive session there. Each one runs in a named background terminal, so it
// keeps working without a browser and opens on the Terminal page like any other session.
'use strict';
const fs = require('fs');
const path = require('path');

module.exports = function claude({ term }) {
  const HOME = process.env.HOME;
  const MAX_FOLDERS = 500;
  const fail = (status, error) => ({ status, body: { error } });

  // systemd starts the dashboard with a bare PATH, so also look where Claude Code's installers put it
  const binary = () => [path.join(HOME, '.local/bin'), path.join(HOME, '.claude/local'), ...(process.env.PATH || '').split(':').filter(Boolean)]
    .map((d) => path.join(d, 'claude')).find((f) => { try { fs.accessSync(f, fs.constants.X_OK); return fs.statSync(f).isFile(); } catch { return false; } }) || null;

  // The folder picker: one level of visible folders at a time, never above the home directory.
  function folders(dir) {
    const d = term.allowedDir(dir || HOME); if (!d) return fail(400, 'Folder must exist inside the home directory');
    let entries; try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return fail(400, 'Cannot read this folder'); }
    const names = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules').map((e) => e.name).sort((a, b) => a.localeCompare(b));
    return { status: 200, body: {
      installed: !!binary(), home: HOME, asked: dir || '', dir: d, // dir has symlinks resolved, asked is what the page sent
      parent: d === HOME ? null : path.dirname(d), more: Math.max(0, names.length - MAX_FOLDERS),
      folders: names.slice(0, MAX_FOLDERS).map((name) => ({ name, path: path.join(d, name), git: fs.existsSync(path.join(d, name, '.git')) })),
    } };
  }

  async function start({ dir, prompt, resume }, who) {
    const bin = binary(); if (!bin) return fail(400, 'Claude Code is not installed on this server');
    const d = typeof dir === 'string' && dir ? term.allowedDir(dir) : null; if (!d) return fail(400, 'Folder must exist inside the home directory');
    const text = typeof prompt === 'string' ? prompt.trim() : ''; if (text.length > 4000) return fail(400, 'First message too long (up to 4000 characters)');
    // passed as separate arguments, so nothing in the message is read by a shell; the shell that stays open shows why claude ended
    const argv = ['bash', '-lc', '"$0" "$@"; exec bash -l', bin, ...(resume === true ? ['--continue'] : []), ...(text ? ['--', text] : [])];
    const base = 'claude-' + (path.basename(d).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 28) || 'session');
    for (let n = 1; n <= 20; n++) {
      const name = n === 1 ? base : `${base}-${n}`;
      const r = await term.launch(name, d, argv, who, ` (claude in ${d})`);
      if (r.status !== 409) return r.status === 200 ? { status: 200, body: { ok: true, session: name, dir: d } } : r;
    }
    return fail(429, 'Too many Claude sessions for this folder; end one first');
  }
  return { folders, start };
};
