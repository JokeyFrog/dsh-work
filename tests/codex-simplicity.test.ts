import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import { DshHost } from "../src/dsh.js";
import { codexInput } from "../src/codex-input.js";
import { readProgressionReport } from "../src/controller-progression.js";
import { codexRelay } from "../src/codex-relay.js";
import { CodexMirror } from "../src/codex-mirror.js";
import { codexImages, reduceCodexItem } from "../src/codex-chat-state.js";
import { installCodexChat } from "../src/codex-chat-client.js";
import { codexDiagnostic } from "../src/codex-diagnostics.js";
import { codexErrorMessage } from "../src/codex-error-message.js";

test("Codex chat extracts a provider reason from stored, embedded and truncated error bodies", () => {
  const message = 'unexpected status 400 Bad Request: {"error":{"message":"上下文过长"}}, url: http://127.0.0.1/v1/responses, request id: example';
  assert.equal(codexErrorMessage(JSON.stringify({ message })), "HTTP 400 · 上下文过长");
  const multiline = 'Reconnecting... 1/5\nunexpected status 429 Too Many Requests: ' + JSON.stringify({error:{message:"稍后重试"}}, null, 2);
  assert.equal(codexErrorMessage(multiline), "HTTP 429 · 稍后重试");
  assert.equal(codexErrorMessage('stream disconnected: {"error":{"message":"模型连接中断"}}'), "stream disconnected · 模型连接中断");
  assert.equal(codexErrorMessage({message: "unexpected status 502 Bad Gateway: {\"error\":"}), "HTTP 502");
  assert.equal(codexErrorMessage("[Errno 2] 文件不存在"), "[Errno 2] 文件不存在");
  assert.match(codexErrorMessage('unexpected status 413 Payload Too Large: {"error":{"message":"Request payload is too large"}}'), /\/compact/);
  assert.match(codexErrorMessage('{"message":"stream disconnected before completion: stream closed before response.completed"}'), /小步增量写入/);
});

test("CodexMirror.end(true) is idempotent and skips already-completed items", () => {
  const records: any[] = [];
  const mirror = new CodexMirror({}, { turn: 1, step: 1 }, "run-idem", (_s, type, data) => records.push({ type, data }));
  mirror.accept({ method: "item/started", params: { item: { id: "done-item", type: "commandExecution" } } });
  mirror.accept({ method: "item/completed", params: { item: { id: "done-item", type: "commandExecution" } } });
  mirror.accept({ method: "item/started", params: { item: { id: "running-item", type: "commandExecution" } } });
  mirror.end(true);
  mirror.end(true);
  const interruptedEvents = records
    .filter(r => r.type === "plugin:amr-codex/item")
    .flatMap(r => r.data.events.map((ev: any) => ({ itemId: r.data.itemId, method: ev.method })))
    .filter(x => x.method === "amr/interrupted");
  assert.deepEqual(interruptedEvents, [{ itemId: "running-item", method: "amr/interrupted" }]);
});

