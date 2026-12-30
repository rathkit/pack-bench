// One measurement in a process of its own, which ends with it. A tool is started by copying the process that starts it (fork), and that takes longer the
// more memory it holds: 0.8 ms more at 160 MB and 9 ms more at 350 MB. The runner grows during a long run (it speaks to every development server), so
// tools started by the runner itself got slower from workload to workload, the ones that take under 20 ms the most.
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const self = fileURLToPath(import.meta.url);

export const inFreshProcess = (kind, options) =>
  new Promise((resolve, reject) => {
    const child = fork(self, ['--cell'], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    let answer = null;
    child.on('message', (m) => (answer = m));
    child.on('error', reject);
    child.on('close', (code) => (answer?.result !== undefined ? resolve(answer.result) : reject(new Error(answer?.error ?? `the measuring process ended early (${code})`))));
    child.send({ kind, options });
  });

if (process.argv[1] === self && process.argv[2] === '--cell') {
  const jobs = {
    builds: async (o) => (await import('./builds.mjs')).measureBuilds(o),
    reference: async (o) => (await import('./builds.mjs')).packReference(o),
    rebuild: async ({ production, ...o }) => {
      const { createTools, workloads } = await import('./lib.mjs');
      return (await import('./rebuild.mjs')).measureRebuild({ ...o, meta: workloads[o.name], tools: createTools({ production }) });
    },
    starts: async ({ production, ...o }) => {
      const { createTools, workloads } = await import('./lib.mjs');
      return (await import('./rebuild.mjs')).measureStarts({ ...o, meta: workloads[o.name], tools: createTools({ production }) });
    },
    dev: async (o) => (await import('./dev.mjs')).measureDev({ ...o, meta: (await import('./lib.mjs')).workloads[o.name] }),
    tsc: async (o) => (await import('./typecheck.mjs')).measureTsc({ ...o, meta: (await import('./lib.mjs')).workloads[o.name] }),
    check: async ({ production, ...o }) => {
      const { createTools, workloads } = await import('./lib.mjs');
      return (await import('./typecheck.mjs')).measureCheck({ ...o, meta: workloads[o.name], tools: createTools({ production }) });
    },
  };
  process.once('message', async ({ kind, options }) => {
    const answer = await jobs[kind](options).then((result) => ({ result: result ?? null }), (e) => ({ error: String(e?.message ?? e) }));
    process.send(answer, () => process.exit(0));
  });
}
