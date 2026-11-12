import { controllerAssistant } from "./controller-models.js";
import { availableProjects } from "./controller-progression.js";
import { projectActivityContext, projectEvidenceIndex } from "./project-context.js";
import { activityForTodo } from "./project-activity.js";
import type { Workbench } from "./workbench.js";
import type { Todo, WorkProject } from "./types.js";
import type { ControllerResult } from "./controller-schema.js";
import { lifecycleState, lifecycleVersion, type LifecycleEvent } from "./controller-lifecycle.js";
import { ControllerSessions } from "./controller-sessions.js";
import { digest } from "./controller-context.js";
import { readControllerImages } from "./controller-images.js";
import { assertClosureSources, CLOSURE_QUIET_MS } from "./controller-closure.js";

// Give the selected model one decision and the complete local conversation. If
// it cannot fit, keep the normal retrieval path, never silently trim the tail.
export async function readClosureReview(w: Workbench, p: WorkProject, todo: Todo, event: LifecycleEvent, signal: AbortSignal) {
  if (todo.resolutionCheck || !event.closurePriority || event.closureChecked || !w.host.reviewClosure) return;
  const assistant = controllerAssistant(p, "review");
  const chat = () => w.s.messages.filter(m => m.chatId === todo.chatId);
  const all = chat();
  const sourceIds = new Set(todo.messageIds);
  const coordination=!!(todo.coordinationMerges?.length || todo.coordinationUpdates?.length);
  const linked=w.s.messages.filter(m=>sourceIds.has(m.id));
  const sources = all.filter(m => sourceIds.has(m.id));
  if (!sources.length || (coordination?linked:sources).length !== sourceIds.size) return;
  const start = Math.min(...sources.map(m => m.time));
  const tail = all.filter(m => m.time >= start).sort((a,b) => a.seq - b.seq);
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(30 * 60 * 1000)]);
  const imageBudget = {remaining: 8, bytesLeft: 20 * 1024 * 1024};
  for (const [index, message] of tail.entries()) {
    if (!imageBudget.remaining || !imageBudget.bytesLeft) break;
    if (message.attachment?.kind !== "image" || message.attachment.reading?.state === "read") continue;
    // Supply nearby messages for image interpretation; the closure decision reads the full tail below.
    await readControllerImages(w, assistant, w.s.account!.username, [], tail.slice(Math.max(0,index-2), index+3), deadline, imageBudget);
  }
  const history = structuredClone(tail);
  const snapshot = digest(all), version = digest(todo), resumed = w.s.chatResumedAt?.[todo.chatId];
  const owner = w.s.account?.username;
  const linkedVersion=digest(linked);
  const assertCurrent = () => {
    signal.throwIfAborted();
    if (w.s.account?.username !== owner || w.s.paused || w.controller.project !== p || !p.controller?.enabled ||
        lifecycleState(p).pending[todo.id]?.id !== event.id || lifecycleVersion(w.s, todo).version !== event.version ||
        snapshot !== digest(chat()) || coordination && linkedVersion!==digest(w.s.messages.filter(m=>sourceIds.has(m.id))) || version !== digest(todo) || w.s.chatResumedAt?.[todo.chatId] !== resumed || w.isTodoBlocked(todo))
      throw new Error("关闭复核期间事项或会话已变化，重新核对");
  };
  const recordContinuation = async (reason: string) => w.serial(async () => {
    assertCurrent();
    event.closureChecked = {at: Date.now(), reason};
    event.closurePriority = 0;
    await w.store.save();
  });
  const support=coordination ? linked.filter(m=>m.chatId!==todo.chatId) : [];
  const unread = [...history,...support].filter(m => m.attachment?.kind === "image" && m.attachment.reading?.state !== "read");
  if (unread.length) {
    await recordContinuation(`后续会话仍有 ${unread.length} 张图片未读完整，保留事项继续取证。`);
    return;
  }
  const activity = activityForTodo(w.s, todo);
  // Closure can still be decided from the conversation when the host cannot list its projects.
  const opened = activity ? await availableProjects(w).catch(() => []) : [];
  const visible = activity && opened.some(project => project.id === todo.projectId) ? activity : undefined;
  const input = {
    projectActivity: visible ? projectActivityContext(visible,[todo.id]) : undefined,
    projectEvidenceCandidates: visible ? projectEvidenceIndex(visible) : undefined,
    ...(support.length ? {coordinationSources:structuredClone(support)} : {}),
    mode: "closure-review", todo: structuredClone(todo),
    workHistory: structuredClone(w.s.runs.filter(run => run.todoIds.includes(todo.id)).sort((a,b) => b.createdAt-a.createdAt).slice(0, 5)),
    originalSeqs: sources.map(m => m.seq), quietBefore: new Date(Date.now() - CLOSURE_QUIET_MS).toISOString(),
    messages: history.map(m => [m.seq, new Date(m.time).toISOString(),
      m.own && m.senderId === w.s.account?.username ? "本人" : m.senderId === todo.senderId ? "发起人" : "其他",
      m.text, ...(m.quote ? [{quote:m.quote}] : []), ...(m.attachment ? [{kind:m.attachment.kind, name:m.attachment.name, reading:m.attachment.reading?.detail}] : [])]),
  };
  const sessions = new ControllerSessions(w, p);
  if (sessions.count(input) > Math.min(24000, await sessions.budget(assistant) - 2048)) {
    await recordContinuation("完整后文超过本轮模型容量，保留事项继续分段取证。");
    return;
  }
  event.closureAttempts = (event.closureAttempts ?? 0) + 1;
  let feedback = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const prompt = feedback ? {...input, validationFeedback: feedback} : input;
    const reportOutput = w.controller.reportOutputFor(event.todoId);
    reportOutput("");
    const decision = await w.host.reviewClosure(assistant, JSON.stringify(prompt), deadline, reportOutput);
    assertCurrent();
    if (decision.decision === "continue") {
      await recordContinuation(decision.reason);
      return;
    }
    const resolution = history.find(m => m.seq === decision.resolutionSeq);
    const confirmation = history.find(m => m.seq === decision.confirmationSeq);
    try {
      assertClosureSources(w.s, todo, resolution, confirmation, decision.confirmationSeq !== undefined);
    } catch (error) {
      const issue = error instanceof Error ? error.message : "来源无效";
      feedback = `上次引用的序号 ${decision.resolutionSeq ?? "缺失"} 未通过校验：${issue}。重新核对原始发言；没有本人解决或交付依据时返回 continue。`;
      continue;
    }
    const result: ControllerResult = {
      answer: decision.reason, items: [], memories: [],
      lifecycleReview: {todoId:todo.id, summary:decision.reason, nextStep:"已关闭，出现新的同一问题反馈时重开。", needsAttention:false},
      todoTransitions: [{todoId:todo.id, kind:"close", reason:decision.reason, resolutionMessageId:resolution.id,
        confirmationMessageId:confirmation?.id, messageIds:confirmation ? [resolution.id, confirmation.id] : [resolution.id]}],
    };
    return {result, input: prompt, history, summary:decision.reason, versions:new Map([[todo.id, version]]), assertCurrent};
  }
  await recordContinuation("两次关闭建议均未通过来源校验，保留待办。" + feedback);
}
