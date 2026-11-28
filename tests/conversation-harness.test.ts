import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DshCodexBridge } from "../src/dsh-codex-bridge.js";
import { projectRoute } from "../src/project-http.js";

async function collect(stream: AsyncIterable<unknown>) {
  const chunks: unknown[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return chunks;
}

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "conversation-cli-"));
  const executable = join(root, "codex");
  await writeFile(executable, "#!/bin/sh\nexit 0\n", { mode: 0o700 });
  const previous = process.env.AMR_CODEX_BIN;
  process.env.AMR_CODEX_BIN = executable;
  t.after(async () => { if (previous === undefined) delete process.env.AMR_CODEX_BIN; else process.env.AMR_CODEX_BIN = previous; await rm(root, { recursive: true, force: true }); });
  let harness: "dsh" | "codex" = "codex", api = "openai-responses";
  const agent = { id: "conversation", status: "idle", model: { select() {} } };
  const handlers = new Map<string, (...args: any[]) => any>();
  const ctx = {
    on(name: string, fn: (...args: any[]) => any) { handlers.set(name, fn); },
    agents: { get: () => agent },
    workspaceRegistry: { list: () => [{ id: "project", sessionIds: ["conversation", "other", "task"] }] },
    llm: { listConfigurableProviders: () => [{ provider: "fixture", settingsNs: "models", settingsPath: ["fixture"] }] },
    settings: { describe: (): { ns: string; value: Record<string, { api: string; baseURL: string }> }[] => [{ ns: "models", value: { fixture: { api, baseURL: "https://fixture.invalid/v1" } } }] },
    credentials: { resolve() { assert.fail("CLI status must not resolve model credentials"); } },
  };
  const bridge = () => {
    const value = new DshCodexBridge(ctx, root, { appendRecord() {}, emitAgentEvent() {} } as any);
    value.bind(id => id === "project" ? { harness, assistant: { provider: "fixture", model: "fixture", name: "fixture", path: root } } : undefined);
    t.after(() => value.dispose());
    return value;
  };
  return { root, ctx, agent, bridge, handlers, setProject: (value: "dsh" | "codex") => { harness = value; }, setApi: (value: string) => { api = value; } };
}

test("conversation CLI inherits the project, persists only this conversation and survives restart", async t => {
  const f = await fixture(t), bridge = f.bridge();
  assert.deepEqual(await bridge.conversation("conversation"), { harness: "codex", source: "project", running: false, available: ["dsh", "codex"] });
  assert.equal(await bridge.conversation("controller"), undefined);
  assert.equal((await bridge.selectConversation("conversation", "dsh")).source, "conversation");
  assert.equal((await bridge.conversation("other"))!.harness, "codex");
  f.setProject("dsh");
  const restarted = f.bridge();
  assert.equal((await restarted.conversation("conversation"))!.harness, "dsh");
  await restarted.selectConversation("conversation", "codex");
  assert.equal((await restarted.conversation("other"))!.harness, "dsh");
  assert.deepEqual(JSON.parse(await readFile(join(f.root, "harness-sessions/conversation.json"), "utf8")), { harness: "codex", source: "conversation" });
});

test("running turns, dispatched policies, unsupported models and invalid sessions retain the existing CLI", async t => {
  const f = await fixture(t), bridge = f.bridge();
  f.agent.status = "running";
  await assert.rejects(bridge.selectConversation("conversation", "dsh"), /正在运行/);
  assert.equal((await bridge.conversation("conversation"))!.source, "project");
  f.agent.status = "idle";
  for (const harness of ["dsh", "codex"] as const) {
    await bridge.configure("task", harness, harness === "codex" ? { sandbox: "read-only", approvalPolicy: "never" } : undefined);
    const prior = await readFile(join(f.root, "harness-sessions/task.json"), "utf8");
    await assert.rejects(bridge.selectConversation("task", harness === "dsh" ? "codex" : "dsh"), /派发时的 CLI/);
    assert.equal((await bridge.conversation("task"))!.source, "task");
    assert.equal(await readFile(join(f.root, "harness-sessions/task.json"), "utf8"), prior);
  }
  f.setApi("anthropic-messages");
  assert.deepEqual((await bridge.conversation("conversation"))!.available, ["dsh"]);
  await assert.rejects(bridge.selectConversation("conversation", "codex"), /Responses/);
  await assert.rejects(bridge.selectConversation("controller", "dsh"), /本地业务项目/);
  await assert.rejects(bridge.selectConversation("../conversation", "dsh"), /无效/);
});

