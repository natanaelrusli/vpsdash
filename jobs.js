// Tiny background job runner: sequential steps, captured output, polled by the UI.
'use strict';
const { spawn } = require('child_process');
const crypto = require('crypto');

module.exports = function jobs({ audit, loadJson, saveJson }) {
  const map = new Map();
  for (const j of loadJson('jobs.json', [])) {
    if (j.status === 'running') { j.status = 'failed'; j.ok = false; j.ended = j.ended || Date.now(); j.output += '\n[interrupted: the dashboard restarted while this was running — the underlying process may still be running, see Activity → Detected on server]\n'; }
    map.set(j.id, j);
  }
  let dirty = false;
  const persist = () => { dirty = false; saveJson('jobs.json', [...map.values()].slice(-100).map((j) => ({ ...j, output: j.output.slice(-30000) }))); };
  setInterval(() => { if (dirty || [...map.values()].some((j) => j.status === 'running')) persist(); }, 5000).unref();
  const MAX_OUT = 200 * 1024;
  const env = (extra) => ({ ...process.env, PATH: `${process.env.HOME}/.local/bin:${process.env.PATH}`, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new', ...extra });

  const append = (job, t) => { job.output += t.replace(/\r(?!\n)/g, '\n'); if (job.output.length > MAX_OUT) job.output = '…(truncated)\n' + job.output.slice(-MAX_OUT * 0.8); };
  // Forget the oldest finished jobs.
  const trim = () => { for (const k of [...map.keys()].slice(0, Math.max(0, map.size - 30))) if (map.get(k).status !== 'running') map.delete(k); };

  function runStep(job, step) {
    return new Promise((resolve) => {
      const [cmd, args] = step.shell ? ['bash', ['-lc', step.shell]] : [step.cmd, step.args || []];
      job.output += `\n$ ${step.shell || [cmd, ...args].join(' ')}\n`;
      const p = spawn(cmd, args, { cwd: step.cwd, env: env(step.env), stdio: ['ignore', 'pipe', 'pipe'] });
      const add = (d) => append(job, d.toString());
      p.stdout.on('data', add); p.stderr.on('data', add);
      const t = setTimeout(() => { job.output += '\n[timed out]\n'; p.kill('SIGTERM'); }, step.timeout || 30 * 60e3);
      p.on('error', (e) => { clearTimeout(t); job.output += `\n[failed to start: ${e.message}]\n`; resolve(1); });
      p.on('close', (code) => { clearTimeout(t); resolve(code ?? 1); });
    });
  }

  function start(title, steps, who, onDone, kind = 'job') {
    const id = crypto.randomBytes(4).toString('hex');
    const job = { id, title, kind, who: who || '', status: 'running', ok: null, output: '', started: Date.now(), ended: null, step: 0, steps: steps.length };
    map.set(id, job);
    trim();
    audit(who, `job ${title}`); persist();
    (async () => {
      let ok = true; const queue = [...steps]; let i = 0;
      while (queue.length) {
        const st = queue.shift();
        if (st.lazy) { const more = st.lazy() || []; if (!more.length) job.output += '\nNo setup steps detected.\n'; queue.unshift(...more); job.steps = i + queue.length; continue; }
        job.step = ++i;
        if ((await runStep(job, st)) !== 0) { ok = false; break; }
      }
      if (onDone) try { await onDone({ ...job, ok }); } catch {}
      job.ok = ok; job.status = ok ? 'done' : 'failed'; job.ended = Date.now();
      job.output += ok ? '\n✔ finished\n' : '\n✘ failed\n'; persist();
    })();
    return job;
  }
  /** A job whose work happens elsewhere (a runner, a deploy): the caller appends output and ends it. */
  function open(title, who, kind) {
    const id = crypto.randomBytes(4).toString('hex');
    const job = { id, title, kind, who: who || '', status: 'running', ok: null, output: '', started: Date.now(), ended: null, step: 1, steps: 1 };
    map.set(id, job); trim(); audit(who, `job ${title}`); persist();
    return {
      id, log: (t) => append(job, t),
      finish(ok) { job.ok = ok; job.status = ok ? 'done' : 'failed'; job.ended = Date.now(); append(job, ok ? '\n✔ finished\n' : '\n✘ failed\n'); persist(); },
    };
  }
  const get = (id) => map.get(id) || null;
  const list = () => [...map.values()].reverse().map(({ output, ...j }) => j);
  const running = () => [...map.values()].filter((j) => j.status === 'running').length;
  return { start, open, get, list, running };
};
