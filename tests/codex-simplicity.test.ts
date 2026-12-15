import { appendCodexTerminalInput } from "../src/codex-terminal-input.js";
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

test("report extraction resolves numbered conditions and lines verbatim and explains the rejected field", async t => {
  const root = await mkdtemp(join(tmpdir(), "codex-citations-"));
  const host = new DshHost({on() {}} as any, root, root, {appendRecord() {},emitAgentEvent() {}});
  t.after(async () => {host.dispose(); await rm(root, {recursive:true,force:true});});
  const acceptance = ["核对 API v2 的响应", "复核前端 `列表`"];
  const lines = ["核查已完成。", "", "- **API v2** 验证通过。", "前端 `列表` 验证通过。", "前端现场复核待确认。"];
  const report = {status:"completed",summary:"两项通过",questions:[],nextStep:"归档",evidence:["@L3","@L4"],checks:[
    {criterion:"@C1",passed:true,evidence:"@L3"},{criterion:"@C2",passed:true,evidence:["@L4"]},
  ]};
  let candidate:unknown = {decisionQuote:"@L1",report}, calls = 0, request:any;
  (host as any).modelJson = async (_assistant:unknown, blocks:{text:string}[]) => {
    calls++;
    request = JSON.parse(blocks[0]!.text.split("\n").at(-1)!);
    return candidate;
  };
  const extract = (feedback?:string) => host.extractReport({} as any,lines.join("\r\n"),acceptance,new AbortController().signal,feedback);
  candidate = {decisionQuote:"@L1",report:{...report,evidence:["- API v2 验证通过。"]}};
  let feedback = "";
  await assert.rejects(extract(), (error:Error) => {
    feedback = error.message;
    assert.match(feedback,/report\.evidence\[0\].*未逐字匹配/);
    assert.doesNotMatch(feedback,/API v2/);
    return true;
  });
  assert.equal(calls,1);
  assert.deepEqual(request.answerLines,lines.map((line,i)=>["@L"+(i+1),line]));
  assert.deepEqual(request.acceptance,acceptance.map((criterion,i)=>["@C"+(i+1),criterion]));
  candidate = {decisionQuote:"@L1",report};
  const result = readProgressionReport(await extract(feedback));
  assert.equal(calls,2);
  assert.equal(request.previousExtractionError,feedback);
  assert.deepEqual(result.evidence,lines.slice(2,4));
  assert.deepEqual(result.checks,acceptance.map((criterion,i)=>({criterion,passed:true,evidence:lines[i+2]})));
  for (const [patch,reason] of [
    [{criterion:"@C3"}, /criterion.*不匹配/],
    [{evidence:"@L2"}, /行号/],
    [{evidence:["@L3","@L5"]}, /@C1.*evidence\[1\].*未明确通过/],
    [{passed:"true"}, /格式不匹配.*passed.*布尔值/],
    [{unexpected:"field"}, /格式不匹配.*删除协议外字段/],
  ] as const) {
    candidate = {decisionQuote:"@L1",report:{...report,checks:[{...report.checks[0],...patch},report.checks[1]]}};
    await assert.rejects(extract(),reason);
  }
  candidate = {decisionQuote:"@L1",report:{...report,checks:[report.checks[0]]}};
  await assert.rejects(extract(),/未覆盖条件 @C2/);
  candidate = {};
  await assert.rejects(extract(),/未找到明确结论或证据/);
  assert.equal(calls,9);
});

test("report line references keep negative context and reject ambiguous excerpts", async t => {
  const root = await mkdtemp(join(tmpdir(), "codex-negative-"));
  const host = new DshHost({on() {}} as any, root, root, {appendRecord() {},emitAgentEvent() {}});
  t.after(async () => {host.dispose(); await rm(root, {recursive:true,force:true});});
  let evidence = "@L2";
  (host as any).modelJson = async () => ({decisionQuote:"@L1",report:{
    status:"completed",summary:"完成",nextStep:"归档",questions:[],evidence:["@L2"],
    checks:[{criterion:"@C1",passed:true,evidence}],
  }});
  const extract = (line:string) => host.extractReport({} as any,"核查完成。\n"+line,["测试通过"],new AbortController().signal);
  for (const line of ["测试未**通过**。","测试未明确通过。","测试完成，仍有失败。","Tests completed with 2 failures.","现场复核待确认。",
    "只读调查已完成，不标记 `completed`。","完成条件第 1 项未满足。","本地核查完成，现场仍未核实。","完成条件：原环境可用。"])
    await assert.rejects(extract(line), /未明确通过/);
  await assert.rejects(extract("x".repeat(1001)), /行号.*过长/);
  assert.equal(readProgressionReport(await extract("2 passed, 0 failures")).status,"completed");
  evidence = "通过";
  await assert.rejects(extract("旧版通过，新版未通过。"), /重复.*行号/);
});

