import { parentPort, workerData } from 'node:worker_threads';
import { analyzeArtifact } from './analysis.js';

if (parentPort) {
  const port = parentPort;
  const params = workerData as Parameters<typeof analyzeArtifact>;
  void analyzeArtifact(...params).then(
    (snapshot) => port.postMessage({ snapshot }),
    // Archive parser errors can contain hostile paths or excerpts. Emit bounded categories only.
    (err: unknown) =>
      port.postMessage({
        error:
          err instanceof Error &&
          /^(?:archive |tar |unsafe archive|invalid (?:tar|archive)|duplicate archive|too many archive|encrypted archive|incomplete )/.test(
            err.message,
          )
            ? err.message
            : 'artifact could not be parsed safely',
      }),
  );
}
