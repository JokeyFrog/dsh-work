import assert from "node:assert/strict";
import { createServer } from "node:http";
import * as net from "node:net";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { installCodexChat } from "../src/codex-chat-client.js";
import { codexImages, reduceCodexItem } from "../src/codex-chat-state.js";
import { DshHost } from "../src/dsh.js";
import { CodexHarness } from "../src/codex-harness.js";
import { codexHeaderProjection } from "../src/codex-header.js";
import { codexInstallVersion } from "../src/codex-install.js";
import { CodexMirror } from "../src/codex-mirror.js";
import { codexProjectionKey } from "../src/codex-projection-key.js";
import { codexRelay } from "../src/codex-relay.js";
import {
  codexCommandRequiresHistory,
  commandMessage,
  queuedCodexCommand,
  registerCodexCommands,
} from "../src/codex-session-command.js";
import { createCodexUpstreamPool, fastDnsLookup } from "../src/codex-upstream-fetch.js";
import { resolveCodexModel } from "../src/dsh-codex-model.js";

const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGMIaFhAEmIY1TCqYfhqAABUDXAQ1mqW8wAAAABJRU5ErkJggg==";

test("fastDnsLookup resolves IPv4 immediately when dual-stack AF_UNSPEC stalls, and falls back to IPv6 when IPv4 is absent", async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as net.AddressInfo).port;

  let unspecCalled = 0;
  const stallingDualStackResolver: any = (_host: string, opts: any, cb: any) => {
    if (opts?.family === 4) {
      setTimeout(() => cb(null, opts.all ? [{ address: "127.0.0.1", family: 4 }] : "127.0.0.1", 4), 5);
      return;
    }
    unspecCalled++;
    const slow = setTimeout(() => cb(null, [{ address: "127.0.0.1", family: 4 }]), 15_000);
    slow.unref();
  };

  const pool = createCodexUpstreamPool({ lookup: stallingDualStackResolver, connectTimeoutMs: 500 });
  try {
    const started = Date.now();
    const response = await pool.fetch(`http://dualstack-stall.example.invalid:${port}/v1/models`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    assert.ok(Date.now() - started < 450, "IPv4 resolution must bypass stalled dual-stack lookup");
    assert.equal(unspecCalled, 0);
  } finally {
    pool.close();
    server.closeAllConnections();
    server.close();
  }

  const ipv6Address = await new Promise<{ address: string; family?: number }>((resolve, reject) => {
    fastDnsLookup("ipv6-only.example.invalid", {}, (err, address, family) => {
      if (err) reject(err);
      else resolve({ address: String(address), family });
    }, ((_host: string, opts: any, cb: any) => {
      if (opts?.family === 4) cb(Object.assign(new Error("no A record"), { code: "ENOTFOUND" }));
      else cb(null, "::1", 6);
    }) as any);
  });
  assert.deepEqual(ipv6Address, { address: "::1", family: 6 });
});

