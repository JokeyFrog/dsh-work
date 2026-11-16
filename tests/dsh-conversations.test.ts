import test from "node:test";
import assert from "node:assert/strict";
import { DshHost } from "../src/dsh.js";
import type { Target } from "../src/types.js";

const target: Extract<Target, { kind: "local" }> = { kind: "local", workspaceId: "project", path: "/example/project", name: "项目" };
function fixture() {
  const hooks = new Map<string, (...args: any[]) => void>(), events: any[] = [], prompts: any[] = [];
  const workspace = { id: "project", path: target.path, sessionIds: ["session-one", "archived", "wrong-cwd"] };
  const session = { id: "session-one", header: { cwd: target.path }, snapshotEvents: () => events, inheritedEventCount: 0 };
  const agent = { session, status: "idle", model: { select() { assert.fail("native model must remain selected"); } }, ctx: { tools: { restrict() { assert.fail("native tools must remain available"); } } } };
  let flushes = 0;
  const append = (type: string, data: any) => { const event = { type, data, seq: events.length }; events.push(event); hooks.get("session/event")!(session, event); };
  const user = (requestId: string, text: string) => append("user/message", { source: { kind: "user", rpcId: requestId }, content: [{ type: "text", text }] });
  const end = (answer = "沿用原上下文的答复", reason = "completed") => {
    append("assistant/message", { message: { content: [{ type: "text", text: answer }] } });
    append("turn/end", { turn: 1, reason: { kind: reason } }); agent.status = "idle";
  };
  const ctx = {
    on(name: string, hook: (...args: any[]) => void) { hooks.set(name, hook); },
    workspaceRegistry: { list: () => [workspace], archivedSessionIds: ["archived"] },
    sessions: { async flush() { flushes++; } },
    sessionController: {
      agents: { resolveAgent: async (_id: string) => ({ agent }) },
      list: async () => ({ items: [
        { sessionId: "session-one", cwd: target.path, running: false, projections: { values: { title: "现有项目对话" } } },
        { sessionId: "foreign", cwd: target.path, running: false },
        { sessionId: "archived", cwd: target.path, running: false },
        { sessionId: "wrong-cwd", cwd: "/example/foreign", running: false },
      ] }),
      async prompt(request: any) {
        prompts.push(request); agent.status = "running";
        append("turn/start", { turn: 1 }); user(request.requestId, request.content[0].text); end();
      },
    },
  };
  const host = new DshHost(ctx, "unused", "unused");
  return { host, ctx, events, workspace, agent, session, prompts, append, user, end, flushes: () => flushes };
}
test("native catalog excludes archived, foreign and wrong-directory conversations", async () => {
  const { host } = fixture();
  assert.deepEqual(await host.projectConversations(target, new AbortController().signal), [{ id: "session-one", title: "现有项目对话", running: false }]);
});
test("native continuation preserves tools and model and recovers only the original request's reply", async () => {
  const f = fixture(), signal = new AbortController().signal;
  assert.equal(await f.host.promptProjectConversation(target, "session-one", "接着刚才的问题", "stable-request", signal), "沿用原上下文的答复");
  assert.deepEqual(f.prompts[0], { sessionId: "session-one", requestId: "stable-request", mode: "followup", clientTimeZone: "Asia/Shanghai", content: [{ type: "text", text: "接着刚才的问题" }] });
  f.append("turn/start", { turn: 2 }); f.user("desktop-private", "桌面私有输入");
  f.append("assistant/message", { message: { content: [{ type: "text", text: "后续桌面对话答复" }] } });
  f.append("turn/end", { turn: 2, reason: { kind: "completed" } });
  assert.equal(await f.host.promptProjectConversation(target, "session-one", "接着刚才的问题", "stable-request", signal), "沿用原上下文的答复");
  assert.equal(f.prompts.length, 1); assert.equal(f.flushes(), 2);
});
test("busy sessions, missing ownership and directory changes reject before native admission", async () => {
  const f = fixture(), signal = new AbortController().signal;
  f.agent.status = "running";
  await assert.rejects(f.host.promptProjectConversation(target, "session-one", "继续", "one", signal), /正在运行/);
  f.agent.status = "idle";
  for (const id of ["foreign", "archived"])
    await assert.rejects(f.host.promptProjectConversation(target, id, "继续", "one", signal), /归档、移除/);
  f.session.header.cwd = "/example/other";
  await assert.rejects(f.host.promptProjectConversation(target, "session-one", "继续", "one", signal), /实际目录/);
  assert.equal(f.prompts.length, 0);
});
test("interrupted waiting resumes the admitted native turn without submitting another prompt", async () => {
  const f = fixture(), cancel = new AbortController();
  let submitted!: () => void;
  const admitted = new Promise<void>(resolve => { submitted = resolve; });
  f.ctx.sessionController.prompt = async request => {
    f.prompts.push(request); f.agent.status = "running";
    f.append("turn/start", { turn: 1 }); f.user(request.requestId, request.content[0].text); submitted();
  };
  const first = f.host.promptProjectConversation(target, "session-one", "继续", "interrupted-request", cancel.signal);
  await admitted; cancel.abort(); await assert.rejects(first, /原对话核对/);
  const restored = f.host.promptProjectConversation(target, "session-one", "继续", "interrupted-request", new AbortController().signal);
  await new Promise(resolve => setImmediate(resolve));
  f.end("恢复后的原请求答复");
  assert.equal(await restored, "恢复后的原请求答复"); assert.equal(f.prompts.length, 1);
});
test("native failures and moved conversations cannot return a completed reply", async () => {
  const f = fixture(), signal = new AbortController().signal;
  f.ctx.sessionController.prompt = async request => {
    f.prompts.push(request); f.append("turn/start", { turn: 1 }); f.user(request.requestId, request.content[0].text); f.end("未完成内容", "aborted");
  };
  await assert.rejects(f.host.promptProjectConversation(target, "session-one", "继续", "failed", signal), /确定完成/);
  await assert.rejects(f.host.promptProjectConversation(target, "session-one", "继续", "failed", signal), /上次通道输入/);
  assert.equal(f.prompts.length, 1);
  const next = fixture();
  next.ctx.sessionController.prompt = async request => {
    next.append("turn/start", { turn: 1 }); next.user(request.requestId, request.content[0].text);
    next.workspace.sessionIds = []; next.end();
  };
  await assert.rejects(next.host.promptProjectConversation(target, "session-one", "继续", "moved", signal), /归档、移除/);
});
test("stalled admission remains cancellable and streaming events do not rescan full conversation history", async () => {
  const f = fixture(), cancel = new AbortController();
  let entered!: () => void;
  const admission = new Promise<void>(resolve => { entered = resolve; });
  f.ctx.sessionController.prompt = async () => { entered(); await new Promise<void>(() => {}); };
  const pending = f.host.promptProjectConversation(target, "session-one", "继续", "stalled", cancel.signal);
  await admission;
  f.session.snapshotEvents = () => assert.fail("nonterminal streaming events must not rescan the native log");
  f.append("assistant/content-delta", { text: "正在流式输出" });
  cancel.abort(); await assert.rejects(pending, /原对话核对/);
});
