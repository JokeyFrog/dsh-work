import { mkdir, readFile, rename, writeFile, chmod } from "node:fs/promises";
import { join } from "node:path";
import type { State } from "./types.js";
export const emptyState = (): State => ({
  version: 1,
  inbox: [],
  inboxScans: {},
  projects: [],
  bots: [],
  bindings: [],
  chats: [],
  messages: [],
  cursors: {},
  triaged: [],
  todos: [],
  runs: [],
  replies: [],
  policies: [],
  events: [],
  paused: false,
  cloudUrl: "",
  syncStatus: "idle",
});
export class Store {
  state: State = emptyState();
  private tail = Promise.resolve();
  constructor(public root: string) {}
  async load() {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    await chmod(this.root, 0o700);
    try {
      const value = JSON.parse(
        await readFile(join(this.root, "state.json"), "utf8"),
      );
      if (value.version !== 1 || !Array.isArray(value.todos))
        throw new Error("工作台数据版本无效");
      this.state = value;
      this.state.inbox ??= [];
      this.state.inboxScans ??= {};
      this.state.projects ??= [];
      this.state.bots ??= [];
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    this.state.syncStatus = "idle";
    this.state.triageActive = false;
    for (const project of this.state.projects) {
      project.botMessages ??= [];
      if (project.bot?.mode === "local") project.bot.state = "offline";
      for (const message of project.botMessages)
        if (message.state === "received") message.state = "unknown";
    }
    // Delivery and dispatch can have succeeded before a crash. Never blindly retry a write.
    for (const reply of this.state.replies)
      if (reply.state === "sending") reply.state = "unknown";
    for (const run of this.state.runs)
      if (run.state === "queued" && !run.sessionId) {
        run.state = "unknown";
        run.error = "上次启动中断；请核对 DSH / 云端对话后处理";
      }
    await this.save();
  }
  save() {
    const snapshot = JSON.stringify(this.state);
    const next = this.tail
      .catch(() => {})
      .then(async () => {
        const file = join(this.root, "state.json");
        await writeFile(file + ".tmp", snapshot, { mode: 0o600 });
        await rename(file + ".tmp", file);
      });
    this.tail = next;
    return next;
  }
}