test("project changes preserve every step of an admitted DSH turn and later followups", async t => {
  const f = await fixture(t), bridge = f.bridge();
  const events = [{ type: "request/header" }];
  Object.assign(f.agent, { session: { header: { createdAt: 1 }, snapshotEvents: () => events } });
  f.setProject("dsh"); f.agent.status = "running";
  assert.equal(await bridge.enabled("conversation"), false);
  assert.equal(f.handlers.has("llm/stream"), false, "the adapter must not intercept DSH model execution");
  f.setProject("codex");
  assert.equal((await bridge.conversation("conversation"))!.harness, "dsh");
  assert.equal(await bridge.enabled("conversation"), false);
  f.agent.status = "idle"; f.handlers.get("agent/status")!({ agent: f.agent, status: "idle" });
  assert.equal((await bridge.conversation("conversation"))!.harness, "dsh");
  assert.equal(await f.bridge().enabled("conversation"), false);
});

test("concurrent choices serialize admission and a failed selection does not strand later input", async t => {
  const f = await fixture(t), bridge = f.bridge();
  const change = bridge.selectConversation("conversation", "dsh");
  await assert.rejects(bridge.selectConversation("conversation", "codex"), /正在保存/);
  const enabled = bridge.enabled("conversation");
  await change;
  assert.equal(await enabled, false);
  f.agent.status = "running";
  await assert.rejects(bridge.selectConversation("conversation", "codex"), /正在运行/);
  assert.equal(await bridge.enabled("conversation"), false);
});

test("conversation routes validate the exact request before invoking the host", async () => {
  const calls: unknown[] = [], selection = { harness: "codex", source: "conversation", running: false, available: ["dsh", "codex"] };
  const w = { host: { conversationHarness: async (id: string) => { calls.push(id); return selection; }, selectConversationHarness: async (...args: unknown[]) => { calls.push(args); return selection; } } } as any;
  assert.deepEqual(await projectRoute(w, "sessions/harness", false, { sessionId: "conversation" }), { selection });
  assert.deepEqual(await projectRoute(w, "sessions/harness/select", false, { sessionId: "conversation", harness: "dsh" }), { selection });
  for (const input of [{ sessionId: "../bad", harness: "dsh" }, { sessionId: "conversation", harness: "other" }, { sessionId: "conversation", harness: "dsh", policy: {} }]) {
    await assert.rejects(projectRoute(w, "sessions/harness/select", false, input));
  }
  assert.equal(calls.length, 2);
});

test("CLI compatibility follows the conversation model rather than the project default", async t => {
  const f = await fixture(t), bridge = f.bridge();
  f.setApi("anthropic-messages");
  const oldEntries = f.ctx.llm.listConfigurableProviders, oldForms = f.ctx.settings.describe;
  f.ctx.llm.listConfigurableProviders = () => [...oldEntries(), { provider: "selected-responses", settingsNs: "other", settingsPath: ["route"] }];
  f.ctx.settings.describe = () => [...oldForms(), { ns: "other", value: { route: { api: "openai-responses", baseURL: "https://selected.invalid/v1" } } }];
  (f.agent.model as any).current = () => ({ provider: "selected-responses", model: "selected-model" });
  assert.deepEqual((await bridge.conversation("conversation"))!.available, ["dsh", "codex"]);
  assert.equal((await bridge.selectConversation("conversation", "codex")).harness, "codex");
});

