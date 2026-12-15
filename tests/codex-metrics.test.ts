import { test } from "node:test";
import assert from "node:assert/strict";
import { CodexRunMetrics, codexMetricsProjection as projection, responseMeter } from "../src/codex-metrics.js";
import { createServer } from "node:http";
import { codexRelay } from "../src/codex-relay.js";

const tokens = (input: number, cached: number, output: number) => ({ inputTokens: input, cachedInputTokens: cached, outputTokens: output, reasoningOutputTokens: 0, totalTokens: input + output });
const update = (total: ReturnType<typeof tokens>, last = total, threadId = "parent", modelContextWindow = 10000) => ({ method: "thread/tokenUsage/updated", params: { threadId, tokenUsage: { total, last, modelContextWindow } } });

test("billing uses every request, removes resume history, deduplicates and separates child context", () => {
  const run = new CodexRunMetrics(() => "parent");
  const first = update(tokens(1100, 880, 220), tokens(100, 80, 20));
  assert.equal(run.accept(first)?.usage?.totalTokens, 120);
  assert.equal(run.accept(first)?.usage?.totalTokens, 120);
  let result = run.accept(update(tokens(1400, 1080, 280), tokens(300, 200, 60)))!;
  assert.deepEqual(result.usage, { inputTokens: 120, cacheReadTokens: 280, outputTokens: 80, reasoningTokens: 0, totalTokens: 480 });
  assert.equal(result.steps, 2);
  assert.equal(result.context?.pressureTokens, 360);
  result = run.accept(update(tokens(50, 0, 10), undefined, "child"))!;
  assert.equal(result.usage?.totalTokens, 540);
  assert.equal(result.context?.pressureTokens, 360);
  // Compaction/reset is a fresh sample, not a negative bill.
  result = run.accept(update(tokens(100, 10, 10)))!;
  assert.equal(result.usage?.totalTokens, 650);
  const resumed = new CodexRunMetrics(() => "parent");
  assert.equal(resumed.accept(update(tokens(9000, 5000, 2000), tokens(200, 100, 40)))?.usage?.totalTokens, 240);
});

test("SSE meter handles split UTF-8, bounds output frames and excludes tool wall time", () => {
  let clock = 0;
  const receipts: any[] = [], meter = responseMeter(m => receipts.push(m), () => clock);
  const bytes = Buffer.from('data: {"type":"response.output_text.delta","delta":"中文"}\r\n\r\n');
  clock = 100;
  for (const byte of bytes) meter(Uint8Array.of(byte));
  meter(Buffer.from("data: " + "x".repeat(1024 * 1024 + 1) + "\n\n"));
  clock = 1100;
  const completed = 'data: {"type":"response.completed","response":{"id":"one","usage":{"input_tokens":100,"input_tokens_details":{"cached_tokens":80},"output_tokens":32}}}\n\n';
  meter(Buffer.from(completed)); meter(Buffer.from(completed));
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].decodeMs, 1000);
  const run = new CodexRunMetrics(() => "parent", () => clock);
  run.accept({ method: "amr/responseMetric", params: { metric: receipts[0] } });
  run.accept({ method: "item/started", params: { item: { id: "cmd", type: "commandExecution" } } });
  clock += 120000;
  const result = run.accept({ method: "item/completed", params: { item: { id: "cmd", type: "commandExecution" } } })!;
  assert.equal(result.decodeTokens / (result.decodeMs / 1000), 32);
  assert.equal(result.toolMs, 120000);
  assert.equal(run.accept({ method: "amr/responseMetric", params: { metric: receipts[0] } }), undefined);
});

