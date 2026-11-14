import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { codexRelay } from "../src/codex-relay.js";
import { codexProfile, resolveCodexModel } from "../src/dsh-codex-model.js";
import type { Assistant } from "../src/types.js";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexHarness } from "../src/codex-harness.js";
import { DshCodexBridge } from "../src/dsh-codex-bridge.js";

const assistant: Assistant = {
  name: "项目",
  provider: "gateway",
  model: "custom-coder",
  reasoningEffort: "high",
  path: "/project",
};
function context(overrides: Record<string, unknown> = {}) {
  const profile = {
    api: "openai-responses",
    baseURL: "https://gateway.invalid/v1",
    apiKeyEnv: "GATEWAY_KEY",
    headers: { "X-Organization": "example" },
    models: [{ id: assistant.model, reasoningEfforts: { high: "xhigh" } }],
    ...overrides,
  };
  return {
    llm: {
      listConfigurableProviders: () => [
        {
          provider: "gateway",
          settingsNs: "models",
          settingsPath: ["providers", "gateway"],
        },
      ],
      resolveCallConfig: async (value: unknown) => value,
      resolveModelInfo: async () => ({
        context: { contextWindow: 131072 },
        defaultMaxTokens: 8192,
      }),
    },
    settings: {
      describe: () => [
        { ns: "models", value: { providers: { gateway: profile } } },
      ],
    },
    credentials: { resolve: async () => ({ value: "secret-key" }) },
  };
}
test("Codex reads the active DSH Responses profile and resolves its credential only on execution", async () => {
  const ctx = context();
  let resolves = 0;
  ctx.credentials.resolve = async () => {
    resolves++;
    return { value: "secret-key" };
  };
  assert.ok(codexProfile(ctx, "gateway"));
  assert.equal(resolves, 0);
  const route = await resolveCodexModel(ctx, assistant);
  assert.equal(resolves, 1);
  assert.equal(route.model, "custom-coder");
  assert.equal(route.effort, "xhigh");
  assert.equal(route.headers.Authorization, "Bearer secret-key");
  assert.equal(route.maxTokens, 8192);
  assert.equal(
    codexProfile(context({ api: "openai-completions" }), "gateway"),
    undefined,
  );
  assert.equal(
    codexProfile(
      context({ baseURL: "https://key@gateway.invalid/v1" }),
      "gateway",
    ),
    undefined,
  );
  assert.equal(codexProfile(context(), "removed"), undefined);
  ctx.credentials.resolve = async () => {
    throw Error("credential store unavailable");
  };
  await assert.rejects(
    resolveCodexModel(ctx, assistant),
    /credential store unavailable/,
  );
});
test("DSH authentication headers are preserved for a route without a credential reference", async () => {
  const ctx = context({
    apiKeyEnv: undefined,
    headers: { Authorization: "Bearer header-key" },
  });
  ctx.credentials.resolve = async () =>
    assert.fail("no ambient credential fallback");
  assert.equal(
    (await resolveCodexModel(ctx, assistant)).headers.Authorization,
    "Bearer header-key",
  );
});
test("Responses relay filters built-in tools, pins the selected model and keeps DSH credentials in the host", async (t) => {
  const requests: any[] = [];
  const upstream = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    requests.push({
      headers: req.headers,
      path: req.url,
      body: JSON.parse(Buffer.concat(chunks).toString()),
    });
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const frame =
      "data: " +
      JSON.stringify({
        type: "response.completed",
        response: { output: [{ type: "message" }] },
      }) +
      "\n\n";
    res.write(frame.slice(0, 8));
    res.end(frame.slice(8));
  });
  await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
  t.after(() => {
    upstream.closeAllConnections();
    upstream.close();
  });
  const relay = await codexRelay(
    {
      model: "custom",
      baseURL: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/v1`,
      headers: {
        Authorization: "Bearer secret-key",
        "X-Organization": "example",
      },
      effort: "high",
      maxTokens: 4096,
    },
    new Set(["amr_tool_0"]),
    new AbortController().signal,
  );
  t.after(relay.close);
  const body = {
    model: "custom",
    stream: true,
    store: true,
    previous_response_id: "old",
    tools: [
      { type: "function", name: "amr_tool_0", parameters: { type: "object" } },
      { type: "function", name: "exec_command" },
      { type: "web_search" },
    ],
  };
  const post = (auth: string, payload = body) =>
    fetch(relay.url + "/responses", {
      method: "POST",
      headers: { Authorization: auth },
      body: JSON.stringify(payload),
    });
  assert.equal((await post("Bearer invalid")).status, 403);
  assert.equal(requests.length, 0);
  assert.equal(
    (await post("Bearer " + relay.token, { ...body, model: "other" })).status,
    502,
  );
  assert.equal(requests.length, 0);
  const response = await post("Bearer " + relay.token);
  assert.equal(response.status, 200);
  await response.text();
  assert.equal(requests.length, 1);
  const request = requests[0];
  assert.equal(request.headers.authorization, "Bearer secret-key");
  assert.equal(request.headers["x-organization"], "example");
  assert.equal(request.path, "/v1/responses");
  assert.equal(request.body.store, false);
  assert.equal(request.body.previous_response_id, undefined);
  assert.deepEqual(request.body.tools, [body.tools[0]]);
  assert.equal(request.body.reasoning.effort, "high");
  assert.equal(request.body.max_output_tokens, 4096);
});
test("an unsolicited built-in function call never crosses the relay", async (t) => {
  const upstream = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end(
      "data: " +
        JSON.stringify({
          type: "response.output_item.added",
          item: {
            type: "function_call",
            name: "exec_command",
            arguments: '{"cmd":"touch /tmp/forbidden"}',
          },
        }) +
        "\n\n",
    );
  });
  await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
  t.after(() => {
    upstream.closeAllConnections();
    upstream.close();
  });
  const relay = await codexRelay(
    {
      model: "custom",
      baseURL: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`,
      headers: {},
    },
    new Set(),
    new AbortController().signal,
  );
  t.after(relay.close);
  const response = await fetch(relay.url + "/responses", {
    method: "POST",
    headers: { Authorization: "Bearer " + relay.token },
    body: JSON.stringify({ model: "custom", stream: true }),
  });
  const text = await response.text();
  assert.ok(!text.includes("exec_command"));
  assert.ok(!text.includes("touch /tmp"));
  assert.match(text, /未授权/);
});
test("a lost turn-start acknowledgement remains unknown through the native DSH bridge", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "codex process contract "));
  const executable = join(root, "fake codex");
  await writeFile(
    executable,
    `#!/usr/bin/env node
import {createInterface} from 'node:readline';
createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line);if(!m.id)return;
 if(m.method==='turn/start')process.exit(0);
 process.stdout.write(JSON.stringify({id:m.id,result:m.method==='thread/start'?{thread:{id:'fixture'}}:{}})+'\\n');
});\n`,
    { mode: 0o700 },
  );
  const previous = process.env.AMR_CODEX_BIN;
  process.env.AMR_CODEX_BIN = executable;
  t.after(async () => {
    if (previous === undefined) delete process.env.AMR_CODEX_BIN;
    else process.env.AMR_CODEX_BIN = previous;
    await rm(root, { recursive: true, force: true });
  });
  let outcome: any;
  const runner = new CodexHarness();
  t.after(() => runner.dispose());
  await assert.rejects(
    runner.start({
      id: "ambiguous",
      root,
      cwd: root,
      model: {
        model: "fixture",
        baseURL: "https://unused.invalid",
        headers: {},
      },
      prompt: "fixture",
      images: [],
      tools: [],
      execute: async () => assert.fail("no tool execution"),
      message: () => {},
      finished: async (value) => {
        outcome = value;
      },
    }),
  );
  assert.equal(outcome.state, "unknown");
  const ctx: any = context();
  const handlers = new Map<string, any>();
  ctx.on = (name: string, fn: unknown) => handlers.set(name, fn);
  ctx.workspaceRegistry = {
    list: () => [{ id: "project", sessionIds: ["native"] }],
  };
  const toolSet = { dispose() {}, view: () => new Map() };
  ctx.agents = {
    get: () => ({
      ctx: { tools: { resolve: async () => toolSet, schemas: () => [] } },
      session: { snapshotEvents: () => [] },
    }),
  };
  ctx.workingDirectory = { ensure: async () => root };
  const bridge = new DshCodexBridge(ctx, root, () => true);
  t.after(() => bridge.dispose());
  bridge.bind(() => ({ harness: "codex", assistant }));
  await assert.rejects(async () => {
    for await (const chunk of handlers.get("llm/stream")(
      {
        sessionId: "native",
        provider: assistant.provider,
        model: assistant.model,
        messages: [],
      },
      () => assert.fail("must use Codex"),
    ))
      assert.ok(chunk);
  });
  assert.equal(
    bridge.uncertain("native"),
    true,
    "native turn/end must keep the uncertain receipt and prevent blind redispatch",
  );
});
