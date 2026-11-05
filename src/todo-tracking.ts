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
