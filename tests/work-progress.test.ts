import test from "node:test";
import assert from "node:assert/strict";
import { emptyState } from "../src/store.js";
import { workProgress } from "../src/work-progress.js";
import { pendingReplies } from "../src/reply-feedback.js";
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

test("confirmed merge queue and native session count as executing on the original tracking items", () => {
  const state = emptyState();
  const mr = { url: "https://fixture.test/mr/1", branch: "feature", targetBranch: "develop", commit: "a".repeat(40), state: "open" as const, deployments: [] };
  const todo: Todo = { id: "merge", title: "merge", detail: "fixture", action: "change", projectId: "worker", chatId: "chat", senderId: "sender", senderName: "来源",
    messageIds: [], state: "tracking", createdAt: 1, target: { kind: "local", workspaceId: "worker", path: "/fixture", name: "worker" }, pullRequest: mr, requestTracking: mr };
  const approval = { ...mr, projectId: "worker", id: "approval", owner: "fixture", approvedAt: 1, state: "queued" as const };
  state.todos = [todo, { ...todo, id: "other", mergeApprovals: [{ ...approval, id: "other", state: "sent", sessionId: "session", sessionState: "running" }] }];
  assert.equal(workProgress(state).runningTodos, 1);
  todo.mergeApprovals = [approval];
  assert.equal(workProgress(state).runningTodos, 2);
  assert.equal(workProgress(state).pendingTodos, 0);
  assert.deepEqual(state.todos.map(t => t.state), ["tracking", "tracking"]);
});

test("execution categories respect active sessions, pauses, current versions and verification outcomes", () => {
  const state = emptyState();
  const mr = { url: "https://fixture.test/mr/1", branch: "feature", targetBranch: "develop", commit: "a".repeat(40), state: "open" as const, deployments: [] };
  const todo: Todo = { id: "merge", title: "merge", detail: "fixture", action: "change", projectId: "worker", chatId: "chat", senderId: "sender", senderName: "来源",
    messageIds: [], state: "tracking", createdAt: 1, target: { kind: "local", workspaceId: "worker", path: "/fixture", name: "worker" }, pullRequest: mr, requestTracking: mr };
  state.todos = [todo];
  const approval = { ...mr, projectId: "worker", id: "approval", owner: "fixture", approvedAt: 1, state: "queued" as const };
  function check(running: number, pending = 1 - running) {
    assert.equal(workProgress(state).runningTodos, running);
    assert.equal(workProgress(state).pendingTodos, pending);
  }
  check(0); // Awaiting human confirmation.
  for (const phase of ["queued", "sending", "sent"] as const) {
    todo.mergeApprovals = [{ ...approval, state: phase }]; check(1);
  }
  todo.autoAdvance = false; check(0);
  const a = todo.mergeApprovals![0]!;
  a.sessionId = "session";
  for (const phase of ["queued", "running", "unknown"] as const) {
    a.sessionState = phase; check(1); // Pausing followup does not stop an existing session.
  }
  todo.autoAdvance = true;
  a.commit = "changed-head"; check(1); // A live session survives a changed MR head.
  a.sessionState = "done"; check(0);
  a.commit = mr.commit; a.state = "uncertain"; check(0);
  a.state = "rejected"; check(0);
  a.state = "queued"; a.commit = "stale"; a.sessionId = undefined; check(0);
  todo.requestTracking = { ...mr, state: "merged", mergeCommit: "b".repeat(40) }; check(1);
  const v = { projectId: "worker", url: mr.url, targetBranch: mr.targetBranch, commit: "b".repeat(40), startedAt: 1, attempts: 1, checks: [] };
  for (const phase of ["queued", "running", "failed", "passed"] as const) {
    todo.mergeVerification = { ...v, state: phase };
    check(phase === "queued" || phase === "running" ? 1 : 0);
  }
  todo.mergeVerification = { ...v, state: "queued", retryAt: Date.now() + 60_000 }; check(1);
  todo.autoAdvance = false; check(0);
  todo.mergeVerification.state = "running"; check(1);
  todo.mergeVerification.state = "failed"; todo.mergeVerification.commit = "stale";
  todo.autoAdvance = true; check(1); // Old verification does not block a new merge commit.
  for (const terminal of ["done", "closed", "dismissed"] as const) {
    todo.state = terminal; check(0, 0);
  }
});

test("feedback counters and chat filters include only actionable human-chat drafts", () => {
  const state=emptyState();
  state.chats=["direct","group","service"].map(kind=>({id:kind,name:kind,kind:kind as "direct"|"group"|"service",lastTime:1,latestSeq:1,preview:"",unread:0}));
  const draft={id:"reply",runId:"run",chatId:"direct",at:["peer"],text:"reply",state:"draft" as const};
  state.replies=[draft,{...draft,id:"second"},{...draft,id:"group",chatId:"group"},
    {...draft,id:"bot",chatId:"service"},{...draft,id:"missing",chatId:"missing"},
    {...draft,id:"clarify",clarification:{todoId:"todo",owner:"owner",contentKey:"key",questions:["question"]}},
    {...draft,id:"unknown",state:"unknown"},{...draft,id:"sent",state:"sent"}];
  state.blockedChatIds=["group"];
  assert.deepEqual(pendingReplies(state).map(r=>r.id),["reply","second"]);
  assert.equal(workProgress(state).draftReplies,2);
});
