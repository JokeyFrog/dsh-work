import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexHarness } from "../src/codex-harness.js";

test("permission release closes pending native RPCs even if the finished callback is blocked", async t => {
  const root = await mkdtemp(join(tmpdir(), "codex-policy-dispose-"));
  const executable = join(root, "codex.mjs");
  await writeFile(executable, `import {createInterface} from 'node:readline';
const send=value=>process.stdout.write(JSON.stringify(value)+'\\n');
createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line);if(m.id===undefined||!m.method)return;
 if(m.method==='turn/steer'||m.method==='turn/interrupt')return;
 send({id:m.id,result:m.method==='thread/start'?{thread:{id:'parent'}}:m.method==='turn/start'?{turn:{id:'turn'}}:{}});
});`, { mode: 0o700 });
  const previous = process.env.AMR_CODEX_BIN;
  process.env.AMR_CODEX_BIN = executable;
  const harness = new CodexHarness();
  let finish!: () => void;
  const blocked = new Promise<void>(resolve => { finish = resolve; });
  let deadline: ReturnType<typeof setTimeout> | undefined;
  t.after(async () => {
    clearTimeout(deadline); finish(); harness.dispose();
    if (previous === undefined) delete process.env.AMR_CODEX_BIN; else process.env.AMR_CODEX_BIN = previous;
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
  });
  const control = await harness.start({ id: "dispose", sessionId: "session", root, cwd: root,
    model: { model: "fixture", baseURL: "https://unused.invalid", headers: {} }, prompt: "fixture", images: [],
    policy: { sandbox: "danger-full-access", approvalPolicy: "never" }, message() {}, finished: async () => { await blocked; },
  });
  const steeringClosed = control.steer("fixture pending steer").then(() => false, () => true);
  harness.release("session");
  const result = await Promise.race([steeringClosed, new Promise<boolean>(resolve => { deadline = setTimeout(() => resolve(false), 3500); })]);
  assert.equal(result, true, "a hanging presentation/steering completion must not keep the old executor's RPC channel alive");
  finish(); await control.settled;
});
