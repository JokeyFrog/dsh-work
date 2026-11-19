import { verifiedMerge } from "./merge-state.js";
import { controllerConcurrency } from "./controller-concurrency.js";
import { replyContextVersion } from "./reply-feedback.js";
import { holdControllerReplies } from "./controller-reply-policy.js";
import { mkdir, readFile, rename, writeFile, chmod, rm } from "node:fs/promises";
import { recoverTodoAnswers } from "./todo-answers.js";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { defaultAssistantName } from "./project-names.js";
import type { State } from "./types.js";
export const emptyState = (): State => ({
  version: 2,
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
  events: [],
  paused: false,
  cloudUrl: "",
  syncStatus: "idle",
});
export class Store {
  onSaved?: () => void;
  state: State = emptyState();
  private tail = Promise.resolve();
  private disposed = false;
  constructor(public root: string) {}
  async load() {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    await chmod(this.root, 0o700);
    try {
      const value = JSON.parse(
        await readFile(join(this.root, "state.json"), "utf8"),
      );
      if (![1, 2].includes(value.version) || !Array.isArray(value.todos))
        throw new Error("工作台数据版本无效");
      if (value.version === 1) {
        await writeFile(
          join(this.root, "state-v1-backup.json"),
          JSON.stringify(value),
          { mode: 0o600, flag: "wx" },
        ).catch((e) => {
          if (e.code !== "EEXIST") throw e;
        });
      }
      this.state = migrateState(value);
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
      if (project.controller?.phase === "running") {
        project.controller.phase = "error";
        project.controller.error = "上次整理中断，请在主控对话核对后重试";
      }
      if (project.bot?.mode === "local") project.bot.state = "offline";
      for (const message of project.botMessages)
        if (message.state === "received") message.state = "unknown";
    }
    for (const message of this.state.outgoingMessages ?? [])
      if (message.state === "sending") message.state = "unknown";
    // Only the first chunk carries a legacy envelope. A queued first chunk
    // still identifies pending continuations of that same message.
    const retiredHeaders = ["我 · DSH\n", "主控记录\n", "**进展**\n\n"];
    const retiredMessages = new Set((this.state.channelNotices ?? [])
      .filter(n => n.id.includes(":conversation:") && n.id.endsWith(":0") && retiredHeaders.some(header => n.text.startsWith(header)))
      .map(n => n.id.replace(/:\d+$/, "")));
    for (const notice of this.state.channelNotices ?? []) {
      if (notice.state === "pending" && retiredMessages.has(notice.id.replace(/:\d+$/, ""))) {
        notice.state = "cancelled";
        notice.text = "";
      }
    }
    // Delivery and dispatch can have succeeded before a crash. Never blindly retry a write.
    for (const reply of this.state.replies)
      if (reply.state === "sending") reply.state = "unknown";
    for (const run of this.state.runs)
      if (run.state === "queued" && !run.sessionId) {
        run.state = "unknown";
        run.error = "上次启动中断；请核对 DSH / 云端对话后处理";
      }
    for (const todo of this.state.todos) {
      if (todo.state === "done" && todo.pullRequest && !verifiedMerge(todo)) todo.state = "tracking";
      for (const a of todo.mergeApprovals ?? []) if (a.state === "sending") {
        a.state = "uncertain"; a.detail = "工作台重启，正在只读核对先前的合入处理与 DSH 对话";
      }
      if (todo.mergeVerification?.state === "running") todo.mergeVerification.state = "queued";
    }
    recoverTodoAnswers(this.state);
    await this.save();
  }
  save() {
    if (this.disposed) return Promise.resolve();
    const snapshot = JSON.stringify(this.state);
    const next = this.tail
      .catch(() => {})
      .then(async () => {
        if (this.disposed) return;
        const file = join(this.root, "state.json");
        // Reloads can overlap Store instances; their queues do not share ownership.
        const temporary = file + "." + randomUUID() + ".tmp";
        try {
          await writeFile(temporary, snapshot, { mode: 0o600, flag: "wx" });
          if (this.disposed) return;
          await this.replace(temporary, file);
          this.onSaved?.();
        } finally {
          await rm(temporary, { force: true });
        }
      });
    this.tail = next;
    return next;
  }
  private async replace(temporary: string, file: string) {
    // Windows can briefly deny replacing a destination another rename/reader has open.
    // Retry only the atomic operation: never unlink the published state or rewrite its bytes.
    for (let attempt = 0; !this.disposed; attempt++) {
      try {
        await rename(temporary, file);
        return;
      } catch (error) {
        if (process.platform !== "win32" || attempt >= 8 ||
            !["EPERM", "EACCES", "EBUSY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
        await delay(Math.min(5 * 2 ** attempt, 100));
      }
    }
  }
  dispose() {
    // Late model/sync completions from an unloaded plugin must never overwrite
    // the replacement instance. Drain any rename already in flight before reload.
    this.disposed = true;
    return this.tail.catch(() => {});
  }
}

// Upgrade persisted data once; never retain a global execution or authorization fallback.
export function migrateState(value: any): State {
  if (![1, 2].includes(value.version) || !Array.isArray(value.todos))
    throw new Error("工作台数据版本无效");
  value.projects ??= [];
  if (value.version === 1) {
    for (const project of value.projects) {
      const chats = new Set(
        value.bindings
          .filter((b: any) => b.projectId === project.id)
          .map((b: any) => b.chatId),
      );
      project.policies ??= (value.policies ?? [])
        .map((p: any) => ({
          ...p,
          chatIds: p.chatIds.filter((id: string) => chats.has(id)),
        }))
        .filter((p: any) => p.chatIds.length);
    }
    delete value.assistant;
    delete value.policies;
    value.version = 2;
  }
  for (const project of value.projects) {
    project.policies ??= [];
    if (project.controller) {
      for (const settings of [project.controller, project.controller.pendingConfiguration]) {
        if (!settings) continue;
        settings.autoReplyEnabled = settings.autoReplyEnabled === true;
        for (const field of ["messageConcurrency", "reviewConcurrency", "replyConcurrency"])
          settings[field] = controllerConcurrency(settings[field] ?? project.controller[field]);
      }
    }
    if (project.controller || !project.assistant) continue;
    const assistant = project.assistant;
    if (assistant.followProjectName === undefined)
      assistant.followProjectName = assistant.name === project.name + "助理" || assistant.name === defaultAssistantName(project.name);
    if (assistant.followProjectName) assistant.name = defaultAssistantName(project.name);
  }
  // Hash the saved observation itself. Recomputing from live state could revive a stale draft.
  for (const reply of value.replies ?? []) {
    for (const key of ["contextVersion", "sourceVersion"] as const) {
      const raw = reply.unanswered?.[key];
      if (typeof raw === "string" && raw.startsWith("[")) reply.unanswered[key] = createHash("sha256").update(raw).digest("hex");
    }
  }
  // Only a matching old snapshot proves that dropping scheduler fields preserves
  // the previously verified facts. A changed source must go through review again.
  for(const reply of (value.replies??[]) as State["replies"]){
    const binding=reply.unanswered;
    if(reply.state!=="draft" || !binding?.contextVersion || !value.account)continue;
    const current=replyContextVersion(value,reply.chatId,binding.sourceIds);
    if(binding.contextVersion!==current && binding.contextVersion===replyContextVersion(value,reply.chatId,binding.sourceIds,true))
      binding.contextVersion=current;
  }
  holdControllerReplies(value);
  return value;
}
