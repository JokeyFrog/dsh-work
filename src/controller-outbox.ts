import { createHash } from "node:crypto";
import { AbortableCalls } from "./abortable-calls.js";
import { channelChunks } from "./controller-output.js";
import { awaitsMergeReview, matchesMergeTarget } from "./merge-state.js";
import type { Workbench } from "./workbench.js";
import type { ChannelNotice, State } from "./types.js";

type Sender = { send(text: string, key: string, signal?: AbortSignal): Promise<unknown> };
const group = (notice: ChannelNotice) => notice.id.replace(/:\d+$/, "");
const retention = 7 * 86400000;

/** Each notification group owns its ordering; slow sinks do not own the scanner. */
export class ControllerOutbox {
  private scanning?: Promise<Promise<void>[]>;
  private active = new Map<string, Promise<void>>();
  private calls = new AbortableCalls();
  constructor(private w: Workbench, private sender: (projectId: string) => Sender | undefined,
    private timeoutMs = 25000) {}

  enqueue(id: string, text: string, native = false, mergeReview?: ChannelNotice["mergeReview"]) {
    const p = this.w.controller.project, b = p?.bot;
    if (!text.trim() || !p || (native ? !p.chatSessionId : b?.mode !== "local" || !b.generation)) return;
    const notices = this.w.s.channelNotices ??= [];
    for (const { offset, text: part } of native ? [{ offset: 0, text }] : channelChunks(text)) {
      const key = `${native ? `native:${p.id}:${p.chatSessionId}` : b!.generation}:${id}:${offset}`;
      if (notices.some(n => n.id === key)) continue;
      notices.push({ id: key, projectId: p.id, native, mergeReview, text: part, state: "pending", createdAt: Date.now(),
        ...(native ? { sessionId: p.chatSessionId } : { appId: b!.appId, generation: b!.generation }) });
    }
  }

  connected(projectId: string, generation: string) {
    for (const n of this.w.s.channelNotices ?? [])
      if (!n.native && n.projectId === projectId && n.generation === generation && n.state === "pending") n.nextAttemptAt = 0;
  }

  flush(): Promise<void> {
    // Admission is shared; new work need not wait for an earlier slow group.
    const scan = this.scanning ??= Promise.resolve().then(() => this.prepare()).finally(() => {
      if (this.scanning === scan) this.scanning = undefined;
    });
    return scan.then(tasks => Promise.all(tasks)).then(() => undefined);
  }

  private valid(state: State, notice: ChannelNotice) {
    const p = state.projects.find(p => p.id === notice.projectId);
    if (!p || Date.now() - notice.createdAt > retention) return false;
    if (!notice.native && this.w.legacyMessages === false) return false;
    if (!notice.native && (p.bot?.mode !== "local" || p.bot.appId !== notice.appId || p.bot.generation !== notice.generation)) return false;
    const target = notice.mergeReview, todo = target && state.todos.find(t => t.id === target.todoId);
    return !target || !!(p.controller?.enabled && p.controller.autoProgress !== "off" && todo &&
      !this.w.isTodoBlocked(todo) && awaitsMergeReview(todo) && matchesMergeTarget(todo, target));
  }

  private async cleanup(state: State, owned: () => boolean) {
    if (!owned()) return;
    const notices = state.channelNotices ?? [];
    const terminal = new Set(notices.filter(n => n.state === "unknown" || n.state === "cancelled").map(group));
    let dirty = false;
    for (const n of notices) {
      if (n.state === "pending" && (!this.valid(state, n) || terminal.has(group(n)))) {
        n.state = "cancelled"; terminal.add(group(n)); dirty = true;
      }
      if (n.text && n.state !== "pending" && Date.now() - n.createdAt >= retention) { n.text = ""; dirty = true; }
    }
    for (const p of state.projects) if (p.controller) {
      const error = notices.find(n => n.projectId === p.id && (n.native || n.generation === p.bot?.generation) &&
        ["pending", "unknown"].includes(n.state) && n.error)?.error;
      if (p.controller.noticeError !== error) { p.controller.noticeError = error; dirty = true; }
    }
    if (dirty) await this.w.store.save();
  }

