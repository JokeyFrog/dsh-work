import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexHarness, type CodexHarnessInput } from "../src/codex-harness.js";
import { codexInteraction } from "../src/codex-interactions.js";

// Exercise the public harness/stdio boundary, not its private message handler.
async function interactionReply(request: NonNullable<CodexHarnessInput["request"]>, options: { method?: string; resolved?: boolean; notification?: CodexHarnessInput["notification"] } = {}) {
  const root = await mkdtemp(join(tmpdir(), "codex-interaction-errors-"));
  const executable = join(root, "codex.mjs");
  await writeFile(executable, `import { createInterface } from "node:readline";
const send = value => process.stdout.write(JSON.stringify(value) + "\\n");
createInterface({ input: process.stdin }).on("line", line => {
  const message = JSON.parse(line);
  if (message.id === "approval") {
    send({ method: "item/completed", params: { threadId: "thread", turnId: "turn", item: { id: "reply", type: "agentMessage", text: JSON.stringify(message) } } });
    send({ method: "turn/completed", params: { threadId: "thread", turn: { id: "turn", status: "completed" } } });
    return;
  }
  if (message.id === undefined || !message.method) return;
  if (message.method === "turn/start") {
    send({ id: message.id, result: { turn: { id: "turn" } } });
    send({ method: "turn/started", params: { threadId: "thread", turn: { id: "turn" } } });
    send({ id: "approval", method: ${JSON.stringify(options.method ?? "item/commandExecution/requestApproval")}, params: { threadId: "thread", turnId: "turn", command: "Write-Output fixture", mode: "openai/userVerification", challenge: "PRIVATE_CHALLENGE" } });
    ${options.resolved ? 'send({ method: "serverRequest/resolved", params: { requestId: "approval" } });' : ""}
    return;
  }
  send({ id: message.id, result: message.method === "thread/start" ? { thread: { id: "thread" } } : {} });
});`, { mode: 0o700 });
  const previous = process.env.AMR_CODEX_BIN;
  process.env.AMR_CODEX_BIN = executable;
  const harness = new CodexHarness();
  let reply = "";
  try {
    const run = await harness.start({
      id: "interaction-errors", root, cwd: root,
      model: { model: "fixture", baseURL: "https://unused.invalid", headers: {} },
      prompt: "fixture", images: [], message(text) { reply = text; }, request,
      notification: options.notification,
      finished: async outcome => { assert.equal(outcome.state, "done"); },
    });
    await run.settled;
    return JSON.parse(reply);
  } finally {
    harness.dispose();
    if (previous === undefined) delete process.env.AMR_CODEX_BIN;
    else process.env.AMR_CODEX_BIN = previous;
    // Native Windows closes process handles asynchronously after kill().
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 25 });
  }
}

test("failed DSH approvals are reported as interaction failures, not client cancellation", { timeout: 10000 }, async () => {
  const agent = { ctx: { userQuestions: { ask: async () => { throw Error("DSH question transport failed"); } } } };
  const reply = await interactionReply((method, params, signal) => codexInteraction(agent, method, params, signal));
  assert.equal(reply.error.code, -32603);
  assert.match(reply.error.message, /interaction failed/i);
  assert.match(reply.error.message, /DSH/);
  assert.match(reply.error.message, /client|user.question/i);
  assert.doesNotMatch(reply.error.message, /cancelled/i);
});

test("unsupported native requests return method-not-found without opening a question", { timeout: 10000 }, async () => {
  let questions = 0;
  const agent = { ctx: { userQuestions: { ask: () => { questions++; } } } };
  const reply = await interactionReply((method, params, signal) => codexInteraction(agent, method, params, signal), { method: "future/confirmation" });
  assert.deepEqual(reply.error, { code: -32601, message: "Unsupported client interaction" });
  assert.equal(questions, 0);
});