const png = "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGMIaFhAEmIY1TCqYfhqAABUDXAQ1mqW8wAAAABJRU5ErkJggg==";
test("Codex Work handoffs preserve user input and extract acceptance after completion", async t => {
  const root = await mkdtemp(join(tmpdir(), "codex-report-")); t.after(() => rm(root, { recursive: true, force: true }));
  const submitted: any[] = [], agent = { model: { select() {} }, ctx: { tools: { restrict() {}, guard() {} } } };
  const ctx: any = { on() {}, agents: { get: () => agent },
    llm: { resolveCallConfig: async (v: any) => v, listConfigurableProviders: () => [{ provider: "fixture", settingsNs: "models", settingsPath: ["fixture"] }] },
    settings: { describe: () => [{ ns: "models", value: { fixture: { api: "openai-responses", baseURL: "https://fixture.invalid/v1" } } }] },
    sessionController: { create: async ({ sessionId }: any) => ({ sessionId }), prompt: async (input: any) => { submitted.push(input); } },
  };
  const host = new DshHost(ctx, root, root, { appendRecord() {}, emitAgentEvent() {} }); t.after(() => host.dispose());
  for (const report of [undefined, "amr-result"] as const) await host.start(
    { kind: "local", workspaceId: "fixture", path: root, name: "fixture" }, { provider: "fixture", model: "fixture", name: "fixture", path: root },
    "核对当前代码", "request", async () => {}, false, true, "standard", [], undefined, report, "codex");
  const project = async (request: any) => codexInput(ctx, [{ role: "user", source: { kind: "user" }, content: request.content }], { provider: "fixture", model: "fixture" }, new AbortController().signal);
  assert.equal((await project(submitted[0])).prompt, "核对当前代码");
  const task = (await project(submitted[1])).prompt;
  assert.equal(task, "核对当前代码");
  const result = '核对完成\nAMR_RESULT\n' + JSON.stringify({ status: "ready", summary: "已定位", questions: [], nextStep: "修复", evidence: ["src/a.ts:1"], checks: [] });
  const record = readProgressionReport(result);
  (host as any).modelJson = async () => ({decisionQuote: "核对完成", report: record});
  const extract = (answer: string) => host.extractReport({} as any, answer, [], new AbortController().signal);
  assert.equal(readProgressionReport(await extract("核对完成，依据 src/a.ts:1")).status, "ready");
  await assert.rejects(extract("核对完成，尚缺文件"), /证据/);
  (host as any).modelJson = async () => ({decisionQuote:"测试失败，尚未完成",report:{
    ...record,status:"completed",evidence:["测试失败"],checks:[{criterion:"测试通过",passed:true,evidence:"测试失败"}]}});
  await assert.rejects(host.extractReport({} as any,"测试失败，尚未完成",["测试通过"],new AbortController().signal), /证据/);
  (host as any).modelJson = async () => ({decisionQuote:"完成",report:{...record,status:"completed",
    evidence:["通过"],checks:[{criterion:"测试通过",passed:true,evidence:"通过"}]}});
  await assert.rejects(host.extractReport({} as any,"测试未通过，尚未完成",["测试通过"],new AbortController().signal), /证据/);
  assert.equal(readProgressionReport(result).status, "ready");
});

test("Responses errors preserve native meaning, retry hints and request identity without credentials", async t => {
  const secret = 'synthetic"api\\key', server = createServer(async (req, res) => {
    for await (const _ of req) {}
    res.writeHead(429, { "content-type": "application/json", "retry-after": "17", "x-request-id": "request-fixture", "set-cookie": "secret=value" });
    res.end(JSON.stringify({ error: { message: "rate limit " + secret, type: "rate_limit_error", code: "rate_limit_exceeded", param: null } }));
  });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const relay = await codexRelay({ model: "fixture", baseURL: `http://127.0.0.1:${(server.address() as any).port}/v1`, headers: { Authorization: "Bearer " + secret } }, new AbortController().signal);
  t.after(relay.close);
  const response = await fetch(relay.url + "/responses", { method: "POST", headers: { Authorization: "Bearer " + relay.token }, body: "{}" });
  assert.equal(response.status, 429); assert.equal(response.headers.get("retry-after"), "17"); assert.equal(response.headers.get("x-request-id"), "request-fixture"); assert.equal(response.headers.get("set-cookie"), null);
  const body = await response.json() as any;
  assert.equal(body.error.type, "rate_limit_error"); assert.equal(body.error.code, "rate_limit_exceeded"); assert.match(body.error.message, /rate limit/); assert.ok(!body.error.message.includes(secret)); assert.ok(!JSON.stringify(body).includes("synthetic"));
  assert.ok(!codexDiagnostic("Authorization: Bearer " + secret, [secret]).includes(secret));
});