test("linking a Codex project preserves an existing native conversation and its non-Responses model", async t => {
  const f = await fixture(t);
  const model = { provider: "native-chat", model: "native-model", reasoningEffort: "high" };
  const events = [
    { type: "model/selection", data: model },
    { type: "request/header", data: model },
  ];
  Object.assign(f.agent, {
    model: { current: () => model, select: () => assert.fail("must preserve the conversation model") },
    session: { header: { cwd: f.root, createdAt: 1 }, snapshotEvents: () => events },
  });
  const bridge = f.bridge();
  f.handlers.get("agent/inbox/inserted")!({ agent: f.agent });
  assert.equal(f.handlers.has("llm/stream"), false);
  assert.equal(await bridge.enabled("conversation"), false);
  assert.equal((await bridge.conversation("conversation"))!.harness, "dsh");
  assert.deepEqual((f.agent.model as any).current(), model);
  assert.equal(await f.bridge().enabled("conversation"), false);
});

test("new conversations capture the project CLI before their first request and can explicitly switch", async t => {
  const f = await fixture(t);
  const events: any[] = [];
  Object.assign(f.agent, {
    session: { header: { cwd: f.root, createdAt: 1 }, snapshotEvents: () => events },
    model: { select: (choice: any) => events.push({ type: "model/selection", data: choice }) },
  });
  f.ctx.workspaceRegistry.list = () => [{ id: "project", path: f.root, sessionIds: [] }] as any;
  const bridge = f.bridge();
  await f.handlers.get("agent/created")!({ agent: f.agent });
  assert.equal(events.length, 0, "an external chat sharing the directory keeps its native model");
  f.ctx.workspaceRegistry.list = () => [{ id: "project", sessionIds: ["conversation"] }];
  f.handlers.get("domain/changed")!({ domain:"workspace",table:"workspaces",operation:"put",key:"project",value:{sessionIds:["conversation"]} });
  events.push({ type: "request/header" });
  f.setProject("dsh");
  assert.equal(await bridge.enabled("conversation"), true);
  assert.equal((await bridge.selectConversation("conversation", "dsh")).harness, "dsh");
  assert.equal(await bridge.enabled("conversation"), false);
});

test("restored conversations recover their last actual CLI independently of the project default", async t => {
  const f = await fixture(t);
  const events: any[] = [
    { type: "request/header" },
    { type: "plugin:amr-codex/start" },
  ];
  Object.assign(f.agent, { session: { header: { createdAt: 1 }, snapshotEvents: () => events } });
  f.setProject("dsh");
  const codex = f.bridge();
  assert.equal(await codex.enabled("conversation"), true);
  events.push({ type: "request/header" });
  // A later DSH request in durable history belongs to a restored session object.
  Object.assign(f.agent, { session: { header: { createdAt: 1 }, snapshotEvents: () => events } });
  f.setProject("codex");
  assert.equal(await f.bridge().enabled("conversation"), false);
  await codex.configure("task", "codex", { sandbox: "read-only", approvalPolicy: "never" });
  assert.equal(await f.bridge().enabled("task"), true);
});

test("an admitted Codex default stays selected after a failed turn and a project change", async t => {
  const f = await fixture(t), events: any[] = [];
  Object.assign(f.agent, {
    session: { header: { createdAt: 1 }, snapshotEvents: () => events },
    model: { select: (choice: any) => events.push({ type: "model/selection", data: choice }) },
  });
  const bridge = f.bridge();
  await f.handlers.get("agent/created")!({ agent: f.agent });
  events.push({ type: "request/header" });
  const stream = bridge.execute({ sessionId: "conversation", provider: "unsupported", model: "fixture" });
  await assert.rejects(collect(stream), /Responses/);
  f.setProject("dsh");
  assert.equal(await f.bridge().enabled("conversation"), true);
  assert.equal((await bridge.selectConversation("conversation", "dsh")).harness, "dsh");
});

test("a new session generation ignores the prior conversation's inherited CLI snapshot", async t => {
  const f = await fixture(t);
  Object.assign(f.agent, { session: { header: { createdAt: 1 }, snapshotEvents: () => [{ type: "request/header" }] } });
  const bridge = f.bridge();
  assert.equal(await bridge.enabled("conversation"), false);
  f.handlers.get("agent/status")!({ agent: f.agent, status: "idle" });
  Object.assign(f.agent, { session: { header: { createdAt: 2 }, snapshotEvents: () => [] } });
  assert.equal(await bridge.enabled("conversation"), true);
  assert.equal(await f.bridge().enabled("conversation"), true);
});

