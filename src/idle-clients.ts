/** Keep a small warm pool. Each owner rechecks native activity before eviction. */
export class IdleClients {
  private entries = new Map<string, { since: number; idle(): boolean; close(): void; retire(): boolean }>();
  private timer?: NodeJS.Timeout;

  retain(key: string, idle: () => boolean, close: () => void, retire = () => false) {
    this.entries.delete(key);
    this.entries.set(key, { since: Date.now(), idle, close, retire });
    this.sweep();
    if (this.entries.size && !this.timer) {
      this.timer = setInterval(() => this.sweep(), 30_000);
      this.timer.unref();
    }
  }
  forget(key: string) {
    this.entries.delete(key);
    if (!this.entries.size) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }
  private sweep() {
    const now = Date.now();
    const eligible = [...this.entries].filter(([, entry]) => {
      if (entry.idle()) return true;
      entry.since = now;
      return false;
    }).sort((a, b) => a[1].since - b[1].since);
    for (const [index, [key, entry]] of eligible.entries()) {
      if (!entry.retire() && index >= eligible.length - 2 && now - entry.since < 5 * 60_000) continue;
      this.forget(key);
      entry.close();
    }
  }
}
