import { Worker } from 'node:worker_threads';
import type { analyzeArtifact, Snapshot } from './analysis.js';

export function parseArtifact(
  params: Parameters<typeof analyzeArtifact>,
  signal?: AbortSignal,
): Promise<Snapshot> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.js', import.meta.url), {
      workerData: params,
      env: {},
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 160, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 },
    });
    const timer = setTimeout(() => finish(new Error('artifact parser deadline exceeded')), 18_000).unref();
    const abort = () => finish(new Error('artifact parser stopped'));
    function finish(error?: Error, snapshot?: Snapshot) {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      void worker.terminate();
      if (snapshot) resolve(snapshot);
      else reject(error ?? new Error('invalid artifact parser result'));
    }
    worker.once('error', () => finish(new Error('artifact parser failed')));
    worker.once('exit', () => finish(new Error('artifact parser exited without a result')));
    worker.once('message', (reply: { snapshot?: Snapshot; error?: string }) =>
      finish(reply.error ? new Error(reply.error) : undefined, reply.snapshot),
    );
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
  });
}