test("durable metrics survive replay/fork, replace snapshots and preserve absent readings", () => {
  const run = new CodexRunMetrics(() => "parent");
  const events = [
    { type: "plugin:amr-codex/start", data: { runId: "one", turn: 1 } },
    { type: "plugin:amr-codex/metrics", data: { runId: "one", turn: 1, metrics: run.accept(update(tokens(100, 50, 20))) } },
    { type: "plugin:amr-codex/metrics", data: { runId: "one", turn: 1, metrics: run.accept(update(tokens(300, 150, 60), tokens(200, 100, 40))) } },
  ];
  const state = events.reduce(projection.apply, projection.init());
  assert.equal(state.view.stats.steps, 2); assert.equal(state.view.stats.turns, 1);
  assert.equal(state.view.usage?.totalTokens, 360);
  assert.deepEqual(projection.apply(state, events[2]), state);
  assert.equal(projection.apply(state, { type: "unrelated" }), state);
  const restored = projection.stateSchema.parse(JSON.parse(JSON.stringify(state)));
  const second = projection.apply(restored, { type: "plugin:amr-codex/start", data: { runId: "fork", turn: 2 } });
  const fork = projection.apply(second, { type: "plugin:amr-codex/metrics", data: { runId: "fork", turn: 2, metrics: new CodexRunMetrics(() => "parent").accept(update(tokens(600, 300, 120), tokens(300, 150, 60))) } });
  assert.equal(fork.view.usage?.totalTokens, 720); assert.equal(fork.view.stats.turns, 2);
  assert.equal(projection.wire.view(fork).stats.decodeMs, 0);
  assert.equal(projection.apply(fork, { type: "request/header" }).view.enabled, false);
  const switched = projection.apply(fork, {type:"plugin:amr-codex/selection", data:{harness:"dsh"}});
  assert.equal(switched.view.enabled, false);
  assert.deepEqual(switched.view.stats, fork.view.stats);
  assert.equal(projection.apply(fork, {type:"turn/start", data:{turn:3}}).view.enabled, false);
  const late = projection.apply(fork, { type: "plugin:amr-codex/metrics", data: { runId: "one", turn: 1, metrics: run.accept(update(tokens(50, 0, 10), undefined, "child")) } });
  assert.equal(late.view.usage?.totalTokens, 780);
  assert.equal(late.view.stats.turns, 2);
  assert.equal(late.view.context?.pressureTokens, fork.view.context?.pressureTokens);
});

test("metric observers leave request and response bytes intact, including when the observer fails", async t => {
  const payload = '{ "model" : "fixture", "tools" : [{"type":"function","name":"native"}] }';
  const stream = 'event: response.completed\r\ndata: {"type":"response.completed","response":{"id":"exact","usage":{"input_tokens":100,"output_tokens":20}}}\r\n\r\n';
  const upstream = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    assert.equal(Buffer.concat(chunks).toString(), payload);
    res.writeHead(200, {"Content-Type":"text/event-stream", "x-request-id":"native-request"});
    res.write(stream.slice(0, 35)); res.end(stream.slice(35));
  });
  await new Promise<void>(resolve => upstream.listen(0, "127.0.0.1", resolve));
  t.after(() => { upstream.closeAllConnections(); upstream.close(); });
  let count = 0;
  const relay = await codexRelay({ model: "fixture", baseURL: `http://127.0.0.1:${(upstream.address() as any).port}/v1`, headers: {} }, new AbortController().signal, () => { count++; throw Error("telemetry failed"); });
  t.after(relay.close);
  const response = await fetch(relay.url + "/responses", { method: "POST", headers: {Authorization:"Bearer " + relay.token}, body: payload });
  assert.equal(await response.text(), stream); assert.equal(response.headers.get("x-request-id"), "native-request"); assert.equal(count, 1);
});

test("visible text timing excludes reasoning and children, and distinguishes the final answer", () => {
  let now = 100;
  const run = new CodexRunMetrics(() => "parent", () => now);
  const event = (method:string, params = {}) => run.accept({method,params:{threadId:"parent",...params}});
  event("turn/started");
  now += 10;
  event("item/reasoning/textDelta",{delta:"private"});
  event("item/agentMessage/delta",{threadId:"child",delta:"child"});
  event("item/started",{item:{id:"c",type:"commandExecution"}});
  now += 40;
  event("item/agentMessage/delta",{delta:"hi"});
  now += 55;
  assert.deepEqual(event("item/completed",{item:{type:"agentMessage",text:"ok",phase:"final_answer"}})?.timing,
    {firstToolMs:10, firstTextMs:50, finalAnswerMs:105});
});
