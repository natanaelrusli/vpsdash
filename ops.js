// Certificates, public uptime probes, firewall/open ports, security & updates.
'use strict';
const fs = require('fs');
const https = require('https');
const http = require('http');

module.exports = function ops({ conf, run, evaluate, doms, jobs, uptime }) {
  const LE = '/etc/letsencrypt/live';
  const WARN_DAYS = (conf.alerts && conf.alerts.certWarnDays) || 14;

  // ---------- certificates ----------
  let certCache = { t: 0, v: [] };
  async function certs(force) {
    if (!force && Date.now() - certCache.t < 5 * 60e3) return certCache.v;
    const ls = await run('sudo', ['-n', 'ls', LE]);
    const names = ls.stdout.split('\n').filter((n) => /^[\w.-]+$/.test(n) && n !== 'README');
    const out = [];
    for (const name of names) {
      const r = await run('sudo', ['-n', 'openssl', 'x509', '-in', `${LE}/${name}/cert.pem`, '-noout', '-startdate', '-enddate', '-ext', 'subjectAltName']);
      if (!r.ok) continue;
      const end = Date.parse((r.stdout.match(/notAfter=(.+)/) || [])[1] || '');
      const start = Date.parse((r.stdout.match(/notBefore=(.+)/) || [])[1] || '');
      const domains = [...r.stdout.matchAll(/DNS:([^,\s]+)/g)].map((m) => m[1]);
      out.push({ name, domains, notBefore: start || null, notAfter: end || null, daysLeft: end ? Math.floor((end - Date.now()) / 864e5) : null });
    }
    certCache = { t: Date.now(), v: out };
    return out;
  }
  async function certbotTimer() {
    const r = await run('systemctl', ['is-active', 'certbot.timer']);
    return r.stdout.trim() === 'active';
  }
  const renew = (dryRun, who) => jobs.start(dryRun ? 'Certificate renewal (dry run)' : 'Renew certificates', [
    { cmd: 'sudo', args: ['-n', 'certbot', 'renew', '--no-random-sleep-on-renew', ...(dryRun ? ['--dry-run'] : []), '--deploy-hook', 'systemctl reload nginx'], timeout: 10 * 60e3 },
  ], who, () => { certCache.t = 0; }, 'certs');

  // ---------- public uptime probes ----------
  const pub = new Map(); // host -> { ok, status, ms, error, at, hist: [bool], tls }
  const HIST = 1440;
  function probe(host, tls) {
    return new Promise((resolve) => {
      const t0 = Date.now();
      const lib = tls ? https : http;
      const req = lib.request({ host, port: tls ? 443 : 80, path: '/', method: 'GET', timeout: 8000, servername: host, headers: { 'User-Agent': 'vpsdash-uptime' } }, (res) => {
        res.resume();
        resolve({ ok: res.statusCode > 0 && res.statusCode < 500, status: res.statusCode, ms: Date.now() - t0, error: res.statusCode >= 500 ? `HTTP ${res.statusCode}` : null });
      });
      req.on('timeout', () => { req.destroy(); resolve({ ok: false, status: 0, ms: null, error: 'timeout' }); });
      req.on('error', (e) => resolve({ ok: false, status: 0, ms: null, error: e.code || e.message }));
      req.end();
    });
  }
  async function targets() {
    const cs = await certs();
    const tlsHosts = new Set(cs.flatMap((c) => c.domains).filter((d) => !d.startsWith('*')));
    const hosts = new Set([...tlsHosts, ...doms.hosts()]);
    return [...hosts].sort().map((host) => ({ host, tls: tlsHosts.has(host) }));
  }
  async function checkPublic() {
    try {
      const ts = await targets();
      await Promise.all(ts.map(async ({ host, tls }) => {
        const r = await probe(host, tls);
        const prev = pub.get(host) || { hist: [] };
        const hist = [...prev.hist, r.ok].slice(-HIST);
        pub.set(host, { ...r, at: Date.now(), hist, tls });
        uptime.record(host, r);
        evaluate('pub:' + host, !r.ok, `${host} is unreachable`, r.error || '', 3);
      }));
      for (const h of [...pub.keys()]) if (!ts.some((t) => t.host === h)) pub.delete(h);
      uptime.prune(ts.map((t) => t.host));
    } catch (e) { console.error('[pub] check failed:', e.message); }
  }
  async function checkCerts() {
    try {
      for (const c of await certs(true)) evaluate('cert:' + c.name, c.daysLeft != null && c.daysLeft < WARN_DAYS, `Certificate ${c.name} ${c.daysLeft < 0 ? 'has expired' : `expires in ${c.daysLeft} day(s)`}`, 'Renewal may be failing — check Domains → Renew now', 1);
    } catch (e) { console.error('[cert] check failed:', e.message); }
  }
  setTimeout(checkPublic, 20000).unref(); setInterval(checkPublic, 60000).unref();
  setTimeout(checkCerts, 30000).unref(); setInterval(checkCerts, 15 * 60e3).unref();

  async function domainsOverview() {
    const [cs, timer, ts] = await Promise.all([certs(), certbotTimer(), targets()]);
    return {
      certs: cs, certbotTimer: timer, warnDays: WARN_DAYS,
      targets: ts.map(({ host, tls }) => {
        const p = pub.get(host);
        return { host, tls, checked: !!p, ok: p ? p.ok : null, status: p ? p.status : null, ms: p ? p.ms : null, error: p ? p.error : null, at: p ? p.at : null, uptime: p && p.hist.length ? +(100 * p.hist.filter(Boolean).length / p.hist.length).toFixed(2) : null, samples: p ? p.hist.length : 0 };
      }),
    };
  }

  // ---------- firewall & listening ports ----------
  const isLocal = (a) => /^(127\.|\[?::1\]?$)/.test(a);
  async function firewall() {
    const [u, ss] = await Promise.all([run('sudo', ['-n', 'ufw', 'status', 'numbered']), run('sudo', ['-n', 'ss', '-tlnpH'])]);
    const active = /Status:\s*active/i.test(u.stdout);
    const rules = u.stdout.split('\n').filter((l) => /^\[\s*\d+\]/.test(l)).map((l) => l.replace(/^\[\s*\d+\]\s*/, '').replace(/\s{2,}/g, '  '));
    const known = new Map();
    for (const s of conf.services) { const p = s.port || (s.health && (s.health.match(/:(\d+)/) || [])[1]); if (p) known.set(+p, s.label || s.name); }
    for (const l of conf.links || []) { const m = l.url.match(/:(\d+)/); if (m) known.set(+m[1], l.label); }
    const seen = new Set(); const listening = [];
    for (const line of ss.stdout.split('\n').filter(Boolean)) {
      const c = line.trim().split(/\s+/); const local = c[3] || ''; const i = local.lastIndexOf(':');
      const addr = local.slice(0, i).replace(/%.*$/, ''); const port = +local.slice(i + 1);
      const pm = (c[5] || '').match(/\("([^"]+)",pid=(\d+)/);
      const key = `${port}/${isLocal(addr) ? 'l' : 'p'}`; if (seen.has(key)) continue; seen.add(key);
      listening.push({ port, addr, public: !isLocal(addr), proc: pm ? pm[1] : '', pid: pm ? +pm[2] : 0, label: known.get(port) || '' });
    }
    listening.sort((a, b) => (b.public - a.public) || a.port - b.port);
    const risky = listening.filter((l) => l.public && ![22, 80, 443].includes(l.port));
    const warnings = [];
    if (!active) warnings.push('Firewall (ufw) is inactive: every listening port is reachable from the internet unless your cloud provider filters it.');
    if (risky.length) warnings.push(`${risky.length} public port(s) besides SSH/HTTP/HTTPS: ${risky.map((r) => r.port).join(', ')}. Bind internal services to 127.0.0.1 or put them behind a domain.`);
    return { ufw: { installed: u.ok || /Status/.test(u.stdout), active, rules }, listening, warnings, canReadPorts: ss.ok };
  }

  // ---------- security & updates ----------
  let secCache = { t: 0, v: null };
  async function security(force) {
    if (!force && secCache.v && Date.now() - secCache.t < 5 * 60e3) return secCache.v;
    const [apt, sshd, jr, last, f2b, uu] = await Promise.all([
      run('apt', ['list', '--upgradable'], { timeout: 30000 }),
      run('sudo', ['-n', 'sshd', '-T']),
      run('sudo', ['-n', 'journalctl', '-u', 'ssh', '-u', 'sshd', '--since', '24 hours ago', '--no-pager', '-o', 'cat']),
      run('last', ['-n', '8', '-i', '-w']),
      run('systemctl', ['is-active', 'fail2ban']),
      run('systemctl', ['is-active', 'unattended-upgrades']),
    ]);
    const pk = apt.stdout.split('\n').filter((l) => l.includes('/') && !l.startsWith('Listing'));
    const packages = pk.map((l) => ({ name: l.split('/')[0], line: l, security: /-security/.test(l) }));
    const cfg = Object.fromEntries(sshd.stdout.split('\n').map((l) => l.split(' ')).filter((p) => p[1]).map((p) => [p[0], p.slice(1).join(' ')]));
    const bad = jr.stdout.split('\n').filter((l) => /Failed password|Invalid user|authentication failure|Connection closed by invalid/.test(l));
    const ips = {}; for (const l of bad) { const m = l.match(/(\d+\.\d+\.\d+\.\d+)/); if (m) ips[m[1]] = (ips[m[1]] || 0) + 1; }
    let rebootPkgs = []; try { rebootPkgs = fs.readFileSync('/var/run/reboot-required.pkgs', 'utf8').split('\n').filter(Boolean); } catch {}
    const v = {
      updates: { total: packages.length, security: packages.filter((p) => p.security).length, packages: packages.slice(0, 60) },
      reboot: { required: fs.existsSync('/var/run/reboot-required'), packages: rebootPkgs },
      ssh: { port: cfg.port || '22', passwordAuth: cfg.passwordauthentication || '?', rootLogin: cfg.permitrootlogin || '?', pubkey: cfg.pubkeyauthentication || '?' },
      failed24h: { total: bad.length, top: Object.entries(ips).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([ip, n]) => ({ ip, n })) },
      logins: last.stdout.split('\n').filter((l) => l && !/^wtmp|^reboot/.test(l)).slice(0, 8),
      fail2ban: f2b.stdout.trim() === 'active', autoUpdates: uu.stdout.trim() === 'active',
    };
    secCache = { t: Date.now(), v }; return v;
  }
  const DEB = ['-n', 'env', 'DEBIAN_FRONTEND=noninteractive'];
  const updates = (mode, who) => jobs.start({ refresh: 'Refresh package lists', security: 'Install security updates', all: 'Install all updates' }[mode], [
    { cmd: 'sudo', args: [...DEB, 'apt-get', 'update'], timeout: 5 * 60e3 },
    ...(mode === 'security' ? [{ cmd: 'sudo', args: ['-n', 'unattended-upgrade', '-v'], timeout: 30 * 60e3 }] : mode === 'all' ? [{ cmd: 'sudo', args: [...DEB, 'apt-get', '-y', 'upgrade'], timeout: 30 * 60e3 }] : []),
  ], who, () => { secCache.t = 0; }, 'updates');

  const monitors = async () => (await targets()).map(({ host, tls }) => uptime.summary(host, tls));
  return { monitors, certs, domainsOverview, renew, firewall, security, updates };
};
