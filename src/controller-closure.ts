import type { Message, Todo, State } from "./types.js";
import type { Workbench } from "./workbench.js";
import type { ControllerResult } from "./controller-schema.js";
import { noticePending } from "./todo-tracking.js";
import { fullRevision, type MergeDiff } from "./project-activity.js";
import { activeMergeSession, verifiedMerge } from "./merge-state.js";

export const CLOSURE_QUIET_MS = 7 * 86400000;
type Transition = NonNullable<ControllerResult["todoTransitions"]>[number];

function hasUnfinishedRun(s: State, t: Todo) {
  return s.runs.some(r => r.todoIds.includes(t.id) && (["running", "queued", "unknown"].includes(r.state) ||
      r.id === t.runId && r.state === "done" && t.progression?.phase === "verified" && r.delivery && !["submitted", "failed"].includes(r.delivery.state)));
}

export function assertTodoTransition(s: State, t: Todo, kind: Transition["kind"], projectMerge = false) {
  if (hasUnfinishedRun(s, t) ||
      (kind === "close" ? !(projectMerge ? ["pending","failed","tracking","done"] : ["pending", "failed"]).includes(t.state) : t.state !== "closed"))
    throw new Error("事项状态已变化或仍有执行待核对，不能关闭或重开");
}

// Wording only ranks the queue. A model still has to link the exchange to the
// actual task and check for contrary evidence before a transition is accepted.
export function closurePriority(s: State, t: Todo, now: number) {
  if (!["pending", "failed"].includes(t.state) || hasUnfinishedRun(s, t) || noticePending(s,t)) return 0;
  const ids = new Set(t.messageIds);
  const originals = s.messages.filter(m => ids.has(m.id));
  if (!ids.size || originals.length !== ids.size) return 0;
  if (originals.some(m=>m.chatId!==t.chatId) && !t.coordinationMerges?.length && !t.coordinationUpdates?.length) return 0;
  const latest = Math.max(...originals.map(m => m.time));
  if (now - latest < CLOSURE_QUIET_MS) return 0;
  const lastSeq = Math.max(...originals.filter(m=>m.chatId===t.chatId).map(m => m.seq));
  const near = s.messages.filter(m => m.chatId === t.chatId && m.time <= now - CLOSURE_QUIET_MS &&
    (ids.has(m.id) || m.seq > lastSeq && m.seq <= lastSeq + 15 && m.time <= latest + 86400000));
  const owner = near.filter(m => m.own && m.senderId === s.account?.username && m.text.trim());
  const acknowledgments = near.filter(m => !m.own && m.senderId === t.senderId && /可以了|解决了|收到了|拿到了|下载好了|能用了|恢复正常|已收到|确认好了/iu.test(m.text) &&
    owner.some(reply => reply.seq < m.seq));
  if(t.coordinationReceipt && near.some(m=>m.id===t.coordinationReceipt!.confirmationId))return 3;
  if (acknowledgments.some(m => ids.has(m.id))) return 3;
  if (acknowledgments.length || owner.some(m => /已经好了|已修复|修好了|修复了|已解决|已经解决|已经拿到|已完成|已经处理完|已经都干掉了|问题已恢复/u.test(m.text))) return 2;
  if (originals.some(m => !m.own && m.senderId === t.senderId && /^(?:ok|收到|明白了|了解了)[。！! ]*$/iu.test(m.text.trim()) &&
      owner.some(reply => reply.seq < m.seq))) return 1;
  return 0;
}

export function assertClosureSources(s: State, t: Todo, resolution: Message | undefined, confirmation: Message | undefined, confirmationRequired: boolean): asserts resolution is Message {
  if (!resolution || resolution.chatId !== t.chatId || resolution.senderId !== s.account?.username || !resolution.own || !resolution.text.trim())
    throw new Error("自动关闭必须引用本人在来源会话中的明确解决回复");
  if (confirmationRequired && (!confirmation || confirmation.chatId !== t.chatId || confirmation.senderId !== t.senderId || confirmation.own ||
      confirmation.seq <= resolution.seq || confirmation.time < resolution.time))
    throw new Error("关闭确认必须来自本人答复之后的原发起人");
}

