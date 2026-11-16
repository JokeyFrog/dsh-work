// Opt-in sandbox smoke: stock app-server versus plugin, no live model or approval.
// Inherits the user's Codex sandbox installation/config; does not repair/relax it.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve, join } from "node:path";
import { createInterface } from "node:readline";
import { CodexHarness } from "../src/codex-harness.ts";
import { codexLaunch } from "../src/host-platform.ts";

const root = resolve(".runtime/codex-sandbox-check", randomUUID());
await mkdir(root, { recursive: true });
// Full access is opt-in and affects this fixture's two threads only, never global config.
const policy = { sandbox: process.argv.includes("--full-access") ? "danger-full-access" : "read-only", approvalPolicy: "never" };
const marker = "DSH_CODEX_SANDBOX_OK";
const command = process.platform === "win32" ? `Write-Output ${marker}` : `printf '${marker}\\n'`;
const observed = new Map();
const report = { startedAt: new Date().toISOString(), platform: process.platform, requestedPolicy: policy, status: "running", probes: {} };
const save = () => writeFile(join(root, "result.json"), JSON.stringify(report, null, 2) + "\n");
await save();
console.log("Sandbox report: " + join(root, "result.json"));
const succeeded = item => item?.status === "completed" && item.exitCode === 0 && item.aggregatedOutput?.split(/\r?\n/).includes(marker);
// A command echoed by an error is never proof of execution.
assert.equal(succeeded({ status: "failed", exitCode: 1, aggregatedOutput: command }), false);
assert.equal(succeeded({ status: "completed", exitCode: 0, aggregatedOutput: command }), false);
assert.equal(succeeded({ status: "completed", exitCode: 0, aggregatedOutput: marker + "\n" }), true);
function notification(record, event) {
  const p = event.params;
  if (p?.threadId !== record.threadId) return;
  if (event.method === "turn/started") record.turnId = p.turn.id;
  if (event.method === "item/completed" && p.turnId === record.turnId && p.item?.type === "commandExecution" && p.item.id === "sandbox-call") record.command = p.item;
}
const server = createServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const record = observed.get(body.model);
    assert.ok(record, "unexpected model route");
    assert.ok(++record.requests <= 3, "synthetic model request bound exceeded");
    record.results.push(...(body.input ?? []).filter(item => item.type === "function_call_output" && item.call_id === "sandbox-call"));
    let output;
    if (record.requests === 1) {
      const tool = body.tools?.find(item => item.name === "exec_command") ?? body.tools?.find(item => item.name === "shell_command");
      assert.ok(tool, "native shell tool unavailable");
      output = [{ type: "function_call", id: "sandbox-call", call_id: "sandbox-call", name: tool.name,
        arguments: JSON.stringify(tool.name === "exec_command" ? { cmd: command, max_output_tokens: 200, yield_time_ms: 10000 } : { command, timeout_ms: 10000 }), status: "completed" }];
    } else output = [{ type: "message", id: "sandbox-answer", role: "assistant", phase: "final_answer", status: "completed",
      content: [{ type: "output_text", text: "Sandbox probe complete", annotations: [] }] }];
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const emit = (type, data) => res.write("data: " + JSON.stringify({ type, ...data }) + "\n\n");
    emit("response.created", { response: { id: "sandbox-response", status: "in_progress", output: [] } });
    for (const [index, item] of output.entries()) {
      emit("response.output_item.added", { output_index: index, item });
      if (item.type === "message") emit("response.output_text.delta", { output_index: index, content_index: 0, delta: item.content[0].text });
      emit("response.output_item.done", { output_index: index, item });
    }
    emit("response.completed", { response: { id: "sandbox-response", status: "completed", output,
      usage: { input_tokens: 20, output_tokens: 20, total_tokens: 40 } } });
    res.end();
  } catch { if (!res.headersSent) res.writeHead(500); res.end(); }
});
const harness = new CodexHarness();

