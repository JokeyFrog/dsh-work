import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexHarness, type CodexHarnessInput } from "../src/codex-harness.js";

// App-server wire contract pinned to the installed CLI, not a guessed SDK shape:
// https://github.com/openai/codex/blob/rust-v0.169.0/codex-rs/app-server-protocol/schema/typescript/v2/TurnStartParams.ts
// https://github.com/openai/codex/blob/rust-v0.169.0/codex-rs/app-server-protocol/schema/typescript/v2/SandboxPolicy.ts
// ThreadStartParams / ThreadResumeParams / ThreadForkParams use `sandbox` strings;
// TurnStartParams instead uses the tagged `sandboxPolicy` object on every turn.
// This fixture only echoes received stdio requests. It never connects to a model,
// invokes shell tools, or reads/writes the user's Codex home or Windows policies.
type Policy = {
  sandbox: "read-only" | "workspace-write" | "danger-full-access";
  approvalPolicy: "never" | "on-request";
  writableRoots?: string[];
};
type Request = { method: string; params: Record<string, any> };
type Receipt = { admission: Request; turn: Request };

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "codex-permissions-"));
  const executable = join(root, "codex.mjs");
  await writeFile(executable, `#!/usr/bin/env node
import { createInterface } from 'node:readline';
const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
let admission, count = 0;
createInterface({input: process.stdin}).on('line', line => {
  const request = JSON.parse(line);
  if (request.id === undefined || !request.method) return;
  if (['thread/start', 'thread/resume', 'thread/fork'].includes(request.method)) {
    admission = request;
    send({id: request.id, result: {thread: {id: 'permissions-thread'}}});
    return;
  }
  if (request.method === 'turn/start') {
    const turn = {id: 'permissions-turn-' + (++count)};
    send({id: request.id, result: {turn}});
    send({method: 'turn/started', params: {threadId: 'permissions-thread', turn}});
    send({method: 'item/completed', params: {threadId: 'permissions-thread', turnId: turn.id,
      item: {id: 'receipt-' + count, type: 'agentMessage', text: JSON.stringify({admission, turn: request})}}});
    send({method: 'turn/completed', params: {threadId: 'permissions-thread', turn: {...turn, status: 'completed'}}});
    return;
  }
  send({id: request.id, result: {}});
});
`, { mode: 0o700 });
  const previous = process.env.AMR_CODEX_BIN;
  process.env.AMR_CODEX_BIN = executable;
  const harness = new CodexHarness();
  t.after(async () => {
    harness.dispose();
    if (previous === undefined) delete process.env.AMR_CODEX_BIN;
    else process.env.AMR_CODEX_BIN = previous;
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
  });
  return {
    root,
    async run(policy?: Policy, thread?: CodexHarnessInput["thread"], sessionId = "permissions-session") {
      let receipt: Receipt | undefined;
      let state: string | undefined;
      const control = await harness.start({
        id: "permissions", sessionId, root, cwd: root,
        model: { model: "stdio-fixture", baseURL: "https://unused.invalid", headers: {} },
        prompt: "Echo only the app-server input; do not execute tools.", images: [],
        policy, thread,
        message(text) { receipt = JSON.parse(text); },
        finished: async outcome => { state = outcome.state; },
      });
      await control.settled;
      assert.equal(state, "done", "the transport fixture must complete before checking permission requests");
      assert.ok(receipt, "the fixture must echo the actual thread and turn requests");
      return receipt;
    },
  };
}

function assertThreadPolicy(receipt: Receipt, sandbox: Policy["sandbox"], method = "thread/start") {
  assert.equal(receipt.admission.method, method);
  assert.equal(receipt.admission.params.sandbox, sandbox);
  assert.equal(receipt.admission.params.approvalPolicy, "never");
}

function assertTurnPolicy(receipt: Receipt, type: "dangerFullAccess" | "readOnly" | "workspaceWrite", cwd: string) {
  const params = receipt.turn.params;
  assert.equal(receipt.turn.method, "turn/start");
  assert.equal(params.approvalPolicy, "never", "each turn must apply the current approval policy, not inherit the thread's previous choice");
  assert.equal(params.sandboxPolicy?.type, type, "each turn must apply the current tagged sandbox policy");
  assert.equal(Object.hasOwn(params, "sandbox"), false, "turn/start does not accept thread/start's sandbox string");
  if (type === "dangerFullAccess") {
    assert.deepEqual(params.sandboxPolicy, { type: "dangerFullAccess" });
  } else if (type === "readOnly") {
    assert.deepEqual(params.sandboxPolicy, { type: "readOnly", networkAccess: false });
  } else {
    const sandbox = params.sandboxPolicy;
    assert.equal(sandbox.networkAccess, false, "workspace permission must not silently grant unrestricted network access");
    assert.equal(sandbox.excludeTmpdirEnvVar, false);
    assert.equal(sandbox.excludeSlashTmp, false);
    assert.ok(Array.isArray(sandbox.writableRoots), "v0.169.0 requires writableRoots in workspaceWrite");
    assert.ok(sandbox.writableRoots.every((root: string) => root === cwd), "workspace-write must not add writable roots outside the current workspace");
    assert.deepEqual(Object.keys(sandbox).sort(), ["type", "writableRoots", "networkAccess", "excludeTmpdirEnvVar", "excludeSlashTmp"].sort());
  }
}

