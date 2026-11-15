import { createHash } from "node:crypto";
import { channelChunks } from "./controller-output.js";
import { awaitsMergeReview, matchesMergeTarget } from "./merge-state.js";
import type { Workbench } from "./workbench.js";
import type { ChannelNotice } from "./types.js";

type Sender = { send(text: string, key: string): Promise<unknown> };
const group = (notice: ChannelNotice) => notice.id.replace(/:\d+$/, "");
const retention = 7 * 86400000;

/** Durable delivery receipts, independent of model runs and message synchronization. */
export class ControllerOutbox {
  private flushing?: Promise<void>;
  constructor(private w: Workbench, private sender: (projectId: string) => Sender | undefined) {}

  enqueue(id: string, text: string, native = false, mergeReview?: ChannelNotice["mergeReview"]) {
    const p = this.w.controller.project, b = p?.bot;
    if (!text.trim() || !p || b?.mode !== "local" || !b.generation) return;
    const notices = this.w.s.channelNotices ??= [];
    for (const { offset, text: part } of native ? [{ offset: 0, text }] : channelChunks(text)) {
      const key = `${b.generation}:${id}:${offset}`;
      if (notices.some(n => n.id === key)) continue;
      notices.push({ id: key, projectId: p.id, appId: b.appId, generation: b.generation,
        native, mergeReview, text: part, state: "pending", createdAt: Date.now() });
    }
  }

  connected(projectId: string, generation: string) {
    for (const n of this.w.s.channelNotices ?? [])
      if (n.projectId === projectId && n.generation === generation && n.state === "pending") n.nextAttemptAt = 0;
  }

  flush(): Promise<void> {
    if (this.flushing) return this.flushing;
    const task = this.deliver().finally(() => { if (this.flushing === task) this.flushing = undefined; });
    this.flushing = task;
    return task;
  }

  private async deliver() {
    const w = this.w, state = w.s, account = state.account, signal = w.controllerSignal;
    const current = () => w.s === state && state.account === account && !!account && !state.paused && !signal.aborted;
    if (!current()) return;
    const notices = state.channelNotices ?? [];
    const terminalGroups = new Set(notices.filter(n => n.state === "unknown" || n.state === "cancelled").map(group));
    const waitingGroups = new Set<string>();
    let attempts = 0, dirty = false;
    for (const notice of notices) {
      if (!current()) break;
      if (notice.state !== "pending") continue;
      const p = state.projects.find(p => p.id === notice.projectId), b = p?.bot;
      const valid = () => {
        if (!p || !state.projects.includes(p) || p.bot !== b || b?.mode !== "local" ||
            b.appId !== notice.appId || b.generation !== notice.generation || Date.now() - notice.createdAt > retention) return false;
        const target = notice.mergeReview, todo = target && state.todos.find(t => t.id === target.todoId);
        return !target || !!(p.controller?.enabled && p.controller.autoProgress !== "off" && todo &&
          !w.isTodoBlocked(todo) && awaitsMergeReview(todo) && matchesMergeTarget(todo, target));
      };
      if (!valid() || terminalGroups.has(group(notice))) {
        notice.state = "cancelled";
        dirty = true;
        terminalGroups.add(group(notice));
        continue;
      }
      if (waitingGroups.has(group(notice))) continue;
      waitingGroups.add(group(notice));
      if ((notice.nextAttemptAt ?? 0) > Date.now() || attempts >= 20) continue;
      const gateway = this.sender(notice.projectId), sessionId = p?.chatSessionId;
      if (notice.native ? !sessionId || !w.host.controllerRecord : !gateway) continue;

      // Both transports deduplicate this stable key. Persist the attempt first so
      // a crash/reload retains its pacing and never invents a new delivery ID.
      notice.attempts = (notice.attempts ?? 0) + 1;
      notice.nextAttemptAt = Date.now() + Math.min(15 * 60000, 1000 * 2 ** Math.min(notice.attempts - 1, 10));
      await w.store.save();
      if (!current()) break;
      if (!valid()) { notice.state = "cancelled"; dirty = true; terminalGroups.add(group(notice)); continue; }
      if (notice.native ? p!.chatSessionId !== sessionId : this.sender(notice.projectId) !== gateway) continue;
      attempts++;
      try {
        if (notice.native) await w.host.controllerRecord!(sessionId!, notice.text, notice.id);
        else await gateway!.send(notice.text, "notice:" + createHash("sha256").update(notice.id).digest("hex"));
        if (w.s !== state || state.account !== account || signal.aborted) return;
        notice.state = "queued";
        notice.queuedAt = Date.now();
        delete notice.error;
        delete notice.nextAttemptAt;
        waitingGroups.delete(group(notice));
      } catch (error) {
        if (w.s !== state || state.account !== account || signal.aborted) return;
        notice.error = error instanceof Error ? error.message : "通知投递失败";
        if ((error as { code?: string })?.code === "HIKBOT_OUTCOME_UNKNOWN") {
          notice.state = "unknown";
          terminalGroups.add(group(notice));
          delete notice.nextAttemptAt;
        }
      }
      await w.store.save();
    }
    if (w.s !== state || state.account !== account || signal.aborted) return;
    for (const p of state.projects) if (p.controller) {
      const error = notices.find(n => n.projectId === p.id && n.generation === p.bot?.generation && ["pending", "unknown"].includes(n.state) && n.error)?.error;
      if (p.controller.noticeError !== error) { p.controller.noticeError = error; dirty = true; }
    }
    for (const n of notices) if (n.text && n.state !== "pending" && Date.now() - n.createdAt >= retention) { n.text = ""; dirty = true; }
    if (dirty) await w.store.save();
  }
}
