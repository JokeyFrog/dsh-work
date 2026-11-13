// Return cancellation promptly while retaining a bounded receipt for work that
// has not acknowledged it. Repeated timeouts cannot create unlimited requests.
export class AbortableCalls {
  private abandoned = new Map<string, number>();
  get cancelling() { return [...this.abandoned.values()].reduce((a, b) => a + b, 0); }

  run<T>(key: string, signal: AbortSignal, action: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    if ((this.abandoned.get(key) ?? 0) >= 2 || this.cancelling >= 8)
      return Promise.reject(new Error("前次请求取消仍在收尾，稍后自动重试"));
    return new Promise<T>((resolve, reject) => {
      let finished = false, detached = false;
      const abort = () => {
        if (finished || detached) return;
        detached = true;
        this.abandoned.set(key, (this.abandoned.get(key) ?? 0) + 1);
        reject(signal.reason);
      };
      signal.addEventListener("abort", abort, { once: true });
      const finish = () => {
        finished = true;
        signal.removeEventListener("abort", abort);
        if (detached) {
          const remaining = this.abandoned.get(key)! - 1;
          if (remaining) this.abandoned.set(key, remaining);
          else this.abandoned.delete(key);
        }
      };
      Promise.resolve().then(() => { signal.throwIfAborted(); return action(); })
        .then(value => { finish(); if (!detached) resolve(value); }, error => { finish(); if (!detached) reject(error); });
      if (signal.aborted) abort();
    });
  }
}
