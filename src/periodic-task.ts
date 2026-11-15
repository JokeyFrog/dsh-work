/** A wake-up is only a hint: each pass reads the current durable work queue. */
export class PeriodicTask {
  private timer?: ReturnType<typeof setTimeout>;
  private enabled = false;
  private running = false;
  private restartDelay?: number;

  constructor(private work: () => Promise<unknown>, private delay: () => number,
    private onError: (error: unknown) => void = () => {}) {}

  start(initialDelay = this.delay()) {
    if (this.enabled) return;
    this.enabled = true;
    if (this.running) this.restartDelay = initialDelay;
    else this.schedule(initialDelay);
  }

  stop() {
    this.enabled = false;
    this.restartDelay = undefined;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private schedule(delay: number) {
    if (!this.enabled) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.running = true;
      void Promise.resolve().then(this.work).catch(error => {
        if (this.enabled) this.onError(error);
      }).finally(() => {
        this.running = false;
        const next = this.restartDelay ?? this.delay();
        this.restartDelay = undefined;
        this.schedule(next);
      }).catch(() => {});
    }, Math.max(1, Math.min(2147483647, delay)));
    this.timer.unref?.();
  }
}
