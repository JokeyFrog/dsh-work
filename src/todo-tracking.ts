import type { Reply, Run, State, Todo } from "./types.js";

import { activeMergeSession, currentApproval, currentVerification } from "./merge-state.js";

// Work categories include the merge workflow without changing its persisted tracking phase.
export function isRunningTodo(todo: Todo) {
  if (todo.state === "running") return true;
  if (todo.state !== "tracking") return false;
  if (activeMergeSession(todo)) return true;
  const verification = currentVerification(todo);
  if (verification?.state === "running") return true;
  if (todo.autoAdvance === false) return false;
  const mr = todo.requestTracking;
  if (mr?.state === "merged" && mr.mergeCommit)
    return !verification || verification.state === "queued";
  const approval = currentApproval(todo);
  return mr?.state === "open" && !!approval &&
    ["queued", "sending", "sent"].includes(approval.state) &&
    !["done", "failed"].includes(approval.sessionState ?? "unknown");
}

export const isPendingTodo = (todo: Todo) => ["pending", "failed", "tracking"].includes(todo.state) && !isRunningTodo(todo);

export function canClarifyTodo(todo: Todo, runs: Run[]) {
  return ["pending", "failed"].includes(todo.state) && !runs.some(r => r.todoIds.includes(todo.id) &&
    (["queued", "running", "unknown"].includes(r.state) || r.id === todo.runId && r.delivery && r.delivery.state !== "prepared"));
}

// Retain the exact completed execution and its unpublished working copy for MR discovery.
export function incompleteDelivery(todo: Todo, runs: Run[]) {
  if (todo.state !== "failed" || todo.progression?.errorKind !== "report" || todo.pullRequest ||
      !["change","test"].includes(todo.action)) return;
  return runs.find(r => r.id === todo.runId && r.projectId === todo.projectId && r.todoIds.includes(todo.id) &&
    r.state === "done" && r.progression?.phase === "execute" && r.delivery?.state === "prepared");
}

// Resume with a new read-only investigation, including a rejected execution without a delivery.
export function canResumeInvestigation(todo: Todo, runs: Run[]) {
  const previous = runs.find(r => r.id === todo.runId);
  return todo.state === "failed" && todo.progression?.phase === "review" &&
    previous?.projectId === todo.projectId && previous?.todoIds.includes(todo.id) &&
    (previous.progression?.phase === "investigate" || previous.progression?.phase === "execute" && previous.state === "failed") && !previous.delivery &&
    ["done", "failed"].includes(previous.state) &&
    !runs.some(r => r.todoIds.includes(todo.id) && ["queued", "running", "unknown"].includes(r.state));
}

// Only a verified read-only assessment with an owner's answer can propose another stage.
export function awaitsAssessmentDecision(t: Todo, runs: Run[]) {
  if (!t.runId || t.assessmentReviewedRunId === t.runId || !["pending","done"].includes(t.state) || t.pullRequest ||
      t.action !== "investigate" || t.progression?.phase !== "verified" || !t.answers?.some(a => a.questions.length)) return false;
  return runs.some(r => r.id === t.runId && r.todoIds.includes(t.id) && r.projectId === t.projectId &&
    r.state === "done" && r.progression?.phase === "investigate" && !r.delivery);
}

// A completed investigation can keep observing the fix on the same project without repeating the worker.
export function settledInvestigation(t: Todo) {
  return t.state === "done" && !!t.projectId && !!t.controllerId && t.controllerId !== t.projectId &&
    t.action === "investigate" && t.progression?.phase === "verified" && !t.pullRequest;
}

export function noticeStatus(todo: Todo, replies: Reply[]) {
  const notice = todo.deploymentNotice;
  if (!notice) return;
  if (notice.withdrawn) return "withdrawn";
  if (notice.manualReceipt) return "manual";
  return replies.find(r => r.id === notice.replyId)?.state ?? "waiting";
}

export function noticePending(state: State, todo: Todo) {
  const status = noticeStatus(todo,state.replies);
  return status === "waiting" || status === "draft" || status === "sending" || status === "unknown";
}
