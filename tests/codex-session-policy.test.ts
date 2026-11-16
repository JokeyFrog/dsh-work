import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codexSessionPolicy } from "../src/codex-policy.js";
import { DshCodexBridge } from "../src/dsh-codex-bridge.js";

test("session full access plus disabled approvals is Codex YOLO, independently of global defaults", () => {
  const session = {}, calls: any[] = [];
  let mode = "danger-full-access", override: string | undefined = "never";
  const agent = { session, ctx: {
    sandboxPolicy: { resolve(request: any) { calls.push(request); return { mode }; } },
    approval: { overrideOf(value: any) { assert.equal(value, session); return override; }, config: { policy: "ask" } },
  } };
  assert.deepEqual(codexSessionPolicy(agent), { sandbox: "danger-full-access", approvalPolicy: "never" });
  override = undefined;
  assert.equal(codexSessionPolicy(agent).approvalPolicy, "on-request", "sandbox and approvals are independent native knobs");
  mode = "read-only"; override = "never";
  assert.equal(codexSessionPolicy(agent).sandbox, "read-only");
  assert.ok(calls.every(request => request.session === session));
});

test("workspace roots come from the session resolver, with Windows process restrictions preserved", () => {
  const result = codexSessionPolicy({ session: {}, ctx: {
    sandboxPolicy: { resolve: () => ({ mode: "workspace-write", workspaceRoot: "/workspace", additionalWritableRoots: ["/extra"] }) },
    approval: { overrideOf: () => "ask", config: {} },
  } });
  assert.deepEqual(result, { sandbox: "workspace-write", approvalPolicy: "on-request", writableRoots: process.platform === "win32" ? ["/workspace"] : ["/workspace", "/extra"] });
});

test("missing or unknown native settings cannot silently inherit a full-access Codex config", () => {
  const safe = { sandbox: "read-only", approvalPolicy: "never" };
  assert.deepEqual(codexSessionPolicy({ session: {} }), safe);
  assert.deepEqual(codexSessionPolicy({ ctx: { sandboxPolicy: { resolve: () => ({ mode: "danger-full-access" }) } } }), safe);
  assert.deepEqual(codexSessionPolicy({ ctx: { approval: { overrideOf: () => "ask", config: {} } } }), safe);
  const services = { sandboxPolicy: { resolve: () => ({ mode: "read-only" }) }, approval: { overrideOf: () => "never", config: {} } };
  assert.throws(() => codexSessionPolicy({ ctx: { ...services, sandboxPolicy: { resolve: () => ({ mode: "unknown" }) } } }), /文件权限/);
  assert.throws(() => codexSessionPolicy({ ctx: { ...services, approval: { overrideOf: () => "unknown", config: {} } } }), /审批设置/);
});

test("native scoped service lookup is authoritative and missing services stay restricted", () => {
  let live = true;
  const ctx = new Proxy({get(name: string) {
    if (!live) return undefined;
    return name === "sandboxPolicy" ? {resolve:()=>({mode:"danger-full-access"})} : {overrideOf:()=>"never"};
  }}, {get(target,key,receiver) {
    if (key === "sandboxPolicy" || key === "approval") throw Error("cannot get property without inject");
    return Reflect.get(target,key,receiver);
  }});
  assert.deepEqual(codexSessionPolicy({ctx}),{sandbox:"danger-full-access",approvalPolicy:"never"});
  live=false;
  assert.deepEqual(codexSessionPolicy({ctx}),{sandbox:"read-only",approvalPolicy:"never"});
});

