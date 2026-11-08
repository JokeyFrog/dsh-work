import test from "node:test";
import assert from "node:assert/strict";
import { emptyState } from "../src/store.js";
import { workProgress } from "../src/work-progress.js";
import type { Todo } from "../src/types.js";

test("pending overview counts the same pending, failed and tracking items as the pending list", () => {
  const state = emptyState();
  state.todos = (["pending", "failed", "tracking", "running", "done", "closed", "dismissed"] as const).map((status): Todo => ({
    id: status, title: status, detail: "fixture", action: "answer", chatId: "chat", senderId: "sender", senderName: "来源",
    messageIds: [], state: status, createdAt: 1, target: { kind: "local", workspaceId: "fixture", path: "/fixture", name: "fixture" },
  }));
  assert.equal(workProgress(state).pendingTodos, 3);
  state.todos.find(t => t.id === "failed")!.state = "closed";
  assert.equal(workProgress(state).pendingTodos, 2);
});