test("upstream pool replays buffered requests once on stale keep-alive reset and evicts idle sockets", async () => {
  let socketCount = 0;
  let requestCount = 0;
  const server = createServer((req, res) => {
    requestCount++;
    if (requestCount === 2) {
      req.socket.destroy();
      return;
    }
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("ok-" + requestCount);
  });
  server.on("connection", () => { socketCount++; });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}/v1/responses`;
  const pool = createCodexUpstreamPool({ freeSocketTimeoutMs: 60 });
  try {
    const first = await pool.fetch(url, { method: "POST", body: "hello" });
    assert.equal(await first.text(), "ok-1");
    const recovered = await pool.fetch(url, { method: "POST", body: "hello" });
    assert.equal(await recovered.text(), "ok-3");
    assert.equal(socketCount, 2);
    await new Promise(resolve => setTimeout(resolve, 100));
    const afterEvict = await pool.fetch(url, { method: "GET" });
    assert.equal(await afterEvict.text(), "ok-4");
    assert.equal(socketCount, 3);
  } finally {
    pool.close();
    server.closeAllConnections();
    server.close();
  }
});

test("resolveCodexModel preserves timeoutMs and codexRelay reports specific DNS failure diagnostics", async t => {
  assert.equal(codexInstallVersion, "0.171.0");
  const model = await resolveCodexModel({
    llm: {
      listConfigurableProviders: () => [{ provider: "gemini", settingsNs: "models", settingsPath: ["providers", "gemini"] }],
      resolveCallConfig: async (input: any) => input,
      resolveModelInfo: async () => ({ name: "Carbon", context: { contextWindow: 1_000_000 }, inputModalities: ["text", "image"] }),
    },
    settings: {
      describe: () => [{
        ns: "models",
        value: {
          providers: {
            gemini: {
              api: "openai-responses",
              baseURL: "https://example.com/v1",
              timeoutMs: 100_000,
              headers: { Authorization: "Bearer test-token" },
              models: [{ id: "gemini-4-carbon" }],
            },
          },
        },
      }],
    },
  }, { name: "Codex", path: ".", provider: "gemini", model: "gemini-4-carbon" });
  assert.equal(model.timeoutMs, 100_000);

  const closedServer = createServer();
  await new Promise<void>(resolve => closedServer.listen(0, "127.0.0.1", resolve));
  const closedPort = (closedServer.address() as net.AddressInfo).port;
  await new Promise<void>(resolve => closedServer.close(() => resolve()));
  const relay = await codexRelay(
    { model: "fixture", baseURL: `http://127.0.0.1:${closedPort}/v1`, headers: {} },
    new AbortController().signal,
  );
  t.after(relay.close);
  const res = await fetch(relay.url + "/responses", {
    method: "POST",
    headers: { Authorization: "Bearer " + relay.token },
    body: "{}",
  });
  assert.equal(res.status, 502);
  const payload = await res.json() as any;
  assert.match(payload.error.message, /请求失败|连接/);
});

test("Codex 0.171.0 ThreadItem types project cleanly without falling back to unknown JSON blocks", () => {
  assert.equal(codexProjectionKey({ method: "thread/search/partial", params: { threadId: "t1" } }), undefined);

  const definitions: any[] = [];
  installCodexChat({ uiConversation: { events: { register: (entry: any) => definitions.push(entry) } } }, {}, {}, () => {});
  const itemDef = definitions.find(entry => entry.kind === "amr-codex-item");

  const buildNode = (rawItem: any, completed = true) => {
    const event = {
      seq: 1,
      time: 1000,
      data: {
        turn: 1,
        step: 1,
        runId: "r1",
        itemId: rawItem.id,
        events: [{ method: completed ? "item/completed" : "item/started", params: { threadId: "t1", item: rawItem } }],
      },
    };
    const state = itemDef.start({}, { event });
    return itemDef.buildViewNode({ key: "k", id: rawItem.id, state, matches: [{ event, location: { kind: "step", turn: { status: "open" } } }] });
  };

  const sleepNode = buildNode({ id: "slp-1", type: "sleep", durationMs: 2500 });
  assert.equal(sleepNode.kind, "tool-call");
  assert.equal(sleepNode.data.root.name, "sleep");
  assert.equal(sleepNode.data.root.content[0].text, "等待 2.5 秒");

  const dynItem = {
    id: "dyn-1",
    type: "dynamicToolCall",
    namespace: "plugin",
    tool: "screenshot",
    arguments: { selector: "#canvas" },
    status: "completed",
    success: false,
    contentItems: [
      { type: "inputText", text: "渲染校验未通过" },
      { type: "inputImage", imageUrl: "data:image/png;base64," + pngBase64 },
      { type: "inputImage", imageUrl: "https://evil.invalid/x.png" },
    ],
  };
  const dynNode = buildNode(dynItem);
  assert.equal(dynNode.kind, "tool-call");
  assert.equal(dynNode.data.root.name, "plugin/screenshot");
  assert.equal(dynNode.data.root.isError, true);
  assert.match(dynNode.data.root.content[0].text, /渲染校验未通过/);
  assert.equal(dynNode.data.codexImages.length, 1);
  assert.equal(codexImages(dynItem)[0]!.alt, "plugin/screenshot · 图片 1");

  const mcpNode = buildNode({
    id: "mcp-ui",
    type: "mcpToolCall",
    server: "workbench",
    tool: "preview",
    status: "completed",
    arguments: {},
    mcpAppUi: { resourceUri: "ui://workbench/preview", preferredModelDisplayMode: "inline" },
    result: { content: [{ type: "text", text: "ok" }] },
  });
  assert.equal(mcpNode.kind, "tool-call");
  assert.ok(mcpNode.data.root.content[0].text.includes("UI 资源: ui://workbench/preview"));

  const subActNode = buildNode({
    id: "sub-act-1",
    type: "subAgentActivity",
    kind: "started",
    agentThreadId: "child-42",
    agentPath: "/root/reviewer",
    model: "gemini-4-carbon",
    reasoningEffort: "high",
  });
  assert.equal(subActNode.kind, "amr-codex-activity");
  assert.equal(subActNode.data.label, "子代理 · 已启动");
  assert.ok(subActNode.data.text.includes("/root/reviewer · gemini-4-carbon · high"));

  let headerState = codexHeaderProjection.init();
  headerState = codexHeaderProjection.apply(headerState, {
    type: "plugin:amr-codex/item",
    time: 1000,
    data: { events: [{ method: "item/completed", params: { item: { id: "sub-act-1", type: "subAgentActivity", kind: "started", agentThreadId: "child-42", agentPath: "/root/reviewer" } } }] },
  });
  assert.equal(headerState.children[0]?.id, "child-42");
  assert.equal(headerState.children[0]?.name, "reviewer");
  assert.equal(headerState.children[0]?.status, "running");
  headerState = codexHeaderProjection.apply(headerState, {
    type: "plugin:amr-codex/item",
    time: 2000,
    data: { events: [{ method: "item/completed", params: { item: { id: "sub-act-2", type: "subAgentActivity", kind: "completed", agentThreadId: "child-42", agentPath: "/root/reviewer" } } }] },
  });
  assert.equal(headerState.children[0]?.status, "completed");

  assert.equal(buildNode({ id: "fco-1", type: "functionCallOutput", name: "exec_command", output: "ok" }), null);
  assert.equal(buildNode({ id: "hp-empty", type: "hookPrompt", fragments: [] }), null);
  const hookNode = buildNode({ id: "hp-1", type: "hookPrompt", fragments: [{ hookRunId: "h1", text: "请检查类型" }] });
  assert.equal(hookNode.kind, "amr-codex-activity");
  assert.equal(hookNode.data.text, "请检查类型");
});

