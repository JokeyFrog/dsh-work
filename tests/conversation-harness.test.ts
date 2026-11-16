import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DshCodexBridge } from "../src/dsh-codex-bridge.js";
import { projectRoute } from "../src/project-http.js";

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
    const value = new DshCodexBridge(ctx, root, (request: any) => request.native, { appendRecord() {} } as any);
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

test("live status reports the admitted DSH turn even if the project default changes", async t => {
  const f = await fixture(t), bridge = f.bridge();
  f.setProject("dsh"); f.agent.status = "running";
  const stream = f.handlers.get("llm/stream")!({ sessionId: "conversation", native: true }, () => (async function* () { yield "DSH"; })());
  assert.equal((await stream.next()).value, "DSH");
  f.setProject("codex");
  assert.equal((await bridge.conversation("conversation"))!.harness, "dsh");
  await stream.next();
  f.agent.status = "idle"; f.handlers.get("agent/status")!({ agent: f.agent, status: "idle" });
  assert.equal((await bridge.conversation("conversation"))!.harness, "codex");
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
