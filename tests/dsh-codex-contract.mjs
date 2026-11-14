// Real installed DSH event, tool, scope, session and stream contracts + real Codex CLI.
// The only model endpoint is a synthetic loopback Responses server.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { DshCodexBridge } from "../src/dsh-codex-bridge.ts";
const sdk = resolve(process.argv[2] ?? ".runtime/dsh-sdk/dsh/node_modules");
const load = (name) =>
  import(pathToFileURL(join(sdk, "@deepseek-ai", name, "lib/index.js")));
const { Context } = await load("cordis");
const { Session } = await load("dsh-session");
const {
  BlockAssembler,
  createAssistantMessage,
  createUserMessage,
  markAgentLoopRequest,
  isAgentLoopRequest,
} = await load("dsh-llm");
const hostRequire = createRequire(join(sdk, "..", "package.json"));
const hostLlm = await import(pathToFileURL(hostRequire.resolve("@deepseek-ai/dsh-llm")));
assert.equal(hostLlm.isAgentLoopRequest, isAgentLoopRequest,
  "the production resource resolver must share the native SDK request identity");
const { ToolsService, defineTool } = await load("dsh-tools");
const { NativeToolExecutor } = await load("dsh-tool-executor-native");
const { createScope } = await load("dsh-scope");
const root = await mkdtemp(resolve(".runtime/dsh-codex-contract-"));
const calls = [],
  requests = [];
let mode = "read",
  wireTurn = 0,
  cancelReached;
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString());
  requests.push(body);
  wireTurn++;
  assert.equal(req.headers.authorization, "Bearer synthetic-dsh-key");
  assert.equal(body.model, "fixture-coder");
  if (mode === "cancel") {
    cancelReached();
    return;
  }
  const call = body.tools.length && wireTurn === 1;
  const output = call
    ? [
        {
          type: "function_call",
          id: "fc_" + requests.length,
          call_id: "call_" + requests.length,
          name: "amr_tool_0",
          arguments: JSON.stringify({
            file_path: mode === "denied" ? "blocked" : "README.md",
          }),
          status: "completed",
        },
      ]
    : [
        {
          type: "message",
          id: "msg_" + requests.length,
          role: "assistant",
          phase: "final_answer",
          status: "completed",
          content: [
            {
              type: "output_text",
              text: "Codex 已核对当前对话。",
              annotations: [],
            },
          ],
        },
      ];
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const event = (type, data) =>
    res.write("data: " + JSON.stringify({ type, ...data }) + "\n\n");
  event("response.created", {
    response: {
      id: "resp_" + requests.length,
      status: "in_progress",
      output: [],
    },
  });
  for (const [i, item] of output.entries()) {
    event("response.output_item.added", { output_index: i, item });
    if (item.type === "message")
      event("response.output_text.delta", {
        output_index: i,
        content_index: 0,
        delta: item.content[0].text,
      });
    event("response.output_item.done", { output_index: i, item });
  }
  event("response.completed", {
    response: {
      id: "resp_" + requests.length,
      status: "completed",
      output,
      usage: { input_tokens: 300, output_tokens: 50, total_tokens: 350 },
    },
  });
  res.end();
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const ctx = new Context();
ctx.provide("systemPrompt", { tools() {} });
const tools = new ToolsService(ctx);
tools.setExecutor(new NativeToolExecutor(ctx));
tools.register(
  defineTool({
    name: "read",
    description: "Read a project text file",
    parameters: { file_path: { type: "string", required: true } },
    output: {
      schema: { type: "string" },
      render: (text) => [{ type: "text", text }],
    },
    execute: async (args) => {
      calls.push(args.file_path);
      return "# Synthetic project";
    },
  }),
);
tools.guard((exec) =>
  exec.arguments.file_path === "blocked"
    ? "Fixture guard denied this path"
    : undefined,
);
const session = Session.create("native-codex-contract");
let selection,
  projectHarness = "codex",
  nativeCalls = 0;
