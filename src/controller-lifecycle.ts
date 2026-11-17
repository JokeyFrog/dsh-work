import type { Todo, WorkProject, State } from "./types.js";
import { canResumeInvestigation, awaitsAssessmentDecision } from "./todo-tracking.js";
import { activityForTodo, EVIDENCE_READ_VERSION } from "./project-activity.js";
import { closurePriority } from "./controller-closure.js";
import { contextState, digest } from "./controller-context.js";
import { resumeRecoverableRetry, type EvidenceRetry } from './controller-retries.js';

export interface LifecycleEvent {
  id: string;
  todoId: string;
  kind: "todo_changed" | "run_result" | "review_due";
  version: string;
  createdAt: number;
  attempts: number;
  nextAttemptAt: number;
  error?: string;
  blocked?: boolean;
  retryVersion?: string;
  sameVersionAttempts?: number;
  failureKind?: EvidenceRetry['failureKind'];
  recoveryVersion?: string;
  investigationPriority?: boolean;
  closurePriority?: number;
  closureAttempts?: number;
  closureChecked?: { at: number; reason: string };
}
export interface LifecycleState {
  snapshots: Record<string, { version: string; runVersion: string; changedAt: number; nextCheckAt: number; closureReviewed?: boolean }>;
  pending: Record<string, LifecycleEvent>;
  completed: string[];
  priorityTurns?: number;
}
export function lifecycleState(p: WorkProject): LifecycleState {
  return contextState(p).lifecycle ??= { snapshots: {}, pending: {}, completed: [] };
}
// Reviews and routing timestamps are outputs, not new business evidence.
export function lifecycleVersion(s: State, t: Todo) {
  const { review, routingCheckedAt, catalogReview, catalogRetry, ...business } = t;
  const runs = s.runs.filter(r => r.todoIds.includes(t.id)).slice(0, 5);
  const supplements=s.messages.filter(m=>m.chatId===t.chatId && [t.senderId,s.account?.username].includes(m.senderId) && m.time>=t.createdAt).slice(-20);
  const activity = activityForTodo(s,t);
  const inputs: unknown[] = [business, runs, supplements];
  const clarificationRejections=s.replies.filter(r=>r.clarification?.todoId===t.id && r.state==="draft" &&
    r.clarification.review?.approved===false && !r.clarification.review.retryAfter)
    .map(r=>[r.id,r.clarification!.review!.key,r.clarification!.review!.reason]);
  if(clarificationRejections.length)inputs.push(clarificationRejections);
  if (t.deploymentNotice?.replyId) inputs.push(s.replies.find(r => r.id === t.deploymentNotice!.replyId)?.state);
  if (activity) inputs.push(activity.version ?? digest([activity.sources, activity.unavailable]));
  return { version: digest(inputs), runVersion: digest(runs.map(r => [r.id, r.state, r.result, r.error])) };
}
export function reviewDelay(t: Todo) {
  return t.state === "running" ? 30 * 60000 : t.progression?.phase === "waiting" || t.needsClarification ? 24 * 3600000 : 3600000;
}
export function reconcileLifecycle(s: State, p: WorkProject, blocked: (t: Todo) => boolean, now = Date.now()) {
  const state = lifecycleState(p);
  const relevant = s.todos.filter(t => t.controllerId === p.id && !["dismissed", "closed"].includes(t.state) && t.autoAdvance !== false && !blocked(t));
  const ids = new Set(relevant.map(t => t.id));
  for (const id of Object.keys(state.pending)) if (!ids.has(id)) delete state.pending[id];
  for (const id of Object.keys(state.snapshots)) if (!ids.has(id)) delete state.snapshots[id];
  for (const t of relevant) {
    if (t.state === "done" && awaitsAssessmentDecision(t,s.runs)) t.state = "pending";
    const current = lifecycleVersion(s, t), old = state.snapshots[t.id];
    const changed = old?.version !== current.version;
    if (changed) {
      state.snapshots[t.id] = { ...current, changedAt: now, nextCheckAt: now + reviewDelay(t) };
      // Import old completed items without generating a wave of historical completion notices.
      if (!old && t.state === "done" && !t.deploymentNotice) continue;
    }
    const snapshot = state.snapshots[t.id]!;
    const priority = closurePriority(s, t, now);
    const activity = activityForTodo(s,t);
    const readerChanged=!!t.review && t.review.evidenceReadVersion!==EVIDENCE_READ_VERSION &&
      ['pending','failed','tracking'].includes(t.state) && !!activity?.sources.remote?.length;
    const pending = state.pending[t.id];
    const investigationPriority = !!t.resolutionCheck || awaitsAssessmentDecision(t,s.runs) || !!t.answers?.length && t.progression?.evidencePending === true || canResumeInvestigation(t, s.runs) ||
      !!old && old.runVersion !== current.runVersion || pending?.kind === "run_result" && pending.version === current.version ||
      !!activity?.version && t.review?.projectActivityVersion !== activity.version;
    if (!changed && pending) {
      resumeRecoverableRetry(pending, now, true, !!t.resolutionCheck);
      pending.investigationPriority = investigationPriority || readerChanged;
      pending.closurePriority = pending.closureChecked ? 0 : priority;
      continue;
    }
    const queuedNotice = t.deploymentNotice?.replyId && s.replies.some(r => r.id === t.deploymentNotice!.replyId && r.state === "draft");
    if (!changed && (t.state === "done" && !queuedNotice || !readerChanged && now < snapshot.nextCheckAt && (!priority || snapshot.closureReviewed))) continue;
    const kind = changed ? old && old.runVersion !== current.runVersion ? "run_result" : "todo_changed" : "review_due";
    const identity=[t.id, current.version, kind, changed ? snapshot.changedAt : snapshot.nextCheckAt];
    const id = "lifecycle:" + digest(readerChanged?[...identity,EVIDENCE_READ_VERSION]:identity);
    state.pending[t.id] = { id, todoId: t.id, kind, version: current.version, createdAt: now, attempts: 0, nextAttemptAt: now, investigationPriority:investigationPriority || readerChanged, closurePriority: priority };
  }
  return state;
}
export function nextLifecycleEvent(p: WorkProject, now = Date.now(), eligible?: (event: LifecycleEvent) => boolean, priorityTurns = lifecycleState(p).priorityTurns ?? 0) {
  const state = lifecycleState(p);
  const due = Object.values(state.pending).filter(e => !e.blocked && e.nextAttemptAt <= now && (!eligible || eligible(e)))
    .sort((a, b) => a.nextAttemptAt - b.nextAttemptAt || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  if (priorityTurns >= 3) {
    const ordinary = due.find(e => !e.closurePriority && !e.investigationPriority);
    if (ordinary) return ordinary;
  }
  const investigation = due.find(e => e.investigationPriority);
  if (investigation && priorityTurns % 3 === 0) return investigation;
  const candidates = due.filter(e => e.closurePriority);
  // Within the priority lane, give untried work a turn before another retry.
  return candidates.sort((a,b) => Number(!!a.closureAttempts) - Number(!!b.closureAttempts) ||
    (b.closurePriority ?? 0) - (a.closurePriority ?? 0))[0] ?? investigation ?? due[0];
}
export function finishLifecycle(s: State, p: WorkProject, t: Todo, event: LifecycleEvent, nextCheckAt: number) {
  const state = lifecycleState(p);
  if (state.pending[t.id]?.id !== event.id) throw new Error("事项事件已变化，请重新核对");
  delete state.pending[t.id];
  state.completed.push(event.id);
  state.snapshots[t.id] = { ...lifecycleVersion(s, t), changedAt: state.snapshots[t.id]?.changedAt ?? Date.now(), nextCheckAt, closureReviewed: !!(event.closurePriority || event.closureChecked) };
}
