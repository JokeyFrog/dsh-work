// Tasks lease capacity through their commit, or until they settle by default.
// Completion, commit and external wakes all recheck the live queue; slow
// postprocessing can retain its receipt without holding model capacity.
export class WorkPool<T> {
  private notify?: () => void;
  private retryTimer?: ReturnType<typeof setTimeout>;
  wake() { this.notify?.(); }

  async run(limit: number, take: () => T | undefined, work: (task: T, release: () => void) => Promise<unknown>, current = () => true,
    nextReadyAt?: () => number | undefined, onReady?: () => void) {
    clearTimeout(this.retryTimer); this.retryTimer = undefined;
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
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await new Promise<void>(resolve => {
            this.notify = resolve;
            const at = leases.size < limit ? nextReadyAt?.() : undefined;
            if (at !== undefined && Number.isFinite(at))
              timer = setTimeout(resolve, Math.max(1, Math.min(2147483647, at - Date.now())));
          });
        } finally { clearTimeout(timer); this.notify = undefined; }
      }
    } finally {
      await Promise.all(active);
      this.notify = undefined;
      const at = current() ? nextReadyAt?.() : undefined;
      if (onReady && at !== undefined && Number.isFinite(at)) {
        this.retryTimer = setTimeout(() => {
          this.retryTimer = undefined;
          if (current()) onReady();
        }, Math.max(1, Math.min(2147483647, at - Date.now())));
        this.retryTimer.unref?.();
      }
    }
    if (failure !== undefined) throw failure;
  }
}