for (const code of ["ASK_CANCELLED", "ASK_ABORTED"]) {
  test(`DSH ${code} remains native cancellation even before its signal aborts`, { timeout: 10000 }, async () => {
    const reply = await interactionReply(async (_method, _params, signal) => {
      assert.equal(signal.aborted, false);
      throw Object.assign(Error("private transport detail"), { code });
    });
    assert.deepEqual(reply.error, { code: -32800, message: "Client interaction cancelled" });
  });
}

for (const [code, hint] of [
  ["NO_PROVIDER", /客户端.*重试/],
  ["CALLER_NOT_LIVE", /会话.*失效/],
  ["DELEGATED_CALLER", /子代理.*父代理/],
] as const) {
  test(`DSH ${code} exposes its safe recovery hint without exception details`, { timeout: 10000 }, async () => {
    const reply = await interactionReply(async () => {
      throw Object.assign(Error("Authorization: Bearer SYNTHETIC_CREDENTIAL"), {
        code, cause: Error("private upstream response"), request: { apiKey: "SYNTHETIC_CREDENTIAL" },
      });
    });
    assert.equal(reply.error.code, -32603);
    assert.match(reply.error.message, /interaction failed/i);
    assert.ok(reply.error.message.includes(code));
    assert.match(reply.error.message, hint);
    assert.doesNotMatch(JSON.stringify(reply), /SYNTHETIC_CREDENTIAL|Authorization|private upstream|apiKey/);
  });
}

test("server-resolved interactions remain cancellation even for a normal rejection error", { timeout: 10000 }, async () => {
  const reply = await interactionReply(async (_method, _params, signal) => new Promise((_resolve, reject) => {
    const cancelled = () => reject(Error("private cancellation detail"));
    if (signal.aborted) cancelled();
    else signal.addEventListener("abort", cancelled, { once: true });
  }), { resolved: true });
  assert.deepEqual(reply.error, { code: -32800, message: "Client interaction cancelled" });
});

test("native cancel decisions pass through as successful approval replies", { timeout: 10000 }, async () => {
  const agent = { ctx: { userQuestions: { ask: async () => ({ answers: [{ id: "decision", selected: ["拒绝并结束本轮"] }] }) } } };
  const reply = await interactionReply((method, params, signal) => codexInteraction(agent, method, params, signal));
  assert.deepEqual(reply, { id: "approval", result: { decision: "cancel" } });
});

test("unknown exception codes and arbitrary credential-bearing values never cross into Codex", { timeout: 10000 }, async () => {
  const reply = await interactionReply(async () => {
    throw { code: "SYNTHETIC_PRIVATE_CODE", message: "SYNTHETIC_CREDENTIAL", cause: { Authorization: "SYNTHETIC_CREDENTIAL" } };
  });
  assert.deepEqual(reply.error, {
    code: -32603,
    message: "Client interaction failed: check the DSH client connection and user-question service before retrying.",
  });
  assert.doesNotMatch(JSON.stringify(reply), /SYNTHETIC_PRIVATE_CODE|SYNTHETIC_CREDENTIAL|Authorization/);
});

test("native clock replies use whole Unix seconds without accessing the DSH question service", async () => {
  const before = Math.floor(Date.now() / 1000);
  const reply = await interactionReply((method, params, signal) => codexInteraction({}, method, params, signal), { method: "currentTime/read" });
  assert.ok(Number.isInteger(reply.result.currentTimeAt));
  assert.ok(reply.result.currentTimeAt >= before && reply.result.currentTimeAt <= Math.floor(Date.now() / 1000));
});

test("unavailable device signatures produce a native RPC error and a challenge-free warning", async () => {
  const warnings: object[] = [];
  const reply = await interactionReply((method, params, signal) => codexInteraction({}, method, params, signal), {
    method: "mcpServer/elicitation/request", notification: e => { if (e.method === "warning") warnings.push(e); },
  });
  assert.equal(reply.error.code, -32601);
  assert.equal(warnings.length, 1);
  assert.match(JSON.stringify(warnings), /设备签名/);
  assert.doesNotMatch(JSON.stringify([warnings, reply]), /PRIVATE_CHALLENGE/);
});