test("Codex direct slash commands (/mcp, /skills, /diff-remote) execute on live app-server without clobbering native lastTurnId", async t => {
  const registered: any[] = [];
  const dispose = registerCodexCommands({ register: (def: any) => { registered.push(def); return () => {}; } }, async () => {});
  assert.deepEqual(registered.map(def => def.name), ["review", "compact", "mcp", "skills", "diff-remote"]);
  dispose();

  assert.equal(codexCommandRequiresHistory({ name: "compact" }), true);
  assert.equal(codexCommandRequiresHistory({ name: "review", target: { type: "uncommittedChanges" } }), true);
  assert.equal(codexCommandRequiresHistory({ name: "mcp", reload: false }), false);
  assert.equal(codexCommandRequiresHistory({ name: "skills", reload: true }), false);
  assert.equal(codexCommandRequiresHistory({ name: "diff-remote" }), false);

  const mcpMsg = commandMessage({ name: "mcp", reload: true }, "cmd-mcp");
  assert.equal(mcpMsg.content[0]!.text, "/mcp reload");
  assert.deepEqual(
    queuedCodexCommand({ snapshotEvents: () => [{ type: "command/run", data: { commandId: "cmd-mcp", name: "mcp", args: "reload" } }] }, mcpMsg),
    { name: "mcp", reload: true },
  );

  const root = await mkdtemp(join(tmpdir(), "codex-direct-cmds-"));
  const executable = join(root, "fake-codex.mjs");
  const fakeScript = [
    'import { createInterface } from "node:readline";',
    'const send = value => process.stdout.write(JSON.stringify(value) + "\\n");',
    'createInterface({ input: process.stdin }).on("line", line => {',
    '  const msg = JSON.parse(line);',
    '  if (msg.id === undefined || !msg.method) return;',
    '  if (msg.method === "initialize") { send({ id: msg.id, result: { userAgent: "codex/0.171.0" } }); return; }',
    '  if (msg.method === "thread/resume" || msg.method === "thread/start") {',
    '    send({ id: msg.id, result: { thread: { id: "thread-live" }, reasoningEffort: "high" } });',
    '    return;',
    '  }',
    '  if (msg.method === "thread/settings/update" || msg.method === "config/mcpServer/reload") { send({ id: msg.id, result: {} }); return; }',
    '  if (msg.method === "mcpServerStatus/list") {',
    '    send({ id: msg.id, result: {',
    '      data: [{ name: "amr_game_workbench", runtimeStatus: "ready", authStatus: "bearerToken", tools: { a: {}, b: {} }, toolsError: null }],',
    '      nextCursor: null,',
    '    } });',
    '    return;',
    '  }',
    '  if (msg.method === "skills/list") {',
    '    send({ id: msg.id, result: {',
    '      data: [{ cwd: msg.params.cwds[0], skills: [{ name: "game-studio", scope: "repo", path: "/s/SKILL.md", enabled: true }], errors: [] }],',
    '    } });',
    '    return;',
    '  }',
    '  if (msg.method === "gitDiffToRemote") {',
    '    send({ id: msg.id, result: { sha: "4663db1abcdef1234", diff: "diff --git a/src/a.ts b/src/a.ts\\n--- a/src/a.ts\\n+++ b/src/a.ts\\n@@ -1 +1,2 @@\\n-old\\n+new1\\n+new2\\n" } });',
    '    return;',
    '  }',
    '  send({ id: msg.id, result: {} });',
    '});',
  ].join("\n");
  await writeFile(executable, fakeScript, { mode: 0o700 });

  const priorBin = process.env.AMR_CODEX_BIN;
  process.env.AMR_CODEX_BIN = executable;
  const harness = new CodexHarness();
  t.after(async () => {
    harness.dispose();
    if (priorBin === undefined) delete process.env.AMR_CODEX_BIN;
    else process.env.AMR_CODEX_BIN = priorBin;
    await rm(root, { recursive: true, force: true, maxRetries: 10 });
  });

  const runDirect = async (command: any) => {
    let finalOutcome: any;
    let finalNativeTurn: any;
    const notifications: any[] = [];
    const run = await harness.start({
      id: "direct-" + command.name,
      sessionId: "sess-1",
      root,
      cwd: root,
      command,
      prompt: "/" + command.name,
      images: [],
      thread: { id: "thread-live", lastTurnId: "native-turn-keep", defaultEffort: "high" },
      model: { model: "fixture", baseURL: "https://unused.invalid/v1", headers: {} },
      message() {},
      notification: ev => notifications.push(ev),
      finished: async (outcome, nativeTurn) => {
        finalOutcome = outcome;
        finalNativeTurn = nativeTurn;
      },
    });
    await run.settled;
    return { finalOutcome, finalNativeTurn, notifications };
  };

  const mcpRes = await runDirect({ name: "mcp", reload: true });
  assert.equal(mcpRes.finalOutcome.state, "done");
  assert.equal(mcpRes.finalNativeTurn, undefined, "Direct RPC commands must not overwrite native lastTurnId");
  assert.match(mcpRes.finalOutcome.result, /已重新加载配置/);
  assert.match(mcpRes.finalOutcome.result, /amr_game_workbench.*2 个工具/);

  const skillsRes = await runDirect({ name: "skills", reload: true });
  assert.equal(skillsRes.finalOutcome.state, "done");
  assert.match(skillsRes.finalOutcome.result, /game-studio/);

  const diffRes = await runDirect({ name: "diff-remote" });
  assert.equal(diffRes.finalOutcome.state, "done");
  assert.ok(diffRes.finalOutcome.result.includes("4663db1abcde"));
  assert.ok(diffRes.finalOutcome.result.includes("涉及 1 个文件"));
  assert.ok(diffRes.finalOutcome.result.includes("+2 行 / 删除 -1 行"));
  assert.ok(diffRes.notifications.some(ev => ev.method === "turn/diff/updated"));

  const records: any[] = [];
  const mirror = new CodexMirror({}, { turn: 2, step: 1 }, "run-diff", (_s, type, data) => records.push({ type, data }));
  mirror.threadId = "thread-live";
  for (const ev of diffRes.notifications) mirror.accept(ev);
  mirror.end(false);
  assert.ok(records.some(rec => rec.type === "plugin:amr-codex/item" && String(rec.data.itemId).startsWith("turn-diff:")));
});
test("CodexHarness bridges DSH /skill mentions via skills/list, blocks external developer_instructions, and resets effort without collaborationMode", async t => {
  const root = await mkdtemp(join(tmpdir(), "codex-gap-fixes-"));
  const executable = join(root, "fake-codex-gaps.mjs");
  const fakeScript = [
    "import { createInterface } from 'node:readline';",
    "const argv = process.argv.slice(2);",
    "const send = value => process.stdout.write(JSON.stringify(value) + '\\n');",
    "let skillsCalls = 0;",
    "createInterface({ input: process.stdin }).on('line', line => {",
    "  const msg = JSON.parse(line);",
    "  if (msg.id === undefined || !msg.method) return;",
    "  if (msg.method === 'initialize') { send({ id: msg.id, result: { userAgent: 'codex/0.171.0', argv } }); return; }",
    "  if (msg.method === 'thread/start') { send({ id: msg.id, result: { thread: { id: 't-gap', argv }, reasoningEffort: 'medium' } }); return; }",
    "  if (msg.method === 'skills/list') {",
    "    skillsCalls++;",
    "    send({ id: msg.id, result: { data: [{ cwd: msg.params.cwds[0], skills: [{ name: 'game-studio', path: '/repo/.agents/skills/game-studio/SKILL.md', enabled: true }] }] } });",
    "    return;",
    "  }",
    "  if (msg.method === 'thread/settings/update') {",
    "    send({ id: msg.id, result: { updated: msg.params } });",
    "    return;",
    "  }",
    "  if (msg.method === 'turn/start') {",
    "    const tid = 'turn-' + msg.id;",
    "    send({ id: msg.id, result: { turn: { id: tid } } });",
    "    send({ method: 'turn/started', params: { threadId: 't-gap', turn: { id: tid, status: 'inProgress', items: [] } } });",
    "    send({ method: 'item/completed', params: { threadId: 't-gap', turnId: tid, item: { id: 'm-' + tid, type: 'agentMessage', phase: 'final_answer', text: JSON.stringify({ input: msg.params.input, effort: msg.params.effort ?? null, skillsCalls, argv }) } } });",
    "    send({ method: 'turn/completed', params: { threadId: 't-gap', turn: { id: tid, status: 'completed', items: [] } } });",
    "    return;",
    "  }",
    "  send({ id: msg.id, result: {} });",
    "});",
  ].join("\n");
  await writeFile(executable, fakeScript, { mode: 0o700 });

  const priorBin = process.env.AMR_CODEX_BIN;
  process.env.AMR_CODEX_BIN = executable;
  const harness = new CodexHarness();
  t.after(async () => {
    harness.dispose();
    if (priorBin === undefined) delete process.env.AMR_CODEX_BIN;
    else process.env.AMR_CODEX_BIN = priorBin;
    await rm(root, { recursive: true, force: true, maxRetries: 10 });
  });

  const runTurn = async (prompt: string, effort?: string) => {
    let outcome: any;
    const run = await harness.start({
      id: "gap-" + Math.random().toString(36).slice(2, 8),
      sessionId: "gap-sess",
      root,
      cwd: root,
      prompt,
      images: [],
      model: { model: "fixture", baseURL: "https://unused.invalid/v1", headers: {}, ...(effort ? { effort } : {}) },
      message() {},
      finished: async value => { outcome = value; },
    });
    await run.settled;
    assert.equal(outcome.state, "done");
    return JSON.parse(outcome.result);
  };

  const plainTurn = await runTurn("请检查 /src/codex-harness.ts", "high");
  assert.equal(plainTurn.skillsCalls, 0);
  assert.equal(plainTurn.effort, "high");
  assert.ok(plainTurn.argv.includes('developer_instructions=""'));
  assert.ok(plainTurn.argv.includes("project_doc_fallback_filenames=[]"));

  const skillTurn = await runTurn("/game-studio 设计一个小游戏");
  assert.equal(skillTurn.skillsCalls, 1);
  assert.deepEqual(skillTurn.input, [
    { type: "text", text: "/game-studio 设计一个小游戏", text_elements: [] },
    { type: "skill", name: "game-studio", path: "/repo/.agents/skills/game-studio/SKILL.md" },
  ]);
});

