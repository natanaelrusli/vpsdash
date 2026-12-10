// Activity: everything running or recently run in the background on this server — dashboard jobs and tasks,
// package-manager / certbot processes detected on the machine, systemd timers, and recent history.
'use strict';
const fs = require('fs');
const path = require('path');

const SYS_RE = /^(apt|apt-get|aptitude|dpkg|unattended-upgrade|certbot|snap|needrestart|do-release-upgrade|fwupdmgr)$/;
const LOGS = {
  unattended: { label: 'Unattended upgrades', file: '/var/log/unattended-upgrades/unattended-upgrades.log' },
  apt: { label: 'apt history', file: '/var/log/apt/history.log' },
  certbot: { label: 'Certbot', file: '/var/log/letsencrypt/letsencrypt.log' },
  nginx: { label: 'nginx errors', file: '/var/log/nginx/error.log' },
};
const TIMER_LABELS = {
  'certbot.timer': 'Renew HTTPS certificates', 'apt-daily.timer': 'Refresh package lists', 'apt-daily-upgrade.timer': 'Install automatic security updates',
  'logrotate.timer': 'Rotate logs', 'fstrim.timer': 'Trim disk', 'man-db.timer': 'Update man pages', 'motd-news.timer': 'MOTD news', 'e2scrub_all.timer': 'Check filesystems',
  'fwupd-refresh.timer': 'Firmware metadata refresh', 'update-notifier-download.timer': 'Download update info', 'dpkg-db-backup.timer': 'Backup package database',
};
const IMPORTANT = new Set(['certbot.timer', 'apt-daily.timer', 'apt-daily-upgrade.timer']);

module.exports = function activity({ run, jobs, tasks, getHistory, ops, conf }) {
  async function detected() {
    const r = await run('ps', ['-eo', 'pid,etimes,user:12,args', '--no-headers']);
    const out = [];
    for (const l of r.stdout.split('\n')) {
      const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/); if (!m) continue;
      const args = m[4]; const toks = args.split(/\s+/);
      if (!toks.slice(0, 2).some((t) => SYS_RE.test(path.basename(t)))) continue;
      if (/\b(list|policy|show|depends)\b/.test(args) && /^apt\b|\/apt\b/.test(toks[0])) continue; // read-only lookups (our own checks)
      out.push({ pid: +m[1], elapsed: +m[2], user: m[3], cmd: args.slice(0, 140) });
    }
    return out;
  }

  async function timers() {
    const r = await run('systemctl', ['list-timers', '--all', '--no-pager', '--output=json']);
    let rows = []; try { rows = JSON.parse(r.stdout); } catch {}
    return rows.map((t) => ({ unit: t.unit, label: TIMER_LABELS[t.unit] || '', important: IMPORTANT.has(t.unit), next: t.next ? Math.round(t.next / 1000) : null, last: t.last ? Math.round(t.last / 1000) : null, activates: t.activates }))
      .sort((a, b) => (b.important - a.important) || ((a.next || Infinity) - (b.next || Infinity)));
  }

  // package manager history (apt) parsed into events
  function aptEvents() {
    let txt = ''; try { txt = fs.readFileSync('/var/log/apt/history.log', 'utf8').slice(-80000); } catch { return []; }
    return txt.split(/\n\n+/).map((b) => {
      const f = (k) => (b.match(new RegExp(`^${k}: (.*)$`, 'm')) || [])[1];
      const start = f('Start-Date'); if (!start) return null;
      const n = (k) => (f(k) ? f(k).split('), ').length : 0);
      const parts = [n('Upgrade') && `${n('Upgrade')} upgraded`, n('Install') && `${n('Install')} installed`, n('Remove') && `${n('Remove')} removed`].filter(Boolean);
      return { ts: Date.parse(start.replace(/(\d{4}-\d\d-\d\d)\s+(\d\d:\d\d:\d\d)/, '$1T$2')), source: 'apt', status: f('Error') ? 'failed' : 'ok', title: `apt: ${(f('Commandline') || 'package change').slice(0, 80)}`, detail: parts.join(', ') + (f('Requested-By') ? ` · by ${f('Requested-By').replace(/ \(\d+\)/, '')}` : ' · automatic') };
    }).filter(Boolean).slice(-12);
  }

  async function overview() {
    const [sys, tm, cs] = await Promise.all([detected(), timers(), ops.certs()]);
    const js = jobs.list();
    const ts = tasks.list();
    const running = {
      jobs: js.filter((j) => j.status === 'running'),
      tasks: ts.filter((t) => t.status === 'running').map(({ id, name, command, started, pid }) => ({ id, name, command: command.split('\n')[0].slice(0, 120), started, pid })),
      system: sys,
    };
    const ev = [];
    for (const j of js) if (j.status !== 'running') ev.push({ ts: j.ended || j.started, source: j.kind === 'updates' ? 'updates' : j.kind === 'certs' ? 'certs' : j.kind === 'git' ? 'git' : 'job', status: j.ok ? 'ok' : 'failed', title: j.title, detail: j.who ? `started by ${j.who}` : '', ref: { type: 'job', id: j.id } });
    for (const t of ts) if (t.status !== 'running' && t.ended) ev.push({ ts: t.ended, source: 'task', status: t.status === 'done' ? 'ok' : t.status === 'stopped' ? 'info' : 'failed', title: `Task: ${t.name}`, detail: t.status === 'failed' ? `exit ${t.exit}` : t.status, ref: { type: 'task', id: t.id } });
    for (const h of getHistory().slice(-60)) ev.push({ ts: h.ts, source: h.kind === 'backup' || h.kind === 'restore' ? 'backup' : 'deploy', status: h.ok ? 'ok' : 'failed', title: `${h.kind[0].toUpperCase() + h.kind.slice(1)} · ${h.app}${h.ref && h.kind !== 'backup' ? ' ' + h.ref : ''}`, detail: [h.who === 'scheduler' ? 'scheduled' : h.who && `by ${h.who}`, h.note].filter(Boolean).join(' · ') });
    for (const c of cs) if (c.notBefore) ev.push({ ts: c.notBefore, source: 'certs', status: 'ok', title: `Certificate issued/renewed · ${c.name}`, detail: `valid until ${new Date(c.notAfter).toLocaleDateString()}` });
    ev.push(...aptEvents());
    ev.sort((a, b) => b.ts - a.ts);
    return { running, recent: ev.slice(0, 80), timers: tm, logs: Object.entries(LOGS).map(([key, l]) => ({ key, label: l.label })) };
  }

  async function log(key) {
    const l = LOGS[key]; if (!l) return null;
    const r = await run('sudo', ['-n', 'tail', '-n', '200', l.file], { timeout: 10000 });
    return { label: l.label, text: r.ok ? r.stdout : (r.stderr || 'No log available.').trim() };
  }
  return { overview, log, runningCount: () => jobs.running() + tasks.list().filter((t) => t.status === 'running').length };
};
