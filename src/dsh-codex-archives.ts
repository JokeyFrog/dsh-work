import { readdir } from "node:fs/promises";
import { join } from "node:path";

type Sync = (id: string, archived: boolean, current: () => boolean) => Promise<void>;

/** Serialize each mapped thread's archive transitions, including recovery after a restart. */
export class DshCodexArchives {
  private archived: Set<string>;
  private pending = new Map<string, Promise<void>>();
  private retries = new Map<string, ReturnType<typeof setTimeout>>();
  private scan: Promise<void>;
  private closed = false;

  constructor(private ctx: any, root: string, private sync: Sync) {
    const registered = ctx.workspaceRegistry?.archivedSessionIds;
    this.archived = new Set(registered ?? []);
    ctx.on("workspace/session-archived", ({ sessionId }: { sessionId: string }) => {
      this.archived.add(sessionId);
      return this.enqueue(sessionId);
    });
    this.scan = Array.isArray(registered) ? this.recover(root).catch(error => this.warn(error)) : Promise.resolve();
  }

  // The SDK's unarchiving hook precedes the write and can be vetoed by another plugin.
  committed(ids: string[]) {
    const previous = this.archived;
    this.archived = new Set(ids);
    for (const id of previous) if (!this.archived.has(id)) void this.enqueue(id);
  }

  private async recover(root: string) {
    let names: string[];
    try { names = await readdir(join(root, "codex-threads")); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
    for (const name of names) {
      if (this.closed) break;
      if (/^[\w-]{1,256}\.json$/.test(name)) await this.enqueue(name.slice(0, -5));
    }
  }

  private warn(error: unknown) { this.ctx.logger?.warn?.("DSH 同步 Codex 线程归档失败", String(error)); }
  private enqueue(id: string) {
    if (this.closed || !/^[\w-]{1,256}$/.test(id)) return Promise.resolve();
    clearTimeout(this.retries.get(id));
    this.retries.delete(id);
    const next = (this.pending.get(id) ?? Promise.resolve()).then(async () => {
      const archived = this.archived.has(id);
      if (!this.closed) await this.sync(id, archived, () => !this.closed && this.archived.has(id) === archived);
    }).catch(error => {
      this.warn(error);
      if (this.closed || this.retries.has(id)) return;
      const timer = setTimeout(() => { void this.enqueue(id); }, 60_000);
      timer.unref();
      this.retries.set(id, timer);
    }).finally(() => { if (this.pending.get(id) === next) this.pending.delete(id); });
    this.pending.set(id, next);
    return next;
  }

  wait(id: string) { return this.pending.get(id); }

  async restoreForTurn(id: string) {
    if (this.archived.has(id)) throw Error("DSH 对话已归档，请先恢复对话");
    await this.enqueue(id);
    if (this.archived.has(id)) throw Error("DSH 对话已归档，请先恢复对话");
  }
  async dispose() {
    this.closed = true;
    for (const timer of this.retries.values()) clearTimeout(timer);
    this.retries.clear();
    await Promise.all([this.scan, ...this.pending.values()]);
  }
}
