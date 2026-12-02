/** Tracks background work that must finish before shared resources are closed. */
export class WorkDrain {
  private readonly pending = new Set<Promise<unknown>>();
  private stopping = false;

  run(task: () => unknown, onError: (err: unknown) => void): void {
    if (this.stopping) return;
    const running = Promise.resolve().then(task).catch(onError);
    this.pending.add(running);
    const remove = () => {
      this.pending.delete(running);
    };
    void running.then(remove, remove);
  }

  stop(): Promise<unknown> {
    this.stopping = true;
    return Promise.allSettled(this.pending);
  }
}
