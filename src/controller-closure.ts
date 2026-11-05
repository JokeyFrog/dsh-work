import type { Message, Todo, State } from "./types.js";
import type { Workbench } from "./workbench.js";
import type { ControllerResult } from "./controller-schema.js";

export const CLOSURE_QUIET_MS = 7 * 86400000;
type Transition = NonNullable<ControllerResult["todoTransitions"]>[number];

export function assertTodoTransition(s: State, t: Todo, kind: Transition["kind"]) {
  if (s.runs.some(r => r.todoIds.includes(t.id) && (["running", "queued", "unknown"].includes(r.state) ||
      r.id === t.runId && r.state === "done" && t.progression?.phase === "verified" && r.delivery && !["submitted", "failed"].includes(r.delivery.state))) ||
      (kind === "close" ? !["pending", "failed"].includes(t.state) : t.state !== "closed"))
    throw new Error("事项状态已变化或仍有执行待核对，不能关闭或重开");
}

// Validate the entire result before mutating any todo. Semantic resolution is a
// model judgment; identity, provenance, quiet time and execution remain checked here.
export function validateTodoTransitions(w: Workbench, result: ControllerResult, evidence: Message[], loaded: Set<string>, now = Date.now()) {
  const decisions = result.todoTransitions ?? [];
  if (decisions.length && (result.deferred || Object.values(result.coverage ?? {}).some(c => c.status === "needs_clarification")))
    throw new Error("证据仍有缺口，不能关闭或重开事项");
  if (new Set(decisions.map(d => d.todoId)).size !== decisions.length ||
      decisions.some(d => result.items.some(item => item.todoId === d.todoId)))
    throw new Error("同一事项不能同时更新和变更关闭状态");
  return decisions.map(d => {
    const t = w.s.todos.find(t => t.id === d.todoId);
    if (!t || !loaded.has(t.id) || t.controllerId !== w.controller.project?.id || w.isTodoBlocked(t) || t.autoAdvance === false)
      throw new Error("关闭或重开前必须读取当前可跟进事项");
    assertTodoTransition(w.s, t, d.kind);
    const sources = d.messageIds.map(id => evidence.find(m => m.id === id));
    if (sources.some(m => !m) || new Set(d.messageIds).size !== d.messageIds.length)
      throw new Error("关闭或重开缺少已读取的消息证据");
    const messages = sources as Message[];
    if (d.kind === "close") {
      const resolution = messages.find(m => m.id === d.resolutionMessageId);
      if (!resolution || resolution.chatId !== t.chatId || resolution.senderId !== w.s.account?.username || !resolution.own || !resolution.text.trim())
        throw new Error("自动关闭必须引用本人在来源会话中的明确解决回复");
      const latest = Math.max(resolution.time, ...messages.map(m => m.time), ...w.s.messages.filter(m => t.messageIds.includes(m.id)).map(m => m.time));
      if (now - latest < CLOSURE_QUIET_MS) throw new Error("解决回复及相关证据尚未满 7 天，继续观察");
      if (!w.s.lastSync || now - w.s.lastSync > 5 * 60000 || w.s.syncStatus === "error")
        throw new Error("消息同步尚未更新，暂不自动关闭");
      const tail = w.s.messages.filter(m => m.chatId === t.chatId && m.time >= resolution.time);
      if (tail.some(m => !evidence.some(e => e.id === m.id)) ||
          [...tail, ...messages].some(m => m.attachment?.kind === "image" && m.attachment.reading?.state !== "read"))
        throw new Error("关闭前需完整核对解决回复后的会话及图片");
    } else if (!messages.some(m => !t.messageIds.includes(m.id) && m.time > (t.closure?.at ?? now) && m.time <= now &&
      ((m.chatId === t.chatId && [t.senderId, w.s.account?.username].includes(m.senderId)) ||
        (m.chatId === `bot:${t.controllerId}` && m.senderId === w.s.account?.username)))) {
      throw new Error("重开必须引用关闭后本人或原发起人的新反馈");
    }
    return { todo: t, decision: d };
  });
}

export function applyTodoTransition(t: Todo, d: Omit<Transition, "todoId">, actor: "controller" | "user", now = Date.now()) {
  (t.transitions ??= []).push({ kind: d.kind, at: now, reason: d.reason, messageIds: [...d.messageIds], actor });
  t.messageIds = [...new Set([...t.messageIds, ...d.messageIds])];
  if (d.kind === "close") {
    t.state = "closed";
    t.closure = { at: now, reason: d.reason, messageIds: [...d.messageIds], actor, resolutionMessageId: d.resolutionMessageId };
  } else {
    t.state = "pending";
    delete t.closure;
    // A new investigation must not reuse a ready/verified result from before closure.
    delete t.progression;
    delete t.review;
    delete t.runId;
    t.routingCheckedAt = undefined;
  }
}