test("a grounded waiting report may only downgrade an assessment, never accept a forged or ambiguous quote",async()=>{
  const {prepareReportExtraction}=await import("../src/report-extraction.js");
  const raw="只读核对已完成。\n现场待验。\n文件存在。\n文件存在。";
  const acceptance=["现场验证"];
  const proposal=(evidence:string,status="needs_info")=>({decisionQuote:"@L1",report:{
    status,summary:"只有静态依据",nextStep:"等待现场验证",questions:[],evidence:["@L3"],
    checks:[{criterion:"@C1",passed:true,evidence}]}});
  const investigation=prepareReportExtraction(raw,acceptance,undefined,"investigate");
  for(const evidence of ["@L2","@L3"]){
    assert.equal(readProgressionReport(investigation.parse(proposal(evidence)), acceptance).checks[0]?.passed,false);
    for(const status of ["ready","completed"])assert.throws(()=>investigation.parse(proposal(evidence,status)),/未明确通过/);
    assert.throws(()=>prepareReportExtraction(raw,acceptance,undefined,"execute").parse(proposal(evidence)),/未明确通过/);
  }
  for(const quote of ["@L5","文件存在。","虚构依据"])assert.throws(()=>investigation.parse(proposal(quote)),/验收证据/);
});

test("child command output uses the DSH supporting-text style and stays collapsed", () => {
  let flow: any;
  let expanded = false;
  let reads = 0;
  const React = { useState: () => [expanded, () => {}], createElement: (type: any, props: any, ...children: any[]) => ({ type, props: props ?? {}, children: children.flat(Infinity).filter(child => child !== false && child != null) }) };
  installCodexChat({ uiConversation: { events: { register() {} } } }, React, {}, (slot, wrap) => { if (slot === "conversation.chat.flow") flow = wrap(() => null); });
  const rendered = flow({}).props.renderSlot("conversation.chat.node", { node: { kind: "amr-codex-subagent", data: {
    name: "reviewer", status: "completed", items: { cmd: { item: { id: "cmd", type: "commandExecution", command: "git diff", get aggregatedOutput() { reads++; return "x".repeat(10_000); }, exitCode: 0, stdin: appendCodexTerminalInput([], "password=fixture-secret\n") } } },
  } } });
  const closed = rendered.type(rendered.props);
  assert.equal(closed.children.length, 1);
  assert.equal(reads, 0);
  expanded = true;
  const child = rendered.type(rendered.props).children[1].children[0].children[0];
  expanded = false;
  const command = child.type(child.props);
  assert.equal(command.type, "details");
  assert.equal(command.props.open, false);
  assert.equal(command.children[0].props.style.fontSize, "var(--dsh-content-font-size-secondary, 13px)");
  assert.equal(reads, 0);
  expanded = true;
  const output = child.type(child.props).children[1].children[0];
  assert.equal(reads, 1);
  assert.equal(output.props.style.fontSize, "var(--dsh-content-font-size-secondary, 13px)");
  assert.equal(output.props.style.maxHeight, "50vh");
  assert.match(JSON.stringify(output), /x{10000}/);
  assert.doesNotMatch(JSON.stringify(output), /fixture-secret/);
});

test("short 429 retries surface the rate-limit hint and wait window in the collapsed summary", () => {
  let flow: any;
  const React = { createElement: (type: any, props: any, ...children: any[]) => ({ type, props: props ?? {}, children: children.flat(Infinity).filter(child => child !== false && child != null) }) };
  installCodexChat({ uiConversation: { events: { register() {} } } }, React, {}, (slot, wrap) => { if (slot === "conversation.chat.flow") flow = wrap(() => null); });
  const turnData = new Map([["amr-codex-request-error", { stage: "responses", status: 429, retryAfterSeconds: 15 }]]);
  const rendered = flow({}).props.renderSlot("conversation.chat.node", { node: {
    kind: "amr-codex-diagnostic",
    location: { turn: { data: turnData } },
    data: {
      willRetry: true,
      error: { message: "Reconnecting... 1/5", codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: 429 } }, additionalDetails: "exceeded retry limit, last status: 429 Too Many Requests" },
    },
  } });
  const summary = rendered.children[0];
  assert.equal(summary.children[0].children.join(""), "Codex 正在重试（1/5）");
  assert.match(JSON.stringify(summary), /HTTP 429 限流（等待 15 秒）/);
});
