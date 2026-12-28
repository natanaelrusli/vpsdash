// Databases for deployed apps: one PostgreSQL role + database per app on this server, or a SQLite file in the app's shared folder.
// PostgreSQL is administered as the "postgres" system user (peer auth); apps connect over localhost with their own password.
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { pipeline } = require('stream/promises');

const TYPES = ['postgres', 'sqlite'];
const INSTALL = 'Install PostgreSQL first: in the dashboard, Apps → Install PostgreSQL';

module.exports = function databases({ jobs }) {
  // cwd "/" because the postgres user may not enter our home directory
  const admin = (cmd, args) => spawn('sudo', ['-n', '-u', 'postgres', cmd, ...args], { cwd: '/', stdio: ['pipe', 'pipe', 'pipe'] });
  const exit = (p) => new Promise((resolve, reject) => {
    let err = ''; p.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    p.on('error', reject); p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.trim().slice(-600) || `exit ${code}`))));
  });
  /** Runs SQL as superuser. Goes through stdin, so passwords never show up in the process list. */
  async function sql(text, db = 'postgres') {
    const p = admin('psql', ['-XAtq', '-v', 'ON_ERROR_STOP=1', '-d', db]); let out = '';
    p.stdout.on('data', (d) => { out += d; }); p.stdin.on('error', () => {}); p.stdin.end(text);
    await exit(p); return out.trim();
  }

  let cache = { t: 0, v: null };
  /** { version, port } of the local PostgreSQL, or null. */
  async function postgres(fresh = false) {
    if (!fresh && Date.now() - cache.t < (cache.v ? 30e3 : 5e3)) return cache.v;
    let v = null; try { const [port, version] = (await sql('show port; show server_version;')).split('\n'); v = { port: +port, version: version.split(' ')[0] }; } catch {}
    cache = { t: Date.now(), v }; return v;
  }
  function install(who) {
    const apt = (...a) => ({ cmd: 'sudo', args: ['-n', 'env', 'DEBIAN_FRONTEND=noninteractive', 'NEEDRESTART_SUSPEND=1', 'apt-get', '-o', 'DPkg::Lock::Timeout=300', ...a] });
    return jobs.start('Install PostgreSQL', [apt('update'), apt('install', '-y', '--no-install-recommends', 'postgresql'), { cmd: 'sudo', args: ['-n', 'systemctl', 'enable', '--now', 'postgresql'] }], who, () => { cache.t = 0; });
  }

  const createSql = (db, owner) => `CREATE DATABASE ${db} OWNER ${owner} TEMPLATE template0 ENCODING 'UTF8';\nREVOKE ALL ON DATABASE ${db} FROM PUBLIC;\n`;
  /** Creates the database for an app and returns what to remember about it. `name` is a validated app name. */
  async function provision(type, name, shared) {
    if (type === 'sqlite') { fs.mkdirSync(path.join(shared, 'db'), { recursive: true, mode: 0o700 }); return { type, path: path.join(shared, 'db', 'app.sqlite') }; }
    const pg = await postgres(true); if (!pg) throw new Error(INSTALL);
    const id = 'vd_' + name.replace(/-/g, '_'), password = crypto.randomBytes(24).toString('hex');
    // Names are not reused silently: an existing database could belong to something else.
    if (await sql(`SELECT 1 FROM pg_database WHERE datname = '${id}'`)) throw new Error(`A PostgreSQL database called ${id} already exists on this server; rename or drop it first`);
    if (await sql(`SELECT 1 FROM pg_roles WHERE rolname = '${id}'`)) throw new Error(`A PostgreSQL role called ${id} already exists on this server; drop it first`);
    await sql(`CREATE ROLE ${id} LOGIN PASSWORD '${password}';\n`);
    try { await sql(createSql(id, id)); } catch (e) { await sql(`DROP ROLE ${id};`).catch(() => {}); throw e; }
    return { type, name: id, password, port: pg.port };
  }
  const env = (d) => (!d ? {} : d.type === 'sqlite' ? { DATABASE_URL: `file:${d.path}`, DATABASE_PATH: d.path } : { DATABASE_URL: `postgresql://${d.name}:${d.password}@127.0.0.1:${d.port}/${d.name}` });

  const kick = (db) => `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${db}';\n`;
  async function drop(d) {
    if (d.type !== 'postgres') return; // the SQLite file goes with the app's folder
    await sql(`DROP DATABASE IF EXISTS ${d.name} WITH (FORCE);\nDROP ROLE IF EXISTS ${d.name};\n`);
  }
  async function size(d) {
    try { return d.type === 'sqlite' ? fs.statSync(d.path).size : +(await sql(`SELECT pg_database_size('${d.name}')`)); } catch { return null; }
  }

  /** Consistent gzipped SQL dump of a PostgreSQL database. */
  async function dump(db, file) {
    const p = admin('pg_dump', [db]); p.stdin.end();
    await Promise.all([exit(p), pipeline(p.stdout, zlib.createGzip({ level: 6 }), fs.createWriteStream(file, { mode: 0o600 }))]);
  }
  /** Loads a dump into a new database first and swaps it in only when all of it loaded. */
  async function restore(db, file) {
    const tmp = `${db}_new`.slice(-63), old = `${db}_old`.slice(-63);
    await sql(`DROP DATABASE IF EXISTS ${tmp} WITH (FORCE);\n${createSql(tmp, db)}`);
    try {
      const p = admin('psql', ['-Xq', '-v', 'ON_ERROR_STOP=1', '--single-transaction', '-d', tmp]); p.stdout.resume();
      const [r, piped] = await Promise.allSettled([exit(p), pipeline(fs.createReadStream(file), zlib.createGunzip(), p.stdin)]);
      if (r.status === 'rejected') throw r.reason; if (piped.status === 'rejected') throw piped.reason;
      await sql(`DROP DATABASE IF EXISTS ${old} WITH (FORCE);\n${kick(db)}ALTER DATABASE ${db} RENAME TO ${old};\n`);
      try { await sql(`ALTER DATABASE ${tmp} RENAME TO ${db};\n`); } catch (e) { await sql(`ALTER DATABASE ${old} RENAME TO ${db};\n`); throw e; }
      await sql(`DROP DATABASE ${old} WITH (FORCE);\n`).catch(() => {});
    } catch (e) { await sql(`DROP DATABASE IF EXISTS ${tmp} WITH (FORCE);\n`).catch(() => {}); throw e; }
  }
  return { TYPES, INSTALL, postgres, install, provision, env, drop, size, dump, restore };
};