  private async prepare() {
    const w = this.w, state = w.s, account = state.account, signal = w.controllerSignal;
    const owned = () => w.s === state && state.account === account && !!account && !signal.aborted;
    const current = () => owned() && !state.paused;
    if (!current()) return [];
    await this.cleanup(state, owned);
    if (!current()) return [];
    const groups = new Map<string, ChannelNotice[]>();
    for (const notice of state.channelNotices ?? []) if (notice.state === "pending") {
      const key = group(notice), entries = groups.get(key) ?? [];
      entries.push(notice); groups.set(key, entries);
    }
    const tasks: Promise<void>[] = [], budget = { attempts: 0 };
    for (const [key, notices] of groups) {
      if (this.active.size >= 4) break;
      const first = notices[0]!;
      if (this.active.has(key) || (first.nextAttemptAt ?? 0) > Date.now()) continue;
      const p = state.projects.find(p => p.id === first.projectId);
      if (first.native ? !(first.sessionId ?? p?.chatSessionId) || !w.host.controllerRecord : !this.sender(first.projectId)) continue;
      const task = Promise.resolve().then(() => this.deliver(notices, state, owned, current, signal, budget)).finally(async () => {
        if (this.active.get(key) === task) this.active.delete(key);
        await this.cleanup(state, owned);
      });
      this.active.set(key, task);
      tasks.push(task);
    }
    return tasks;
  }

  private async deliver(notices: ChannelNotice[], state: State, owned: () => boolean, current: () => boolean, signal: AbortSignal, budget: { attempts: number }) {
    const w = this.w;
    for (const notice of notices) {
      if (!current() || notice.state !== "pending" || !this.valid(state, notice) ||
          (notice.nextAttemptAt ?? 0) > Date.now() || budget.attempts >= 20) break;
      const p = state.projects.find(p => p.id === notice.projectId)!;
      const gateway = this.sender(notice.projectId);
      // Pin old native notices on their first attempt. New ones already carry
      // their original session independently of any HikBot association.
      if (notice.native) notice.sessionId ??= p.chatSessionId;
      if (notice.native ? !notice.sessionId || !w.host.controllerRecord : !gateway) break;
      notice.attempts = (notice.attempts ?? 0) + 1;
      notice.nextAttemptAt = Date.now() + Math.min(15 * 60000, 1000 * 2 ** Math.min(notice.attempts - 1, 10));
      budget.attempts++;
      await w.store.save();
      if (!current() || !this.valid(state, notice)) break;
      if (!notice.native && this.sender(notice.projectId) !== gateway) break;
      const deadline = AbortSignal.timeout(this.timeoutMs);
      const bounded = AbortSignal.any([signal, deadline]);
      const destination = notice.native ? "native:" + notice.sessionId : `hikbot:${notice.projectId}:${notice.generation}`;
      try {
        await this.calls.run(destination, bounded, () => notice.native
          ? w.host.controllerRecord!(notice.sessionId!, notice.text, notice.id, bounded)
          : gateway!.send(notice.text, "notice:" + createHash("sha256").update(notice.id).digest("hex"), bounded));
        if (!owned()) return;
        notice.state = "queued"; notice.queuedAt = Date.now();
        delete notice.error; delete notice.nextAttemptAt;
      } catch (error) {
        if (!owned()) return;
        notice.error = deadline.aborted ? "通知投递超时，保留原投递编号等待重试" : error instanceof Error ? error.message : "通知投递失败";
        if ((error as { code?: string })?.code === "HIKBOT_OUTCOME_UNKNOWN") {
          notice.state = "unknown"; delete notice.nextAttemptAt;
        }
      }
      await w.store.save();
      if (notice.state !== "queued") break;
    }
  }
}