async function stock(model, record, signal, baseURL) {
  const launch = await codexLaunch();
  const provider = `{name="Sandbox probe",base_url=${JSON.stringify(baseURL)},wire_api="responses",env_key="AMR_SANDBOX_PROBE_TOKEN",requires_openai_auth=false,supports_websockets=false}`;
  const child = spawn(launch.command, [...launch.args, "app-server", "--listen", "stdio://", "-c", 'model_provider="sandbox_probe"',
    "-c", `model=${JSON.stringify(model)}`, "-c", `model_providers.sandbox_probe=${provider}`, "-c", "model_context_window=131072"],
    { cwd: root, env: { ...launch.env, AMR_SANDBOX_PROBE_TOKEN: "local-synthetic-probe" }, stdio: "pipe", windowsHide: true });
  let closed = false;
  const close = new Promise(resolve => child.once("close", () => { closed = true; resolve(); }));
  const waitForClose = async ms => {
    let timer;
    try { await Promise.race([close, new Promise(resolve => { timer = setTimeout(resolve, ms); })]); }
    finally { clearTimeout(timer); }
  };
  const pending = new Map();
  let id = 0, complete, fail;
  const done = new Promise((resolve, reject) => { complete = resolve; fail = reject; });
  void done.catch(() => {});
  const send = message => child.stdin.write(JSON.stringify(message) + "\n");
  const request = (method, params) => new Promise((resolve, reject) => { pending.set(++id, { resolve, reject }); send({ id, method, params }); });
  const reject = () => { const error = Error("Stock app-server disconnected or timed out"); for (const p of pending.values()) p.reject(error); pending.clear(); fail(error); };
  signal.addEventListener("abort", reject, { once: true });
  child.stderr.resume();
  child.on("error", reject); child.on("exit", reject); child.stdin.on("error", reject);
  const lines = createInterface({ input: child.stdout });
  lines.on("line", line => {
    try {
      const message = JSON.parse(line);
      if (message.id !== undefined && message.method) {
        record.approvals++;
        send({ id: message.id, error: { code: -32603, message: "Sandbox probe never grants an approval" } });
      } else if (message.id !== undefined) {
        const p = pending.get(message.id); if (!p) return;
        pending.delete(message.id); message.error ? p.reject(Error("Stock app-server rejected request")) : p.resolve(message.result);
      } else {
        notification(record, message);
        if (message.method === "turn/completed" && message.params.threadId === record.threadId && message.params.turn.id === record.turnId) complete(message.params.turn.status);
      }
    } catch { reject(); }
  });
  try {
    signal.throwIfAborted();
    await request("initialize", { clientInfo: { name: "amr_sandbox_probe", version: "1" }, capabilities: { experimentalApi: true } });
    send({ method: "initialized", params: {} });
    const created = await request("thread/start", { cwd: root, model, modelProvider: "sandbox_probe", ...policy });
    record.threadId = created.thread.id;
    await request("turn/start", { threadId: record.threadId, cwd: root, model, approvalPolicy: policy.approvalPolicy,
      sandboxPolicy: policy.sandbox === "danger-full-access" ? { type: "dangerFullAccess" } : { type: "readOnly", networkAccess: false },
      input: [{ type: "text", text: "Run the fixed output-only probe once.", text_elements: [] }] });
    return await done;
  } finally {
    signal.removeEventListener("abort", reject);
    // EOF lets the npm launcher reap its child; do not immediately kill the wrapper.
    child.stdin.end(); await waitForClose(3000);
    if (!closed && child.exitCode === null && child.signalCode === null && child.pid) {
      if (process.platform === "win32") spawnSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe"), ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, timeout: 3000 });
      else child.kill("SIGKILL");
      await waitForClose(2000);
    }
    lines.close();
    if (!closed) throw Error("Stock probe process cleanup was not confirmed");
  }
}

try {
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const baseURL = `http://127.0.0.1:${server.address().port}/v1`;
  for (const mode of ["stock", "plugin"]) {
    const model = "sandbox-probe-" + mode, record = { requests: 0, results: [], approvals: 0 };
    const deadline = new AbortController(), timer = setTimeout(() => deadline.abort(), 45000);
    observed.set(model, record);
    let status;
    try {
      if (mode === "stock") status = await stock(model, record, deadline.signal, baseURL);
      else {
        let complete;
        const done = new Promise(resolve => { complete = resolve; });
        const control = await harness.start({ id: "sandbox-probe", root, cwd: root, model: { model, baseURL, headers: {}, contextWindow: 131072 },
          prompt: "Run the fixed output-only probe once.", images: [], signal: deadline.signal, policy, message() {},
          threadReady: async id => { record.threadId = id; }, notification: event => notification(record, event),
          request: async () => { record.approvals++; throw Error("Sandbox probe never grants an approval"); }, finished: async outcome => complete(outcome) });
        status = (await done).state; await control.settled;
      }
      const text = record.results.map(item => typeof item.output === "string" ? item.output : JSON.stringify(item.output)).join("\n");
      const executed = succeeded(record.command);
      report.probes[mode] = { status, requests: record.requests, approvals: record.approvals, commandExecuted: executed,
        commandStatus: record.command?.status ?? null, exitCode: record.command?.exitCode ?? null,
        failure: /CreateProcessWithLogonW failed: 1385/.test(text) ? "windows_logon_type_denied_1385" : executed ? null : "native_command_did_not_execute" };
    } catch {
      report.probes[mode] = { status: "failed", commandExecuted: false, failure: deadline.signal.aborted ? "timeout" : "probe_startup_protocol_or_cleanup_failure" };
    } finally { clearTimeout(timer); await save(); }
  }
  const probes = Object.values(report.probes);
  report.status = probes.length === 2 && probes.every(item => item.commandExecuted && item.approvals === 0 && ["done", "completed"].includes(item.status)) ? "passed" : "failed";
  if (probes.every(item => item.failure === "windows_logon_type_denied_1385")) console.error("Stock CLI and plugin both fail before command startup. Ask IT to inspect SeInteractiveLogonRight / SeDenyInteractiveLogonRight and Security 4625 for the sandbox accounts. Do not retry or disable the sandbox.");
} finally {
  if (report.status === "running") report.status = "failed";
  await save(); console.log(JSON.stringify(report, null, 2));
  harness.dispose(); server.closeAllConnections(); server.close();
  if (report.status !== "passed") process.exitCode = 1;
}