const agent = {
  id: session.id,
  session,
  model: {
    select: (value) => {
      selection = value;
    },
  },
};
const scope = createScope(ctx, agent);
agent.ctx = scope.ctx;
ctx.provide("agents", { get: (id) => (id === session.id ? agent : undefined) });
ctx.provide("workspaceRegistry", {
  list: () => [{ id: "project", sessionIds: [session.id] }],
});
ctx.provide("workingDirectory", { ensure: async () => resolve(".") });
ctx.provide("sessions", { flush: async () => {} });
ctx.provide("settings", {
  describe: () => [
    {
      ns: "models",
      value: {
        providers: {
          fixture: {
            api: "openai-responses",
            baseURL: `http://127.0.0.1:${server.address().port}/v1`,
            apiKeyEnv: "FIXTURE_KEY",
          },
        },
      },
    },
  ],
});
ctx.provide("credentials", {
  resolve: async () => ({ value: "synthetic-dsh-key" }),
});
ctx.provide("llm", {
  listConfigurableProviders: () => [
    {
      provider: "fixture",
      settingsNs: "models",
      settingsPath: ["providers", "fixture"],
    },
  ],
  resolveCallConfig: async (value) => value,
  resolveModelInfo: async () => ({
    context: { contextWindow: 131072 },
    defaultMaxTokens: 4096,
  }),
  stream: (request) =>
    ctx.waterfall("llm/stream", request, () => {
      nativeCalls++;
      return (async function* () {
        yield { type: "text-delta", index: 0, text: "Native DSH call" };
        yield { type: "finish", reason: { kind: "stop" } };
      })();
    }),
});
const bridge = new DshCodexBridge(ctx, root, isAgentLoopRequest);
bridge.bind((workspace) =>
  workspace === "project"
    ? {
        harness: projectHarness,
        assistant: {
          provider: "fixture",
          model: "fixture-coder",
          name: "项目",
          path: root,
        },
      }
    : undefined,
);
let turn = 0;
async function chat(text, signal = new AbortController().signal, purpose) {
  wireTurn = 0;
  turn++;
  ctx.emit("agent/inbox/inserted", { agent });
  session.append("turn/start", { turn });
  session.append("step/start", { turn, step: turn });
  session.append(
    "user/message",
    createUserMessage({
      source: { kind: "user" },
      content: [{ type: "text", text }],
    }),
    { surfaceOp: "append" },
  );
  const assembler = new BlockAssembler();
  const request = {
    sessionId: session.id,
    provider: "fixture",
    model: "fixture-coder",
    messages: session.deriveMessages(),
    signal,
    purpose,
  };
  for await (const chunk of ctx.llm.stream(
    purpose ? request : markAgentLoopRequest(request),
  ))
    assembler.push(chunk);
  const content = assembler.blocks();
  session.append(
    "assistant/message",
    {
      turn,
      step: turn,
      stream: [],
      message: createAssistantMessage({
        source: { provider: "fixture", model: "fixture-coder" },
        content,
      }),
    },
    { surfaceOp: "append" },
  );
  session.append("step/end", { turn, step: turn });
  session.append("turn/end", { turn, reason: { kind: "completed" } });
  return content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n");
}
try {
  assert.equal(await chat("第一轮：请核对项目"), "Codex 已核对当前对话。");
  assert.deepEqual(selection, { provider: "fixture", model: "fixture-coder" });
  assert.equal(nativeCalls, 0);
  assert.equal(calls.length, 1);
  assert.equal(
    await chat("第二轮：继续核对，不要遗失上一轮"),
    "Codex 已核对当前对话。",
  );
  assert.match(JSON.stringify(requests.at(-2).input), /第一轮/);
  assert.match(JSON.stringify(requests.at(-2).input), /第二轮/);
  assert.ok(session.snapshotEvents().some((e) => e.type === "tool/result"));
  mode = "denied";
  await chat("读取被拒绝的路径");
  assert.equal(
    calls.length,
    2,
    "the real DSH tool guard must prevent execution",
  );
  assert.match(JSON.stringify(requests.at(-1).input), /Fixture guard denied/);
  const unrestricted = agent.ctx.tools.restrict({ allow: [] });
  mode = "none";
  await chat("无工具自动答复");
  assert.deepEqual(requests.at(-1).tools, []);
  unrestricted();
  const before = requests.length;
  for await (const _chunk of ctx.llm.stream({
    sessionId: session.id,
    provider: "fixture",
    model: "fixture-coder",
    messages: [],
  })) {
  }
  assert.equal(requests.length, before);
  assert.equal(
    nativeCalls,
    1,
    "unmarked plugin model calls must remain tool-free provider calls",
  );
  await chat("原生摘要", undefined, "compaction");
  assert.equal(requests.length, before);
  assert.equal(nativeCalls, 2);
  await bridge.configure(session.id, "dsh");
  await chat("已冻结的 DSH 派发");
  assert.equal(requests.length, before);
  assert.equal(nativeCalls, 3);
  await bridge.configure(session.id, "codex");
  projectHarness = "dsh";
  mode = "read";
  await chat("已冻结的 Codex 派发");
  assert.ok(requests.length > before);
  mode = "cancel";
  const abort = new AbortController();
  const reached = new Promise((r) => (cancelReached = r));
  const cancelled = chat("取消本轮", abort.signal);
  await reached;
  abort.abort();
  await assert.rejects(cancelled, /取消|aborted/);
  // Session validates the complete native log, including host-logged tool calls/results.
  Session.create(session.id, session.snapshotEvents(), session.header);
  console.log(
    JSON.stringify({
      result: "PASS",
      realCodex: true,
      realDshSdk: true,
      liveModel: false,
      checks: [
        "new native conversation",
        "continued native history",
        "native model selection",
        "native tool events",
        "DSH tool guard",
        "no-tool restriction",
        "native compaction passthrough",
        "unmarked plugin call passthrough",
        "frozen task harness",
        "cancellation",
      ],
    }),
  );
} finally {
  bridge.dispose();
  server.closeAllConnections();
  server.close();
  await scope.dispose();
  await ctx.fiber.dispose();
  await rm(root, { recursive: true, force: true });
}
