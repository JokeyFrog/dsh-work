import type { State } from "./types.js";

// Keep the sidebar projection small: counts only, no message/task bodies or credentials.
export function navigationProjects(state: State) {
  if (!state.account) return [];
  return state.projects.map(p => {
    const todos = { pending: 0, running: 0, done: 0, failed: 0, dismissed: 0, closed: 0 };
    for (const todo of state.todos) {
      if (todo.projectId === p.id) todos[todo.state === "tracking" ? "pending" : todo.state]++;
    }
    return {
      id: p.id, name: p.name, controller: Boolean(p.controller), chatSessionId: p.chatSessionId,
      assistant: { workspaceId: p.assistant.workspaceId, name: p.assistant.name },
      target: p.target.kind === "local"
        ? { kind: "local", workspaceId: p.target.workspaceId, name: p.target.name }
        : { kind: "cloud", name: p.target.name },
      todos,
    };
  });
}
