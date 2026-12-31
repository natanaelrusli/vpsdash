// vpsdash domains: assign services to subdomains (nginx reverse proxy + Let's Encrypt) and add aliases.
//
// Model (persisted in data/domains.json):
//   primary: { id, kind:'primary', host, service, port, certHosts:[] }   host -> 127.0.0.1:port
//   alias:   { id, kind:'alias',   host, primary:<primary id>, mode:'serve'|'redirect' }
//     serve    = alias is another name for the same site (same content, no redirect)
//     redirect = alias 301-redirects to the primary host
// One nginx file per primary: /etc/nginx/sites-available/vpsdash-<host>.conf (+ symlink in sites-enabled).
'use strict';
const fs = require('fs');
const path = require('path');
const dns = require('dns').promises;
const crypto = require('crypto');

const HOST_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const AVAIL = '/etc/nginx/sites-available';
const ENABLED = '/etc/nginx/sites-enabled';

module.exports = function domains({ conf, run, DATA, loadJson, saveJson, audit, byName }) {
  let db = loadJson('domains.json', []);
  const save = () => saveJson('domains.json', db);
  const dconf = conf.domains || {};
  const serverIp = dconf.serverIp || ((conf.links || []).map((l) => (l.url.match(/\/\/(\d+\.\d+\.\d+\.\d+)/) || [])[1]).find(Boolean) || null);

  // serialize all mutations (nginx + certbot must not run concurrently)
  let chain = Promise.resolve();
  const locked = (fn) => { const r = chain.then(fn, fn); chain = r.catch(() => {}); return r; };

  const fileFor = (host) => `vpsdash-${host}.conf`;
  const primaries = () => db.filter((d) => d.kind === 'primary');
  const aliasesOf = (p) => db.filter((d) => d.kind === 'alias' && d.primary === p.id);
  const find = (id) => db.find((d) => d.id === id);
  const fail = (status, error) => ({ status, body: { ok: false, error } });
  const normHost = (h) => String(h || '').trim().toLowerCase().replace(/\.$/, '');

  // ---------- nginx config generation ----------
  function build(p) {
    const als = aliasesOf(p);
    const covered = new Set(p.certHosts || []);
    const hasTls = covered.has(p.host);
    const uid = p.host.replace(/[^a-z0-9]/g, '_');
    const proxy = (indent) => [
      `proxy_pass http://127.0.0.1:${p.port};`, 'proxy_http_version 1.1;',
      'proxy_set_header Host $host;', 'proxy_set_header X-Real-IP $remote_addr;',
      'proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;', 'proxy_set_header X-Forwarded-Proto $scheme;',
      'proxy_set_header Upgrade $http_upgrade;', `proxy_set_header Connection $vd_conn_${uid};`,
    ].map((l) => indent + l).join('\n');
    const cert = `    ssl_certificate /etc/letsencrypt/live/${p.host}/fullchain.pem;\n    ssl_certificate_key /etc/letsencrypt/live/${p.host}/privkey.pem;\n    include /etc/letsencrypt/options-ssl-nginx.conf;\n    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;`;
    const serve = [p.host, ...als.filter((a) => a.mode === 'serve').map((a) => a.host)];
    const redir = als.filter((a) => a.mode === 'redirect').map((a) => a.host);
    const out = [`# Managed by vpsdash (service: ${p.service}). Edit in the dashboard; manual changes are overwritten.`,
      `map $http_upgrade $vd_conn_${uid} { default upgrade; '' close; }`, ''];
    const block = (names, listen, body) => out.push(`server {\n    server_name ${names.join(' ')};\n${listen.map((l) => `    listen ${l};`).join('\n')}\n${body}\n}\n`);
    const proxyLoc = `    location / {\n${proxy('        ')}\n    }`;
    const redirTo = (scheme) => `    return 301 ${scheme}://${p.host}$request_uri;`;
    const split = (names) => [names.filter((n) => covered.has(n)), names.filter((n) => !covered.has(n))];
    const [serveTls, servePlain] = hasTls ? split(serve) : [[], serve];
    const [redirTls, redirPlain] = hasTls ? split(redir) : [[], redir];
    if (serveTls.length) {
      block(serveTls, ['443 ssl', '[::]:443 ssl'], `${cert}\n${proxyLoc}`);
      block(serveTls, ['80', '[::]:80'], '    return 301 https://$host$request_uri;');
    }
    if (redirTls.length) {
      block(redirTls, ['443 ssl', '[::]:443 ssl'], `${cert}\n${redirTo('https')}`);
      block(redirTls, ['80', '[::]:80'], '    return 301 https://$host$request_uri;');
    }
    if (servePlain.length) block(servePlain, ['80', '[::]:80'], proxyLoc);
    if (redirPlain.length) block(redirPlain, ['80', '[::]:80'], redirTo(hasTls ? 'https' : 'http'));
    return out.join('\n');
  }

  async function nginxReload() {
    const t = await run('sudo', ['-n', 'nginx', '-t']);
    if (!t.ok) return { ok: false, error: (t.stderr || t.stdout).trim() };
    const r = await run('sudo', ['-n', 'systemctl', 'reload', 'nginx']);
    return r.ok ? { ok: true } : { ok: false, error: (r.stderr || r.stdout).trim() };
  }
  // Write config for a primary, test, reload; roll back to the previous file on failure.
  async function apply(p) {
    const name = fileFor(p.host), dest = path.join(AVAIL, name), link = path.join(ENABLED, name);
    let prev = null; try { prev = fs.readFileSync(dest, 'utf8'); } catch {}
    const tmp = path.join(DATA, name + '.tmp');
    fs.writeFileSync(tmp, build(p), { mode: 0o600 });
    try {
      let r = await run('sudo', ['-n', 'install', '-m', '644', tmp, dest]);
      if (r.ok) r = await run('sudo', ['-n', 'ln', '-sfn', dest, link]);
      if (!r.ok) return { ok: false, error: (r.stderr || r.stdout).trim() };
      const t = await run('sudo', ['-n', 'nginx', '-t']);
      if (!t.ok) {
        if (prev !== null) { fs.writeFileSync(tmp, prev); await run('sudo', ['-n', 'install', '-m', '644', tmp, dest]); }
        else await run('sudo', ['-n', 'rm', '-f', dest, link]);
        return { ok: false, error: 'nginx rejected the config (rolled back): ' + (t.stderr || t.stdout).trim().slice(-400) };
      }
      return nginxReload();
    } finally { try { fs.unlinkSync(tmp); } catch {} }
  }
  async function removeFiles(p) {
    const name = fileFor(p.host);
    await run('sudo', ['-n', 'rm', '-f', path.join(AVAIL, name), path.join(ENABLED, name)]);
    return nginxReload();
  }
  // Is this hostname already used by some other nginx server block?
  async function usedElsewhere(host, ignoreFile) {
    const re = `server_name[^;]*[[:space:]]${host.replace(/\./g, '\\.')}[[:space:];]`;
    const r = await run('sudo', ['-n', 'grep', '-RlE', re, ENABLED]);
    const files = r.stdout.split('\n').filter(Boolean).filter((f) => path.basename(f) !== ignoreFile);
    return files.length ? path.basename(files[0]) : null;
  }
  async function certify(p) {
    const hosts = [p.host, ...aliasesOf(p).map((a) => a.host)];
    const args = ['-n', 'certbot', 'certonly', '--nginx', '--non-interactive', '--agree-tos', '--cert-name', p.host, '--expand', '--deploy-hook', 'systemctl reload nginx', ...hosts.flatMap((h) => ['-d', h])];
    const r = await run('sudo', args, { timeout: 180000 });
    const output = (r.stdout + r.stderr).trim().slice(-1500);
    if (!r.ok) return { ok: false, error: 'Certificate request failed. Check that DNS for every hostname points to this server.', output };
    p.certHosts = hosts; save();
    const a = await apply(p);
    return a.ok ? { ok: true, output } : { ...a, output };
  }

  // ---------- DNS ----------
  const dnsCache = new Map();
  async function dnsStatus(host) {
    const c = dnsCache.get(host);
    if (c && Date.now() - c.t < 30000) return c.v;
    let ips = [];
    try { ips = await Promise.race([dns.resolve4(host), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3000))]); } catch {}
    const status = !ips.length ? 'none' : !serverIp || ips.includes(serverIp) ? 'ok' : 'mismatch';
    const v = { status, ips }; dnsCache.set(host, { t: Date.now(), v }); return v;
  }

  // ---------- views ----------
  const view = async (d) => {
    const p = d.kind === 'primary' ? d : find(d.primary);
    const dn = await dnsStatus(d.host);
    return { ...d, certHosts: undefined, tls: !!(p && (p.certHosts || []).includes(d.host)), dns: dn.status, ips: dn.ips };
  };
  async function forService(name) {
    const mine = primaries().filter((p) => p.service === name);
    const rows = [];
    for (const p of mine) rows.push(p, ...aliasesOf(p));
    return { domains: await Promise.all(rows.map(view)), serverIp, root: dconf.root || null };
  }
  // cheap, no DNS: used in the main state poll
  const summary = (name) => primaries().filter((p) => p.service === name).flatMap((p) => [p, ...aliasesOf(p)]).map((d) => {
    const p = d.kind === 'primary' ? d : find(d.primary);
    return { host: d.host, kind: d.kind, tls: !!(p && (p.certHosts || []).includes(d.host)) };
  });

  /** The service a hostname was assigned to in the dashboard, if it was. */
  const serviceOf = (host) => { const d = db.find((x) => x.host === host), p = d && (d.kind === 'primary' ? d : find(d.primary)); return p ? p.service : null; };

  // ---------- mutations ----------
  async function validateHost(raw, selfFile) {
    const host = normHost(raw);
    if (!HOST_RE.test(host)) return { error: 'Enter a valid hostname like app.example.com' };
    if (db.some((d) => d.host === host)) return { error: `${host} is already assigned` };
    const other = await usedElsewhere(host, selfFile);
    if (other) return { error: `${host} is already configured in nginx (${other})` };
    return { host };
  }

  const addPrimary = ({ service, host: raw, port, tls }, who) => locked(async () => {
    const s = byName(service); if (!s) return fail(404, 'unknown service');
    const v = await validateHost(raw); if (v.error) return fail(400, v.error);
    const n = Number(port); if (!Number.isInteger(n) || n < 1 || n > 65535) return fail(400, 'Port must be 1-65535');
    const p = { id: crypto.randomBytes(4).toString('hex'), kind: 'primary', host: v.host, service, port: n, certHosts: [] };
    db.push(p); save(); audit(who, `domain add ${p.host} -> ${service}:${n}`);
    const a = await apply(p);
    if (!a.ok) { db = db.filter((d) => d !== p); save(); await removeFiles(p); return fail(500, a.error); }
    let warning, output;
    if (tls) { const c = await certify(p); if (!c.ok) { warning = c.error; output = c.output; } else output = c.output; }
    return { status: 200, body: { ok: true, warning, output } };
  });

  const addAlias = ({ primary, host: raw, mode }, who) => locked(async () => {
    const p = find(primary); if (!p || p.kind !== 'primary') return fail(404, 'unknown domain');
    if (mode !== 'serve' && mode !== 'redirect') return fail(400, 'Mode must be serve or redirect');
    const v = await validateHost(raw); if (v.error) return fail(400, v.error);
    const a = { id: crypto.randomBytes(4).toString('hex'), kind: 'alias', host: v.host, primary: p.id, mode };
    db.push(a); save(); audit(who, `alias add ${a.host} -> ${p.host} (${mode})`);
    const r = await apply(p);
    if (!r.ok) { db = db.filter((d) => d !== a); save(); await apply(p); return fail(500, r.error); }
    return { status: 200, body: { ok: true } };
  });

  const update = (id, { port, mode }, who) => locked(async () => {
    const d = find(id); if (!d) return fail(404, 'not found');
    const p = d.kind === 'primary' ? d : find(d.primary);
    const before = { port: d.port, mode: d.mode };
    if (d.kind === 'primary') {
      const n = Number(port); if (!Number.isInteger(n) || n < 1 || n > 65535) return fail(400, 'Port must be 1-65535');
      d.port = n;
    } else {
      if (mode !== 'serve' && mode !== 'redirect') return fail(400, 'Mode must be serve or redirect');
      d.mode = mode;
    }
    save(); audit(who, `domain update ${d.host}`);
    const r = await apply(p);
    if (!r.ok) { Object.assign(d, before); save(); await apply(p); return fail(500, r.error); }
    return { status: 200, body: { ok: true } };
  });

  const remove = (id, who) => locked(async () => {
    const d = find(id); if (!d) return fail(404, 'not found');
    audit(who, `domain remove ${d.host}`);
    if (d.kind === 'primary') {
      const ids = new Set([d.id, ...aliasesOf(d).map((a) => a.id)]);
      const r = await removeFiles(d);
      db = db.filter((x) => !ids.has(x.id)); save();
      return r.ok ? { status: 200, body: { ok: true } } : fail(500, r.error);
    }
    const p = find(d.primary);
    db = db.filter((x) => x !== d);
    if (p) p.certHosts = (p.certHosts || []).filter((h) => h !== d.host);
    save();
    const r = p ? await apply(p) : { ok: true };
    return r.ok ? { status: 200, body: { ok: true } } : fail(500, r.error);
  });

  const issueCert = (id, who) => locked(async () => {
    const d = find(id); const p = d && (d.kind === 'primary' ? d : find(d.primary));
    if (!p) return fail(404, 'not found');
    audit(who, `cert issue ${p.host}`);
    const c = await certify(p);
    return c.ok ? { status: 200, body: { ok: true, output: c.output } } : { status: 200, body: { ok: false, error: c.error, output: c.output } };
  });

  return { hosts: () => db.map((d) => d.host), forService, summary, serviceOf, addPrimary, addAlias, update, remove, issueCert, serverIp };
};