test("native child results, diagnostics and media survive replay into visible chat nodes", async t => {
  const root = await mkdtemp(join(tmpdir(), "codex-media-")); t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, "preview.png"); await writeFile(path, Buffer.from(png, "base64"));
  const records: any[] = [], definitions: any[] = [];
  const mirror = new CodexMirror({}, { turn: 1, step: 1 }, "run", (_s, type, data) => records.push({ type, data })); mirror.threadId = "parent";
  mirror.accept({ method: "error", params: { threadId: "parent", error: { message: "retry fixture" }, willRetry: true } });
  mirror.accept({ method: "item/completed", params: { threadId: "child", item: { id: "child-answer", type: "agentMessage", text: "child result" } } });
  mirror.accept({ method: "turn/completed", params: { threadId: "child", turn: { status: "completed" } } });
  mirror.accept({ method: "item/completed", params: { item: { id: "view", type: "imageView", path } } });
  await mirror.whenIdle();
  installCodexChat({ uiConversation: { events: { register: (v: any) => definitions.push(v) } } }, {}, {}, () => {});
  const child = definitions.find(d => d.kind === "amr-codex-subagent");
  const childRecords = records.filter(r => r.type === "plugin:amr-codex/subagent");
  let state = child.start({}, { event: childRecords[0] });
  state = child.update({ state }, { event: childRecords[1] });
  assert.equal(state.status, "completed"); assert.equal(state.items["child-answer"].item.text, "child result");
  const node = child.buildViewNode({ state, matches: [{ event: childRecords[0], location: {} }] }); assert.equal(node.visibility, "visible");
  assert.equal(records.filter(r => r.type === "plugin:amr-codex/diagnostic").length, 1);
  let item; for (const record of records.filter(r => r.type === "plugin:amr-codex/item")) for (const event of record.data.events) item = reduceCodexItem(item, event);
  assert.equal(codexImages(item!.item)[0]!.src, "data:image/png;base64," + png);
  assert.equal(codexImages({ type: "imageGeneration", result: png }).length, 1);
  assert.equal(codexImages({ type: "imageGeneration", result: "https://untrusted.invalid/image.png" }).length, 0);
});

test("large native terminal items keep completion identity while error values are structurally redacted", async t => {
  const { CodexHarness } = await import("../src/codex-harness.js");
  const root = await mkdtemp(join(tmpdir(), "codex-large-terminal-")), executable = join(root, "cli.mjs");
  const secret = 'before"AFTER_SECRET\\key', events: any[] = [];
  await writeFile(executable, `import {createInterface} from 'node:readline';
const send = value => process.stdout.write(JSON.stringify(value)+'\\n');
createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line);if(m.id===undefined||!m.method)return;
 send({id:m.id,result:m.method==='thread/start'?{thread:{id:'parent'}}:m.method==='turn/start'?{turn:{id:'large-turn'}}:{}});
 if(m.method==='turn/start'){
  send({method:'error',params:{threadId:'parent',turnId:'large-turn',error:{message:JSON.stringify({error:{message:'bad credential '+${JSON.stringify(secret)}}})},willRetry:true}});
  send({method:'turn/completed',params:{threadId:'parent',turn:{id:'large-turn',status:'completed',items:[{id:'image',type:'imageGeneration',result:'x'.repeat(2*1024*1024)}]}}});
 }
});`, { mode: 0o700 });
  const prior = process.env.AMR_CODEX_BIN; process.env.AMR_CODEX_BIN = executable;
  const harness = new CodexHarness(); let outcome: any;
  t.after(async () => { harness.dispose(); if (prior === undefined) delete process.env.AMR_CODEX_BIN; else process.env.AMR_CODEX_BIN = prior; await rm(root, { recursive: true, force: true, maxRetries: 10 }); });
  const run = await harness.start({ id: "large-terminal", root, cwd: root, prompt: "fixture", images: [],
    model: { model: "fixture", baseURL: "https://unused.invalid/v1", headers: { Authorization: "Bearer " + secret } },
    message() {}, notification: event => events.push(event), finished: async result => { outcome = result; } });
  await run.settled;
  const terminal = events.find(e => e.method === "turn/completed");
  assert.equal(terminal?.params.turn.id, "large-turn"); assert.equal(terminal.params.turn.items[0].result.length, 2 * 1024 * 1024);
  assert.equal(outcome.state, "done");
  assert.ok(!JSON.stringify(events.find(e => e.method === "error")).includes("AFTER_SECRET"));
});
