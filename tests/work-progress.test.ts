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
