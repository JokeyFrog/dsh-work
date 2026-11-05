import type { Run, Todo } from "./types.js";

// Only a settled, read-only investigation can be restarted from the review queue.
export function canResumeInvestigation(todo: Todo, runs: Run[]) {
  const previous = runs.find(r => r.id === todo.runId);
  return todo.state === "failed" && todo.progression?.phase === "review" &&
    previous?.projectId === todo.projectId && previous?.todoIds.includes(todo.id) &&
    previous.progression?.phase === "investigate" && !previous.delivery &&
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
