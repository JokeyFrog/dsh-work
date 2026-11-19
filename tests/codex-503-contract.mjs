// Real app-server, isolated Codex home and a local Responses provider.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexHarness } from "../src/codex-harness.ts";
import { CodexRuntime } from "../src/codex-runtime.ts";

const root = await mkdtemp(join(tmpdir(), "codex-503-contract-")), cwd = join(root, "work");
await mkdir(cwd);
await mkdir(join(root, "home"));
const runtime = new CodexRuntime(root), harness = new CodexHarness({ home: join(root, "home"), runtime });
const seconds = Number(process.env.FIXTURE_503_SECONDS ?? 1);
const failures = seconds === 1 ? 7 : 2;
await runtime.configureRetry({ enabled: true, intervalSeconds: seconds, idempotentProviders: ["verified-fixture"] });
let keys = [];
let mode = "recover", requests = 0, attempts = [], callCount = 0;
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString(), body = JSON.parse(raw);
  requests++;
  let item;
  if (mode === "recover" && !body.input.some(x => x.type === "function_call_output")) {
    callCount++;
    item = { type: "function_call", id: "fc1", call_id: "call-1", name: "exec_command",
      arguments: JSON.stringify({ cmd: 'node -e "require(\'fs\').appendFileSync(\'marker\',\'1\')"', max_output_tokens: 100 }), status: "completed" };
  } else {
    attempts.push(raw); keys.push(req.headers["idempotency-key"]);
    if (mode !== "recover" || attempts.length <= failures) {
      res.writeHead(503, { "content-type": "application/json" }).end('{"error":{"message":"temporarily unavailable"}}'); return;
    }
    item = { type: "message", id: "answer", role: "assistant", phase: "final_answer", status: "completed",
      content: [{ type: "output_text", text: "Recovered", annotations: [] }] };
  }
  const id = "r" + requests, event = (type, props) => res.write("data: " + JSON.stringify({ type, ...props }) + "\n\n");
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  event("response.created", { response: { id, status: "in_progress", output: [] } });
  event("response.output_item.added", { output_index: 0, item });
  if (item.type === "message") event("response.output_text.delta", { output_index: 0, content_index: 0, delta: "Recovered" });
  event("response.output_item.done", { output_index: 0, item });
  event("response.completed", { response: { id, status: "completed", output: [item], usage: { input_tokens: 100, output_tokens: 5, total_tokens: 105 } } });
  res.end();
});
await new Promise(ok => server.listen(0, "127.0.0.1", ok));
const model = { provider: "verified-fixture", model: "fixture-coder", baseURL: "http://127.0.0.1:" + server.address().port + "/v1", headers: {} };
try {
  let thread;
  for (mode of ["recover", "stop", "disable"]) {
    attempts = []; keys = [];
    const events = [], stop = new AbortController();
    let outcome, notifyWaiting;
    const waiting = new Promise(ok => { notifyWaiting = ok; });
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(((2 ** failures) * seconds + 60) * 1000)]);
    const run = await harness.start({ id: "probe", sessionId: "probe", root, cwd, model, prompt: mode, images: [], signal,
      policy: { sandbox: "workspace-write", approvalPolicy: "never" }, message() {}, finished: async value => { outcome = value; },
      notification(e) { events.push(e); if (e.method === "amr/retry503" && e.params.waiting) notifyWaiting(); } });
    if (thread) assert.equal(run.threadId, thread);
    thread = run.threadId;
    await Promise.race([waiting, run.settled.then(() => { throw Error("turn ended before 503 wait: " + JSON.stringify(outcome)); })]);
    if (mode === "stop") assert.equal(runtime.stopWait(events.find(e => e.method === "amr/retry503").params.waitId).stopped, true);
    if (mode === "disable") await runtime.configureRetry({ enabled: false, intervalSeconds: seconds });
    await run.settled;
    assert.equal(events.filter(e => e.method === "turn/started").length, 1);
    if (mode === "recover") {
      assert.equal(outcome.state, "done", JSON.stringify(outcome)); assert.equal(outcome.result, "Recovered");
      assert.equal(attempts.length, failures + 1); assert.equal(new Set(attempts).size, 1); assert.equal(callCount, 1);
      assert.ok(keys[0]); assert.equal(new Set(keys).size, 1);
      assert.equal(await readFile(join(cwd, "marker"), "utf8"), "1");
      assert.ok(events.some(e => e.method === "amr/retry503" && !e.params.waiting));
    } else {
      assert.match(outcome.error, /中断/); assert.equal(attempts.length, 1);
      assert.equal(events.find(e => e.method === "turn/completed")?.params.turn.status, "interrupted");
    }
    console.log(mode, outcome.state, "requests during outage", attempts.length);
  }
} finally {
  harness.dispose(); server.closeAllConnections(); await new Promise(ok => server.close(ok));
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
