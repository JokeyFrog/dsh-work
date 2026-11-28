import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile, mkdir, rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexRuntime, powershellEnvironment } from "../src/codex-runtime.js";
import { CodexHarness } from "../src/codex-harness.js";

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

test("PowerShell discovery compares real versions, resolves aliases and persists manual selection", async t => {
  const root = await mkdtemp(join(tmpdir(), "codex-shell-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const paths = ["C:\\alias\\pwsh.exe", "C:\\PowerShell\\7\\pwsh.exe", "C:\\PowerShell\\7-preview\\pwsh.exe"];
  const candidates = [
    { path: "C:\\PowerShell\\7.4\\pwsh.exe", version: "7.4.6" },
    { path: paths[1]!, version: "7.6.2" },
    { path: paths[2]!, version: "7.7.0-preview.1" },
  ];
  const options = { platform: "win32" as const, candidates: async () => paths, probe: async (path: string) => {
    const candidate = candidates[paths.indexOf(path)] ?? candidates.find(c => c.path === path);
    if (!candidate) throw Error("missing");
    return candidate;
  } };
  const runtime = new CodexRuntime(root, options);
  assert.equal((await runtime.status()).selected?.version, "7.6.2");
  await runtime.configure({ mode: "manual", path: candidates[0]!.path });
  assert.equal((await new CodexRuntime(root, options).status()).selected?.version, "7.4.6");
  await assert.rejects(runtime.configure({ mode: "manual", path: "C:\\missing\\pwsh.exe" }));
  assert.equal((await runtime.status()).selected?.version, "7.4.6");
  await runtime.configure({ mode: "auto" });
  assert.equal((await runtime.launch()).shell?.version, "7.6.2");
});

test("discovery skips absent pwsh.exe files on PATH before probing versions", async t => {
  const root = await mkdtemp(join(tmpdir(), "codex-shell-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const probes: string[] = [];
  const runtime = new CodexRuntime(root, {
    platform: "win32", env: { Path: String.raw`C:\absent-shell-fixture\bin;C:\absent-shell-fixture\tools` },
    probe: async path => { probes.push(path); return { path, version: "7.6.2" }; },
  });
  assert.deepEqual((await runtime.settingsStatus()).candidates, []);
  assert.deepEqual(probes, []);
});

test("an idle executor reuses its PowerShell without another probe until settings change", async t => {
  const root = await mkdtemp(join(tmpdir(), "codex-shell-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  let probes = 0;
  const runtime = new CodexRuntime(root, { platform: "win32", candidates: async () => ["C:\\PS\\pwsh.exe"], exists: async () => true,
    probe: async path => { probes++; return { path, version: "7.6.2" }; } });
  const first = await runtime.launch();
  const used = probes;
  assert.equal(used, 1, "one verified automatic candidate is sufficient");
  assert.equal(await runtime.launch(first), first);
  assert.equal(probes, used, "reusing an executor must not start pwsh");
  await runtime.configure({ mode: "auto" });
  assert.notEqual(await runtime.launch(first), first);
  assert.ok(probes > used);
});

test("a failed automatic probe is not cached and does not block the turn", async t => {
  const root = await mkdtemp(join(tmpdir(), "codex-shell-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  let slow = true;
  const runtime = new CodexRuntime(root, { platform: "win32", candidates: async () => ["C:\\PS\\pwsh.exe"], exists: async () => true, probe: async path => {
    if (slow) throw Error("PowerShell 路径不可用（15 秒内未响应），请重新检测或选择路径");
    return { path, version: "7.6.2" };
  } });
  const degraded = await runtime.launch();
  assert.equal(degraded.shell, undefined);
  assert.match(degraded.warning ?? "", /15 秒内未响应/);
  assert.match((await runtime.settingsStatus()).error ?? "", /检测失败.*15 秒内未响应/);
  slow = false;
  assert.equal((await runtime.launch()).shell?.version, "7.6.2", "an empty detection must be retried on the next turn");
});

test("a failed re-detection keeps the executor's working PowerShell", async t => {
  const root = await mkdtemp(join(tmpdir(), "codex-shell-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  let fail = false;
  const runtime = new CodexRuntime(root, { platform: "win32", candidates: async () => ["C:\\PS\\pwsh.exe"], exists: async () => true, probe: async path => {
    if (fail) throw Error("timeout");
    return { path, version: "7.6.2" };
  } });
  const first = await runtime.launch();
  fail = true;
  await runtime.settingsStatus(true);
  const next = await runtime.launch(first);
  assert.equal(next.fingerprint, first.fingerprint);
  assert.match(next.warning ?? "", /继续使用当前 PowerShell 7\.6\.2/);
  fail = false;
  const retry = await runtime.launch({ ...next, checkedAt: Date.now() - 60_001 });
  assert.equal(retry.warning, undefined);
  assert.equal(retry.fingerprint, first.fingerprint);
});

test("automatic discovery failures fall back; manual launches inspect only the configured entry", async t => {
  const root = await mkdtemp(join(tmpdir(), "codex-discovery-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  let scans = 0;
  const entry = "C:\\alias\\pwsh.exe", real = "C:\\PS7\\pwsh.exe";
  let present = true;
  const probes: string[] = [];
  const runtime = new CodexRuntime(root, {
    platform: "win32", candidates: async () => { scans++; throw Error("ENOTDIR"); },
    exists: async path => path === real || present,
    probe: async path => {
      probes.push(path);
      if (path === entry && !present) throw Error("alias missing");
      return { path: real, version: "7.7.0" };
    },
  });
  assert.match((await runtime.launch()).warning ?? "", /ENOTDIR/);
  await writeFile(join(root, "codex-runtime.json"), JSON.stringify({ mode: "manual", path: entry }));
  const manual = await runtime.launch();
  assert.deepEqual(probes, [entry]);
  assert.equal(scans, 1);
  present = false;
  await assert.rejects(runtime.launch(manual), /alias missing/);
});

test("saving a manual path reuses its validation for the settings response and candidate list", async t => {
  const root = await mkdtemp(join(tmpdir(), "codex-manual-save-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = "C:/PowerShell/pwsh.exe";
  let probes = 0;
  const runtime = new CodexRuntime(root, { platform: "win32", candidates: async () => [path],
    probe: async entry => { probes++; return { path: entry, version: "7.6.0" }; } });
  const status = await runtime.configure({ mode: "manual", path });
  assert.deepEqual(status.candidates, [status.selected]);
  assert.equal(probes, 1);
});

test("non-Windows settings and turns ignore the Windows preference file", async t => {
  const root = await mkdtemp(join(tmpdir(), "codex-host-platform-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "codex-runtime.json"), "{");
  for (const platform of ["darwin", "linux"] as const) {
    const runtime = new CodexRuntime(root, { platform });
    assert.equal((await runtime.settingsStatus()).error, undefined);
    assert.equal((await runtime.launch()).shell, undefined);
  }
});

test("cancelling detection leaves other waiters running and never looks up the cancelled turn's CLI", async t => {
  const root = await mkdtemp(join(tmpdir(), "codex-shell-abort-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const entered = gate(), finish = gate();
  let probes = 0;
  const runtime = new CodexRuntime(root, { platform: "win32", candidates: async () => ["C:\\PS\\pwsh.exe"],
    probe: async (path, signal) => {
      probes++;
      entered.resolve();
      await finish.promise;
      signal?.throwIfAborted();
      return { path, version: "7.7.0" };
    },
  });
  const settings = runtime.settingsStatus();
  await entered.promise;
  const abort = new AbortController();
  let lookups = 0;
  runtime.cliLaunch = async () => { lookups++; throw Error("unexpected CLI lookup"); };
  const harness = new CodexHarness({ runtime });
  t.after(() => harness.dispose());
  const turn = harness.start({ root, cwd: root, sessionId: "active", id: "run", signal: abort.signal,
    prompt: "fixture", images: [], model: { model: "fixture", baseURL: "http://localhost", headers: {} }, message() {}, finished: async () => {} });
  await new Promise(resolve => setImmediate(resolve));
  abort.abort();
  try { await assert.rejects(turn, { name: "AbortError" }); }
  finally { finish.resolve(); }
  assert.equal((await settings).selected?.version, "7.7.0");
  assert.equal(probes, 1);
  assert.equal(lookups, 0);
});

test("cancel releases a turn blocked on an executor file check", async t => {
  const root = await mkdtemp(join(tmpdir(), "codex-shell-file-abort-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const started = gate(), finish = gate();
  const runtime = new CodexRuntime(root, { platform: "win32", exists: async () => {
    started.resolve(); await finish.promise; return true;
  } });
  const abort = new AbortController();
  const turn = runtime.launch({ shell: { path: "C:/PS/pwsh.exe", version: "7.1.0" },
    revision: 0, fingerprint: "stable", checkedAt: 0 }, abort.signal);
  await started.promise;
  abort.abort();
  try { await assert.rejects(turn, { name: "AbortError" }); }
  finally { finish.resolve(); }
});

test("explicit detection starts a fresh scan when an older scan is still in progress", async t => {
  const root = await mkdtemp(join(tmpdir(), "codex-shell-refresh-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const started = gate(), finish = gate();
  let scans = 0;
  const runtime = new CodexRuntime(root, { platform: "win32", exists: async () => true,
    candidates: async () => ++scans === 1 ? ["C:/old/pwsh.exe"] : ["C:/new/pwsh.exe"],
    probe: async path => {
      if (path.includes("old")) { started.resolve(); await finish.promise; }
      return { path, version: path.includes("old") ? "7.1.0" : "7.8.0" };
    },
  });
  const first = runtime.launch();
  await started.promise;
  try { assert.equal((await runtime.settingsStatus(true)).selected?.version, "7.8.0"); }
  finally { finish.resolve(); }
  const oldTurn = await first;
  assert.equal(oldTurn.shell?.version, "7.1.0");
  assert.equal((await runtime.launch(oldTurn)).shell?.version, "7.8.0");
  assert.equal(scans, 2);
});

test("replacing a selected manual alias picks its new target while the previous executable still exists", async t => {
  const root = await mkdtemp(join(tmpdir(), "codex-shell-alias-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const entry = join(root, "pwsh.exe"), real = (v: string) => join(root, v, "pwsh.exe");
  for (const version of ["7.6.0", "7.7.0"]) {
    await mkdir(join(root, version));
    await writeFile(real(version), "");
  }
  await writeFile(entry, "7.6.0");
  await writeFile(join(root, "codex-runtime.json"), JSON.stringify({ mode: "manual", path: entry }));
  let probes = 0;
  const runtime = new CodexRuntime(root, { platform: "win32", candidates: async () => assert.fail("manual discovery"),
    probe: async path => { probes++; const version = await readFile(path, "utf8"); return { version, path: real(version) }; } });
  const first = await runtime.launch();
  assert.equal(await runtime.launch(first), first);
  await writeFile(entry + ".new", "7.7.0");
  await rename(entry + ".new", entry);
  assert.equal((await runtime.launch(first)).shell?.path, real("7.7.0"));
  assert.equal(probes, 2);
});

test("Windows child gets one PATH, selected PowerShell first, UTF-8 and no global mutation", () => {
  const env = { Path: "C:\\Windows;C:\\old", PYTHONUTF8: "0" };
  const next = powershellEnvironment(env, "C:\\Program Files\\PowerShell\\7\\pwsh.exe");
  assert.equal(next.PATH, "C:\\Program Files\\PowerShell\\7;C:\\Windows;C:\\old");
  assert.equal(next.Path, undefined);
  assert.equal(next.PYTHONUTF8, "1");
  assert.equal(env.PYTHONUTF8, "0");
});

test("unavailable manual path fails explicitly rather than silently reverting to old PowerShell", async t => {
  const root = await mkdtemp(join(tmpdir(), "codex-shell-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  let missing = false;
  const runtime = new CodexRuntime(root, { platform: "win32", candidates: async () => [], probe: async path => {
    if (missing) throw Error("missing");
    return { path, version: "7.6.2" };
  } });
  await runtime.configure({ mode: "manual", path: "C:\\PS\\pwsh.exe" });
  missing = true;
  await assert.rejects(runtime.launch(), /PowerShell/);
  await assert.rejects(runtime.configure({ mode: "manual", path: "C:\\PS\\evil.cmd" }));
});

test("changing PowerShell waits for the next turn, resumes the native thread and records effective configuration", async t => {
  const root = await mkdtemp(join(tmpdir(), "codex-shell-switch-")), executable = join(root, "codex.mjs"), log = join(root, "rpc.jsonl");
  await writeFile(executable, `import {createInterface} from 'node:readline';import {appendFileSync} from 'node:fs';
if(process.argv.includes('--version')){console.log('codex-cli 0.169.0');process.exit(0);}
const send=m=>process.stdout.write(JSON.stringify(m)+'\\n');
appendFileSync(${JSON.stringify(log)},JSON.stringify({env:{PATH:process.env.PATH,PYTHONUTF8:process.env.PYTHONUTF8}})+'\\n');
createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line);appendFileSync(${JSON.stringify(log)},line+'\\n');if(m.id===undefined)return;
 if(m.method==='initialize'){send({id:m.id,result:{userAgent:'codex/0.169.0'}});return;}
 if(m.method.startsWith('thread/')){send({id:m.id,result:{thread:{id:'persistent'},reasoningEffort:'high'}});send({method:'thread/tokenUsage/updated',params:{threadId:'persistent',tokenUsage:{last:{inputTokens:999,outputTokens:1},total:{inputTokens:999,outputTokens:1}}}});return;}
 send({id:m.id,result:{turn:{id:'turn'}}});
 if(m.method==='turn/start')setTimeout(()=>send({method:'turn/completed',params:{threadId:'persistent',turn:{id:'turn',status:'completed'}}}),40);
});`, { mode: 0o700 });
  const old = process.env.AMR_CODEX_BIN; process.env.AMR_CODEX_BIN = executable;
  let failProbe = false;
  const runtime = new CodexRuntime(root, { platform: "win32", candidates: async () => ["C:\\PS7\\pwsh.exe"], exists: async () => true,
    probe: async path => {
      if (failProbe) throw Error("fixture timeout");
      return { path, version: path.includes("PS7\\") ? "7.6.2" : "7.4.6" };
    } });
  const harness = new CodexHarness({ runtime });
  t.after(async () => { harness.dispose(); if (old === undefined) delete process.env.AMR_CODEX_BIN; else process.env.AMR_CODEX_BIN = old; await new Promise(r => setTimeout(r, 150)); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  const events: any[] = [];
  const input = { id: "shell-test", sessionId: "stable", root, cwd: root, model: { model: "fixture", effort: "xhigh", baseURL: "https://unused.invalid", headers: { Authorization: "DO_NOT_LOG" } }, prompt: "测试", images: [], message() {}, finished: async () => {}, notification: (e: any) => events.push(e) };
  const first = await harness.start(input);
  await first.settled;
  failProbe = true;
  await runtime.settingsStatus(true);
  await (await harness.start(input)).settled;
  assert.match(events.filter(e => e.method === "amr/runtime").at(-1).params.shellWarning, /fixture timeout/);
  failProbe = false;
  await runtime.settingsStatus(true);
  await (await harness.start(input)).settled;
  assert.equal(events.filter(e => e.method === "amr/runtime").at(-1).params.shellWarning, undefined);
  await runtime.configure({ mode: "manual", path: "C:\\PS74\\pwsh.exe" });
  const second = await harness.start(input); await second.settled;
  await rm(executable);
  const resumed = await harness.start(input);
  await resumed.settled;
  assert.equal(resumed.threadId, second.threadId);
  const entries = (await readFile(log, "utf8")).trim().split("\n").map(line => JSON.parse(line));
  assert.equal(entries.filter(e => e.method === "thread/start").length, 1);
  assert.equal(entries.find(e => e.method === "thread/resume").params.threadId, first.threadId);
  assert.ok(entries.filter(e => e.env)[1].env.PATH.startsWith("C:\\PS74;"));
  assert.equal(entries.filter(e => e.env)[1].env.PYTHONUTF8, "1");
  assert.equal(events.filter(e => e.method === "thread/tokenUsage/updated").length, 0, "resume usage must not bill old requests");
  const diagnostic = events.filter(e => e.method === "amr/runtime").at(-1).params;
  assert.equal(diagnostic.shell.version, "7.4.6"); assert.equal(diagnostic.effort, "xhigh");
  assert.equal(diagnostic.userAgent, "codex/0.169.0"); assert.ok(!JSON.stringify(events).includes("DO_NOT_LOG"));
  assert.equal(entries.find(e => e.method === "thread/resume").params.developerInstructions, undefined, "runtime hints must preserve ambient Codex developer instructions");
  assert.deepEqual(entries.filter(e => e.method === "turn/start").at(-1).params.input, [{ type: "text", text: "测试", text_elements: [] }]);
});