async function bridgeFixture(t: TestContext, hold = false) {
  const root = await mkdtemp(join(tmpdir(), "codex-session-policy-"));
  const handlers = new Map<string, any>(), starts: any[] = [], releases: string[] = [];
  const assistant = { name: "fixture", path: root, provider: "fixture", model: "fixture" };
  let mode = "danger-full-access", approvalMode = "never";
  const session = { id: "chat", header: { createdAt: 1, cwd: root }, snapshotEvents: () => [{ type: "step/start", seq: 0, data: { turn: 1, step: 1 } }] };
  const agent = { id: "chat", session, model: { current: () => assistant }, ctx: {
    sandboxPolicy: { resolve: ({ session: received }: any) => { assert.equal(received, session); return { mode, workspaceRoot: root }; } },
    approval: { overrideOf: () => approvalMode, config: { policy: "ask" } },
  } };
  const ctx: any = {
    on: (name: string, callback: any) => handlers.set(name, callback),
    agents: { get: () => agent }, workspaceRegistry: { list: () => [{ id: "project", sessionIds: ["chat"] }] },
    workingDirectory: { ensure: async () => root }, sessions: { flush: async () => {} },
    llm: { listConfigurableProviders: () => [{ provider: "fixture", settingsNs: "models", settingsPath: ["providers", "fixture"] }], resolveCallConfig: async (value: any) => value, resolveModelInfo: async () => ({ context: { contextWindow: 131072 } }) },
    settings: { describe: () => [{ ns: "models", value: { providers: { fixture: { api: "openai-responses", baseURL: "https://unused.invalid/v1" } } } }] },
  };
  let admitted!: () => void;
  const ready = new Promise<void>(resolve => { admitted = resolve; });
  const runner: any = { dispose() {}, release: (id: string) => releases.push(id), async start(input: any) {
    starts.push(input);
    await input.threadReady("native-thread", null);
    let settle!: () => void;
    const settled = new Promise<void>(resolve => { settle = resolve; });
    const stop = () => { void input.finished({ state: "failed", error: "interrupted" }).then(settle); };
    if (hold) input.signal.addEventListener("abort", stop, { once: true });
    else { await input.finished({ state: "done", result: "OK" }); settle(); }
    admitted();
    return Object.assign(stop, { threadId: "native-thread", settled, steer: async () => {} });
  } };
  const bridge = new DshCodexBridge(ctx, root, () => true, { appendRecord() {}, fileHandleText: () => "", offloadedImageText: () => "", requestImageHandleText: () => "" }, runner);
  bridge.bind(() => ({ harness: "codex", assistant }));
  t.after(async () => { bridge.dispose(); await rm(root, { recursive: true, force: true, maxRetries: 10 }); });
  return { bridge, starts, releases, ready, agent,
    chat: async () => { for await (const _ of handlers.get("llm/stream")({ sessionId: "chat", provider: "fixture", model: "fixture", messages: [] }, () => assert.fail("must use Codex"))) {} },
    change: async (nextMode: string, nextApproval = approvalMode) => { mode = nextMode; approvalMode = nextApproval; handlers.get("session/event")(session, { type: "sandbox/mode", data: { mode } }); await new Promise<void>(resolve => queueMicrotask(resolve)); },
    oldSessionEvent: async () => { handlers.get("session/event")({ ...session, header: { ...session.header, createdAt: 0 } }, { type: "sandbox/mode", data: { mode: "read-only" } }); await new Promise<void>(resolve => queueMicrotask(resolve)); },
  };
}

test("the public DSH bridge applies current session permissions on each conversation turn", async t => {
  const f = await bridgeFixture(t);
  await f.chat();
  assert.deepEqual(f.starts[0].policy, { sandbox: "danger-full-access", approvalPolicy: "never" });
  await f.change("workspace-write", "ask");
  await f.chat();
  assert.equal(f.starts[1].policy.sandbox, "workspace-write");
  assert.equal(f.starts[1].policy.approvalPolicy, "on-request");
  assert.deepEqual(f.starts[1].policy.writableRoots, [f.agent.session.header.cwd]);
  assert.ok(f.releases.includes("chat:1"), "permission changes must discard the cached executor, not reattach old privileged terminals");
});

test("explicit unattended-task restrictions outrank the conversation's full-access preset", async t => {
  const f = await bridgeFixture(t);
  await f.bridge.configure("chat", "codex", { sandbox: "read-only", approvalPolicy: "never" });
  await f.chat();
  assert.deepEqual(f.starts[0].policy, { sandbox: "read-only", approvalPolicy: "never" });
  await f.change("workspace-write", "ask");
  assert.deepEqual(f.releases, [], "native menu changes cannot widen or disrupt a fixed unattended-task boundary");
});

test("a running conversation is interrupted when its native permission selection changes", async t => {
  const f = await bridgeFixture(t, true);
  const chat = f.chat();
  const rejected = assert.rejects(chat, /权限已变更/);
  await f.ready;
  await f.change("read-only");
  await rejected;
  assert.equal(f.starts[0].signal.aborted, true);
  assert.ok(f.releases.includes("chat:1"));
});

test("permission events from a replaced session cannot interrupt its new generation", async t => {
  const f = await bridgeFixture(t);
  await f.chat();
  await f.oldSessionEvent();
  assert.deepEqual(f.releases, []);
});
