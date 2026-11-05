import test from "node:test";
import assert from "node:assert/strict";
import { emptyState } from "../src/store.js";
import { navigationProjects } from "../src/navigation.js";
import type { Todo, WorkProject } from "../src/types.js";

test("sidebar counts match assigned project todos, exclude recommendations and hide logged-out data", () => {
  const state = emptyState();
  state.account = { username: "test", network: "blue" };
  const project: WorkProject = {
    id: "one", name: "One", target: { kind: "local", workspaceId: "ws", name: "Workspace", path: "/private/path" },
    assistant: { name: "Assistant", workspaceId: "assistant", path: "/internal", provider: "test", model: "test" },
    policies: [], createdAt: 1, botMessages: [], memory: "private memory",
  };
  state.projects = [project, { ...project, id: "two", name: "Two" }];
  const todo: Todo = { id: "pending", title: "private title", detail: "private detail", action: "summarize", messageIds: [], chatId: "chat", senderId: "sender", senderName: "Sender", target: project.target, state: "pending", createdAt: 1, projectId: "one" };
  state.todos = [todo, ...(["running", "done", "failed", "dismissed"] as const).map(status => ({ ...todo, id: status, state: status })),
    { ...todo, id: "other", projectId: "two" }, { ...todo, id: "recommendation", projectId: undefined, recommendedProjectId: "one" }];
  const localRun = { id:"run", projectId:"one", todoIds:[todo.id], requestId:"request", target:project.target, state:"done" as const, createdAt:1,
    sessionId:"worker", result:"private receipt", progression:{ phase:"investigate" as const, inputKey:"key", score:1, reason:"reason" } };
  state.runs = [localRun, {...localRun, sessionId:"manual", progression:undefined}];
  const result = navigationProjects(state);
  assert.deepEqual(result[0]!.reportSessionIds, ["worker"]);
  assert.deepEqual(result[1]!.reportSessionIds, []);
  assert.deepEqual(result[0]!.todos, { pending: 1, running: 1, done: 1, failed: 1, dismissed: 1, closed: 0 });
  assert.deepEqual(result[1]!.todos, { pending: 1, running: 0, done: 0, failed: 0, dismissed: 0, closed: 0 });
  assert.doesNotMatch(JSON.stringify(result), /private|internal|recommendation/);
  state.todos[0]!.state = "done";
  assert.equal(navigationProjects(state)[0]!.todos.pending, 0);
  assert.equal(navigationProjects(state)[0]!.todos.done, 2);
  state.account = undefined;
  assert.deepEqual(navigationProjects(state), []);
});