test("an explicit switch opens a persisted conversation before saving its selection and statistics event", async t => {
  const f = await fixture(t);
  const records: any[] = [];
  let loaded = false;
  const session = {id:"conversation",header:{createdAt:42},snapshotEvents:()=>[]};
  const agent = {...f.agent, session};
  const context = {...f.ctx, agents:{get:()=>loaded ? agent : undefined},
    sessionController:{agents:{resolveAgent:async()=>{loaded=true;return {agent};}}}};
  const bridge = new DshCodexBridge(context, f.root, {appendRecord:(_session, type, data)=>records.push([type,data]),emitAgentEvent(){}});
  bridge.bind(()=>({harness:"dsh",assistant:{provider:"fixture",model:"fixture",path:f.root,name:"fixture"}}));
  await bridge.selectConversation("conversation","dsh");
  assert.equal(loaded,true);
  assert.deepEqual(records, [["plugin:amr-codex/selection",{harness:"dsh"}]]);
  const saved = JSON.parse(await readFile(join(f.root,"harness-sessions/conversation.json"),"utf8"));
  assert.equal(saved.sessionCreatedAt,42);
  await bridge.dispose();
});

test("login binds the Codex driver on an existing blank project conversation", async t => {
  const f = await fixture(t);
  const selection: any[] = [];
  const agent = {...f.agent, session:{header:{createdAt:5},snapshotEvents:()=>selection}, phase:{kind:"idle",lastTurn:0},
    model:{select:(value:any)=>selection.push({type:"model/selection",data:value})}, send(){},cancel(){}, async whenIdle(){},async runMaintenance(){}};
  const nativeSend = agent.send;
  const bridge = new DshCodexBridge({...f.ctx,agents:{list:()=>[agent],get:()=>agent}},f.root,{appendRecord(){},emitAgentEvent(){}});
  await bridge.ready;
  assert.equal(agent.send, nativeSend);
  let loggedIn = false;
  bridge.bind(()=>loggedIn ? {harness:"codex",assistant:{provider:"fixture",model:"fixture",path:f.root,name:"fixture"}} : undefined);
  loggedIn = true;
  await bridge.refreshAgents();
  assert.notEqual(agent.send,nativeSend);
  assert.equal(await bridge.enabled(agent.id),true);
  await bridge.dispose();
  assert.equal(agent.send,nativeSend);
});

test("model-menu and selection routes pass only validated Codex choices to the host", async () => {
  const calls: unknown[] = [];
  const menu = { harness: "codex", providers: [{ provider: "fixture", includeByDefault: true, exceptions: [] }] };
  const selection = { harness: "codex", source: "conversation", running: false, available: ["dsh", "codex"] };
  const w = { host: {
    conversationModelMenu: async (...args: unknown[]) => { calls.push(args); return menu; },
    conversationHarness: async (...args: unknown[]) => { calls.push(args); return selection; },
    selectConversationHarness: async (...args: unknown[]) => { calls.push(args); return selection; },
  } } as any;
  assert.deepEqual(await projectRoute(w, "sessions/harness/models", false, { sessionId: "conversation" }), { menu });
  assert.deepEqual(await projectRoute(w, "sessions/harness", false, { sessionId: "conversation", forHarness: "selection" }), { selection });
  assert.deepEqual(await projectRoute(w, "sessions/harness/select", false, { sessionId: "conversation", harness: "codex", model: { provider: "fixture", model: "one" } }), { selection });
  assert.deepEqual(calls, [["conversation"], ["conversation", "selection"], ["conversation", "codex", { provider: "fixture", model: "one" }]]);
  await assert.rejects(projectRoute(w, "sessions/harness/models", false, { sessionId: "../escape" }));
  await assert.rejects(projectRoute(w, "sessions/harness", false, { sessionId: "conversation", forHarness: "claude" }));
  await assert.rejects(projectRoute(w, "sessions/harness/select", false, { sessionId: "conversation", harness: "claude" }));
  await assert.rejects(projectRoute(w, "sessions/harness/select", false, { sessionId: "conversation", harness: "codex", model: { provider: "fixture", model: "one", credential: "no" } }));
  assert.equal(calls.length, 3);
});