// Validate the entire result before mutating any todo. Semantic resolution is a
// model judgment; identity, provenance, quiet time and execution remain checked here.
export function validateTodoTransitions(w: Workbench, result: ControllerResult, evidence: Message[], loaded: Set<string>, now = Date.now(), ownerInput?: Message, mergeDiffs: MergeDiff[] = []) {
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
    assertTodoTransition(w.s, t, d.kind, !!d.projectMerge);
    const sources = d.messageIds.map(id => evidence.find(m => m.id === id));
    if (sources.some(m => !m) || new Set(d.messageIds).size !== d.messageIds.length)
      throw new Error("关闭或重开缺少已读取的消息证据");
    const messages = sources as Message[];
    const ownerDirected = ownerInput && ownerInput.senderId === w.s.account?.username &&
      ownerInput.chatId === `bot:${t.controllerId}` && w.s.messages.includes(ownerInput) &&
      d.resolutionMessageId === ownerInput.id && messages.includes(ownerInput);
    if (d.projectMerge) {
      const diff=mergeDiffs.find(row=>row.id===d.projectMerge!.diffId && row.projectId===t.projectId);
      const merge=diff?.developMerge;
      if (d.kind!=="close" || !diff || !merge || merge.targetBranch!=="develop" || merge.commit!==diff.revision ||
          !fullRevision(merge.commit) || !fullRevision(merge.targetHead) || !merge.sourceBranch || merge.sourceBranch==="develop")
        throw Error("关闭必须引用本轮已核验的关联项目 develop 合入差异");
      if (noticePending(w.s,t) || t.questions?.length || t.resolutionCheck || t.feedbackOnly)
        throw Error("事项仍有待履行的通知、问题或复测，继续跟进");
      if (activeMergeSession(t) || t.mergeVerification && ["queued","running"].includes(t.mergeVerification.state) ||
          t.pullRequest && (t.pullRequest.url!==merge.url || !verifiedMerge(t)))
        throw Error("原代码交付仍需核对合入和验证结果");
      const criteria=t.acceptance ?? [];
      const permitted=new Set([diff.id,...evidence.map(m=>m.id),...w.s.runs.filter(r=>r.todoIds.includes(t.id) && r.state==="done").map(r=>r.id)]);
      if (!criteria.length || d.projectMerge.criteria.length!==criteria.length || new Set(d.projectMerge.criteria.map(c=>c.text)).size!==criteria.length ||
          d.projectMerge.criteria.some(c=>!criteria.includes(c.text) || !c.sourceIds.includes(diff.id) || c.sourceIds.some(id=>!permitted.has(id))))
        throw Error("关闭前需逐项核对原验收条件并引用已读合入差异");
      if (!messages.some(m=>t.messageIds.includes(m.id))) throw Error("合入关闭需引用原事项来源");
      if (!w.s.lastSync || now-w.s.lastSync>5*60000 || w.s.syncStatus==="error") throw Error("消息同步尚未更新，暂不自动关闭");
      const originals=w.s.messages.filter(m=>t.messageIds.includes(m.id) && m.chatId===t.chatId);
      const since=Math.min(...originals.map(m=>m.time));
      if (!originals.length || t.messageIds.some(id=>!evidence.some(m=>m.id===id)) ||
          w.s.messages.some(m=>m.chatId===t.chatId && m.time>=since && !evidence.some(e=>e.id===m.id)) ||
          evidence.some(m=>m.attachment?.kind==="image" && m.attachment.reading?.state!=="read"))
        throw Error("合入关闭前需完整读取原事项、后文和图片");
      if (result.coverage?.projects.status!=="checked" || result.coverage.execution.status!=="checked" || result.coverage.conflicts.status!=="checked")
        throw Error("合入关闭需核对项目、执行和后续冲突");
    } else if (d.kind === "close" && !ownerDirected) {
      if (noticePending(w.s,t)) throw Error("上线通知仍待履行或核对发送回执");
      const resolution = messages.find(m => m.id === d.resolutionMessageId);
      assertClosureSources(w.s, t, resolution, messages.find(m => m.id === d.confirmationMessageId), d.confirmationMessageId !== undefined);
      const latest = Math.max(resolution.time, ...messages.map(m => m.time), ...w.s.messages.filter(m => t.messageIds.includes(m.id)).map(m => m.time));
      if (now - latest < CLOSURE_QUIET_MS) throw new Error("解决回复及相关证据尚未满 7 天，继续观察");
      if (!w.s.lastSync || now - w.s.lastSync > 5 * 60000 || w.s.syncStatus === "error")
        throw new Error("消息同步尚未更新，暂不自动关闭");
      const tail = w.s.messages.filter(m => m.chatId === t.chatId && m.time >= resolution.time);
      if (tail.some(m => !evidence.some(e => e.id === m.id)) ||
          [...tail, ...messages].some(m => m.attachment?.kind === "image" && m.attachment.reading?.state !== "read"))
        throw new Error("关闭前需完整核对解决回复后的会话及图片");
    } else if (d.kind === "reopen" && !messages.some(m => !t.messageIds.includes(m.id) && m.time > (t.closure?.at ?? now) && m.time <= now &&
      ((m.chatId === t.chatId && [t.senderId, w.s.account?.username].includes(m.senderId)) ||
        (m.chatId === `bot:${t.controllerId}` && m.senderId === w.s.account?.username)))) {
      throw new Error("重开必须引用关闭后本人或原发起人的新反馈");
    }
    if (ownerDirected && noticePending(w.s,t)) throw Error("上线通知仍待履行或核对发送回执");
    return { todo: t, decision: d, actor: ownerDirected ? "user" as const : "controller" as const };
  });
}

export function applyTodoTransition(t: Todo, d: Omit<Transition, "todoId">, actor: "controller" | "user", now = Date.now()) {
  (t.transitions ??= []).push({ kind: d.kind, at: now, reason: d.reason, messageIds: [...d.messageIds], actor });
  t.messageIds = [...new Set([...t.messageIds, ...d.messageIds])];
  if (d.kind === "close") {
    t.state = "closed";
    t.closure = { at: now, reason: d.reason, messageIds: [...d.messageIds], actor, resolutionMessageId: d.resolutionMessageId, confirmationMessageId: d.confirmationMessageId,
      ...(d.projectMerge ? {projectMerge:structuredClone(d.projectMerge)} : {}) };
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