test("CodexMirror, reduceCodexItem, codexHeaderProjection and DshHost handle 0.171.0 warnings, PTY interactions and raw Codex images", async t => {
  const records: any[] = [];
  const mirror = new CodexMirror({}, { turn: 1, step: 1 }, "run-warn", (_s, type, data) => records.push({ type, data }));
  mirror.accept({ method: "configWarning", params: { path: ".codex/config.toml", summary: "项目尚未标记 trusted", details: "MCP 已跳过" } });
  mirror.accept({ method: "windows/worldWritableWarning", params: { samplePaths: ["C:\\Temp\\shared"], extraCount: 2, failedScan: false } });
  mirror.accept({ method: "guardianWarning", params: { threadId: "t1", message: "高风险命令提示" } });
  mirror.flush();

  const warnings = records
    .filter(r => r.type === "plugin:amr-codex/item")
    .map(r => r.data.events[0]?.params);
  assert.equal(warnings.length, 3);
  assert.equal(warnings[0].label, "配置告警");
  assert.match(warnings[0].text, /trusted/);
  assert.equal(warnings[1].label, "沙箱权限告警");
  assert.match(warnings[1].text, /另 2 项/);
  assert.equal(warnings[2].label, "安全审查告警");

  let reasoning = reduceCodexItem(undefined, { method: "item/reasoning/summaryPartAdded", params: { itemId: "r1", summaryIndex: 0 } });
  reasoning = reduceCodexItem(reasoning, { method: "item/reasoning/summaryTextDelta", params: { itemId: "r1", summaryIndex: 0, delta: "思考摘要" } });
  assert.deepEqual(reasoning.item.summary, ["思考摘要"]);

  let cmd = reduceCodexItem(undefined, { method: "item/started", params: { item: { id: "c1", type: "commandExecution", command: "repl", processId: "pty-1", source: "unifiedExecStartup" } } });
  cmd = reduceCodexItem(cmd, { method: "item/commandExecution/terminalInteraction", params: { itemId: "c1", processId: "pty-1", stdin: "status\n" } });
  assert.deepEqual(cmd.item.stdin, ["status\n"]);
  assert.equal(cmd.item.aggregatedOutput, undefined);

  let headerState = codexHeaderProjection.init();
  headerState = codexHeaderProjection.apply(headerState, {
    type: "plugin:amr-codex/item",
    time: 1,
    data: { itemId: "item:c1", events: [{ method: "item/commandExecution/terminalInteraction", params: { itemId: "c1", processId: "pty-1", stdin: "status\n" } }] },
  });
  assert.equal(headerState.terminalRevision, 1);

  const root = await mkdtemp(join(tmpdir(), "codex-raw-img-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const submitted: any[] = [];
  const agent = { model: { select() {} }, ctx: { tools: { restrict() {}, guard() {} } } };
  const ctx: any = {
    on() {},
    agents: { get: () => agent },
    attachments: { saveImages: async () => [{}] },
    llm: {
      resolveCallConfig: async (v: any) => v,
      resolveModelInfo: async () => ({ inputModalities: ["text", "image"] }),
      listConfigurableProviders: () => [{ provider: "fixture", settingsNs: "models", settingsPath: ["fixture"] }],
    },
    settings: { describe: () => [{ ns: "models", value: { fixture: { api: "openai-responses", baseURL: "https://fixture.invalid/v1" } } }] },
    sessionController: { create: async ({ sessionId }: any) => ({ sessionId }), prompt: async (input: any) => { submitted.push(input); } },
  };
  const host = new DshHost(ctx, root, root, { appendRecord() {}, emitAgentEvent() {} });
  t.after(() => host.dispose());
  await host.start(
    { kind: "local", workspaceId: "fixture", path: root, name: "fixture" },
    { provider: "fixture", model: "fixture", name: "fixture", path: root },
    "检查截图",
    "req-img",
    async () => {},
    false,
    true,
    "standard",
    [{ bytes: Buffer.from(pngBase64, "base64"), mime: "image/png", name: "shot.png", sourceId: "src-1" }],
    undefined,
    undefined,
    "codex",
  );
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].content.some((part: any) => part.type === "text" && String(part.text).includes("点击缩略图可查看原图")), false);
  assert.equal(submitted[0].content.filter((part: any) => part.type === "image").length, 1);
});
