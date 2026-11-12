// Tasks lease capacity through their commit, or until they settle by default.
// Completion, commit and external wakes all recheck the live queue; slow
// postprocessing can retain its receipt without holding model capacity.
export class WorkPool<T> {
  private notify?: () => void;
  wake() { this.notify?.(); }

  async run(limit: number, take: () => T | undefined, work: (task: T, release: () => void) => Promise<unknown>, current = () => true) {
    const active = new Set<Promise<void>>(), leases = new Set<object>();
    let failure: unknown, admitted = 0;
    try {
      while (current()) {
        while (leases.size < limit && current()) {
          const task = take();
          if (task === undefined) break;
          const lease = {}; leases.add(lease);
          const release = () => { leases.delete(lease); this.wake(); };
          const running = Promise.resolve().then(() => work(task, release)).then(() => {}, error => { failure ??= error; })
            .finally(() => { release(); active.delete(running); this.wake(); });
          active.add(running);
          // Fairness is a yield, not a barrier waiting for every active request.
          if (++admitted % 8 === 0) await new Promise<void>(resolve => setImmediate(resolve));
        }
        if (!active.size) break;
        await new Promise<void>(resolve => { this.notify = resolve; });
        this.notify = undefined;
      }
    } finally {
      await Promise.all(active);
      this.notify = undefined;
    }
    if (failure !== undefined) throw failure;
  }
}
