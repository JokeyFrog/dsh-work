import type { Reply, Run, State, Todo } from "./types.js";

export function canClarifyTodo(todo: Todo, runs: Run[]) {
  return ["pending", "failed"].includes(todo.state) && !runs.some(r => r.todoIds.includes(todo.id) &&
    (["queued", "running", "unknown"].includes(r.state) || r.id === todo.runId && r.delivery && r.delivery.state !== "prepared"));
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
