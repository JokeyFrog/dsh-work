import type { Workbench } from "./workbench.js";
import type { Todo, WorkProject } from "./types.js";
import type { ControllerResult } from "./controller-schema.js";
import { lifecycleState, lifecycleVersion, type LifecycleEvent } from "./controller-lifecycle.js";
import { ControllerSessions } from "./controller-sessions.js";
import { digest } from "./controller-context.js";
import { CLOSURE_QUIET_MS } from "./controller-closure.js";

// Give the selected model one decision and the complete local conversation. If
// it cannot fit, keep the normal retrieval path, never silently trim the tail.
export async function readClosureReview(w: Workbench, p: WorkProject, todo: Todo, event: LifecycleEvent, signal: AbortSignal) {
  if (!event.closurePriority || event.closureChecked || !w.host.reviewClosure) return;
  const chat = () => w.s.messages.filter(m => m.chatId === todo.chatId);
  const all = chat();
  const sourceIds = new Set(todo.messageIds);
  const sources = all.filter(m => sourceIds.has(m.id));
  if (!sources.length || sources.length !== sourceIds.size) return;
  const start = Math.min(...sources.map(m => m.time));
  const history = structuredClone(all.filter(m => m.time >= start).sort((a,b) => a.seq - b.seq));
  if (history.some(m => m.attachment?.kind === "image" && m.attachment.reading?.state !== "read")) return;
  const snapshot = digest(all), version = digest(todo), resumed = w.s.chatResumedAt?.[todo.chatId];
  const owner = w.s.account?.username;
  const assertCurrent = () => {
    signal.throwIfAborted();
    if (w.s.account?.username !== owner || w.s.paused || w.controller.project !== p || !p.controller?.enabled ||
        lifecycleState(p).pending[todo.id]?.id !== event.id || lifecycleVersion(w.s, todo).version !== event.version ||
        snapshot !== digest(chat()) || version !== digest(todo) || w.s.chatResumedAt?.[todo.chatId] !== resumed || w.isTodoBlocked(todo))
      throw new Error("关闭复核期间事项或会话已变化，重新核对");
  };
  const input = {
    mode: "closure-review", title: todo.title, detail: todo.detail, acceptance: todo.acceptance,
    originalSeqs: sources.map(m => m.seq), quietBefore: new Date(Date.now() - CLOSURE_QUIET_MS).toISOString(),
    messages: history.map(m => [m.seq, new Date(m.time).toISOString(),
      m.own && m.senderId === w.s.account?.username ? "本人" : m.senderId === todo.senderId ? "发起人" : "其他",
      m.text, ...(m.attachment ? [{kind:m.attachment.kind, name:m.attachment.name, reading:m.attachment.reading?.detail}] : [])]),
  };
  const sessions = new ControllerSessions(w, p);
  if (sessions.count(input) > Math.min(24000, await sessions.budget() - 2048)) return;
  const decision = await w.host.reviewClosure(p.assistant, JSON.stringify(input), AbortSignal.any([signal, AbortSignal.timeout(180000)]));
  assertCurrent();
  if (decision.decision === "continue") {
    await w.serial(async () => {
      assertCurrent();
      event.closureChecked = {at: Date.now(), reason: decision.reason};
      event.closurePriority = 0;
      await w.store.save();
    });
    return;
  }
  const resolution = history.find(m => m.seq === decision.resolutionSeq);
  const confirmation = history.find(m => m.seq === decision.confirmationSeq);
  if (!resolution || decision.confirmationSeq !== undefined && !confirmation)
    throw new Error("关闭复核引用了未读取的消息");
  const result: ControllerResult = {
    answer: decision.reason, items: [], memories: [],
    lifecycleReview: {todoId:todo.id, summary:decision.reason, nextStep:"已关闭，出现新的同一问题反馈时重开。", needsAttention:false},
    todoTransitions: [{todoId:todo.id, kind:"close", reason:decision.reason, resolutionMessageId:resolution.id,
      confirmationMessageId:confirmation?.id, messageIds:confirmation ? [resolution.id, confirmation.id] : [resolution.id]}],
  };
  return {result, input, history, summary:decision.reason, versions:new Map([[todo.id, version]]), assertCurrent};
}
