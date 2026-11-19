import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexRuntime, powershellEnvironment } from "../src/codex-runtime.js";
import { CodexHarness } from "../src/codex-harness.js";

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
  const runtime = new CodexRuntime(root, { platform: "win32", candidates: async () => ["C:\\PS7\\pwsh.exe"], probe: async path => ({ path, version: path.includes("PS7\\") ? "7.6.2" : "7.4.6" }) });
  const harness = new CodexHarness({ runtime });
  t.after(async () => { harness.dispose(); if (old === undefined) delete process.env.AMR_CODEX_BIN; else process.env.AMR_CODEX_BIN = old; await new Promise(r => setTimeout(r, 150)); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  const events: any[] = [];
  const input = { id: "shell-test", sessionId: "stable", root, cwd: root, model: { model: "fixture", effort: "xhigh", baseURL: "https://unused.invalid", headers: { Authorization: "DO_NOT_LOG" } }, prompt: "测试", images: [], message() {}, finished: async () => {}, notification: (e: any) => events.push(e) };
  const first = await harness.start(input);
  await runtime.configure({ mode: "manual", path: "C:\\PS74\\pwsh.exe" });
  await first.settled;
  const second = await harness.start(input); await second.settled;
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
