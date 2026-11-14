// Installed Codex CLI + isolated local Responses fixture. No live model/account.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm, readFile, readdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { CodexHarness } from "../src/codex-harness.ts";
const root = await mkdtemp(resolve(".runtime/codex-contract-"));
const requests = [],
  calls = [],
  messages = [];
const key = "synthetic-dsh-key";
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString());
  requests.push(body);
  assert.equal(req.headers.authorization, "Bearer " + key);
  assert.equal(body.model, "fixture-coder");
  assert.equal(body.store, false);
  assert.deepEqual(
    body.tools.map((t) => t.name),
    ["amr_tool_0"],
  );
  const first = requests.length === 1;
  const output = first
    ? [
        {
          type: "function_call",
          id: "fc_1",
          call_id: "call_1",
          name: "amr_tool_0",
          arguments: '{"path":"README.md"}',
          status: "completed",
        },
      ]
    : [
        {
          type: "message",
          id: "msg_1",
          role: "assistant",
          status: "completed",
          phase: "final_answer",
          content: [
            {
              type: "output_text",
              text: "Codex 已通过 DSH 工具完成核对。",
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
  for (const [index, item] of output.entries()) {
    event("response.output_item.added", { output_index: index, item });
    event("response.output_item.done", { output_index: index, item });
  }
  event("response.completed", {
    response: {
      id: "resp_" + requests.length,
      status: "completed",
      output,
      usage: { input_tokens: 200, output_tokens: 40, total_tokens: 240 },
    },
  });
  res.end();
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const harness = new CodexHarness();
let finish;
const completed = new Promise((r) => (finish = r));
try {
  await harness.start({
    id: "contract",
    root,
    cwd: resolve("."),
    model: {
      model: "fixture-coder",
      baseURL: `http://127.0.0.1:${server.address().port}/v1`,
      headers: { Authorization: "Bearer " + key },
      contextWindow: 131072,
      maxTokens: 4096,
    },
    prompt:
      "Read README.md with the supplied read tool, then report completion in Chinese.",
    images: [],
    tools: [
      {
        name: "read",
        description: "Read a project file",
        parameters: {
          type: "object",
          properties: { path: { type: "string" } },
          required: ["path"],
          additionalProperties: false,
        },
      },
    ],
    execute: async (tool, args, id) => {
      calls.push({ tool, args, id });
      return { text: "# Fixture project", success: true };
    },
    message: (text) => messages.push(text),
    finished: async (outcome) => finish(outcome),
  });
  const outcome = await Promise.race([
    completed,
    new Promise((_, reject) => {
      const timer = setTimeout(
        () => reject(Error("Codex contract timed out")),
        45000,
      );
      timer.unref();
    }),
  ]);
  assert.equal(outcome.state, "done", JSON.stringify(outcome));
  assert.equal(requests.length, 2);
  assert.deepEqual(calls, [
    { tool: "read", args: { path: "README.md" }, id: "call_1" },
  ]);
  assert.equal(messages.at(-1), "Codex 已通过 DSH 工具完成核对。");
  const scan = async (path) => {
    for (const entry of await readdir(path, { withFileTypes: true }).catch(error=>{if(error.code==='ENOENT')return [];throw error;})) {
      const file = join(path, entry.name);
      if (entry.isDirectory()) await scan(file);
      else
        assert.ok(
          !(await readFile(file).catch(error=>{if(error.code==='ENOENT')return Buffer.alloc(0);throw error;})).includes(key),
          "DSH credential must not enter Codex home",
        );
    }
  };
  await scan(root);
  console.log(
    JSON.stringify({
      result: "PASS",
      requests: requests.length,
      tools: calls.length,
      realCodex: true,
      liveModel: false,
    }),
  );
} finally {
  harness.dispose();
  server.closeAllConnections();
  server.close();
  await rm(root, { recursive: true, force: true });
}