test("explicit full permission maps to danger-full-access plus never at thread creation", async t => {
  const f = await fixture(t);
  const receipt = await f.run({ sandbox: "danger-full-access", approvalPolicy: "never" });
  assertThreadPolicy(receipt, "danger-full-access");
});

test("a persistent conversation applies workspace, full and read-only permission changes on every turn", async t => {
  const f = await fixture(t);
  const workspace = await f.run({ sandbox: "workspace-write", approvalPolicy: "never" });
  assertThreadPolicy(workspace, "workspace-write");
  const full = await f.run({ sandbox: "danger-full-access", approvalPolicy: "never" });
  const readOnly = await f.run({ sandbox: "read-only", approvalPolicy: "never" });
  assert.equal(workspace.turn.params.threadId, full.turn.params.threadId);
  assert.equal(full.turn.params.threadId, readOnly.turn.params.threadId);
  assertTurnPolicy(workspace, "workspaceWrite", f.root);
  assertTurnPolicy(full, "dangerFullAccess", f.root);
  assertTurnPolicy(readOnly, "readOnly", f.root);
});

test("resuming a native thread applies the current full permission to admission and its first turn", async t => {
  const f = await fixture(t);
  const receipt = await f.run({ sandbox: "danger-full-access", approvalPolicy: "never" }, { id: "saved-thread" });
  assertThreadPolicy(receipt, "danger-full-access", "thread/resume");
  assert.equal(receipt.admission.params.threadId, "saved-thread");
  assertTurnPolicy(receipt, "dangerFullAccess", f.root);
});

test("forking a native thread applies the current restricted policy rather than source-thread permission", async t => {
  const f = await fixture(t);
  const receipt = await f.run({ sandbox: "read-only", approvalPolicy: "never" }, { id: "source-thread", fork: true, lastTurnId: "safe-checkpoint" });
  assertThreadPolicy(receipt, "read-only", "thread/fork");
  assert.equal(receipt.admission.params.threadId, "source-thread");
  assert.equal(receipt.admission.params.lastTurnId, "safe-checkpoint");
  assertTurnPolicy(receipt, "readOnly", f.root);
});

test("an absent explicit policy never manufactures full-access permission", async t => {
  const f = await fixture(t);
  const receipt = await f.run();
  assert.notEqual(receipt.admission.params.sandbox, "danger-full-access");
  assert.notEqual(receipt.turn.params.sandboxPolicy?.type, "dangerFullAccess");
});

test("explicit automatic-task workspace restrictions remain restricted on the first turn", async t => {
  const f = await fixture(t);
  const receipt = await f.run({ sandbox: "workspace-write", approvalPolicy: "never" });
  assertThreadPolicy(receipt, "workspace-write");
  assertTurnPolicy(receipt, "workspaceWrite", f.root);
});

test("on-request approval and explicit writable roots project to their distinct thread and turn schemas", async t => {
  const f = await fixture(t);
  const writableRoots = [join(f.root, "workspace-a"), join(f.root, "workspace-b")];
  const receipt = await f.run({ sandbox: "workspace-write", approvalPolicy: "on-request", writableRoots });
  assert.equal(receipt.admission.method, "thread/start");
  assert.equal(receipt.admission.params.sandbox, "workspace-write");
  assert.equal(receipt.admission.params.approvalPolicy, "on-request");
  assert.equal(Object.hasOwn(receipt.admission.params, "writableRoots"), false, "writableRoots belongs to turn/start.sandboxPolicy, not thread/start");
  assert.equal(receipt.turn.method, "turn/start");
  assert.equal(receipt.turn.params.approvalPolicy, "on-request");
  assert.deepEqual(receipt.turn.params.sandboxPolicy, {
    type: "workspaceWrite", writableRoots, networkAccess: false,
    excludeTmpdirEnvVar: false, excludeSlashTmp: false,
  });
  assert.equal(Object.hasOwn(receipt.turn.params, "sandbox"), false);
});
