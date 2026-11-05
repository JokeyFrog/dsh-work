import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DshHost } from "../src/dsh.js";

async function fixture(t: TestContext, prompt: () => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "prompt-admission-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const handlers = new Map<string, (...args: any[]) => void>();
  const ctx = { on(name: string, fn: (...args: any[]) => void) { handlers.set(name, fn); },
    agents: { get: () => ({ ctx: { tools: { restrict() {} } } }) },
    llm: { resolveCallConfig: async () => ({ provider: "fixture", model: "fixture" }) },
    sessionController: { create: async () => ({ sessionId: "worker" }), agents: { selectForNextRequest(_agent: unknown, selection: unknown) {
      assert.deepEqual(selection, JSON.parse(JSON.stringify(selection)), "DSH session events require JSON data");
    } }, prompt },
  };
  const host = new DshHost(ctx, root, root);
  return { host, restart: () => new DshHost({ on() {} }, root, root),
    event: (type: string, data: unknown) => handlers.get("session/event")!({ id: "worker" }, { type, data }),
    start: (onCreated = async (_id: string) => {}) => host.start(
      { kind: "local", workspaceId: "fixture", path: root, name: "fixture" },
      { provider: "fixture", model: "fixture", name: "fixture", workspaceId: "fixture", path: root },
      "Read fixture", "request-1", onCreated),
  };
}

test("rejected prompt is failed, remains failed after restart and ignores later unrelated turns", async t => {
  const error = Object.assign(new Error("prompt rejected"), { isDSHRemoteError: true,
    code: "session/agent-busy", details: { reason: "TypeError: missing image data" } });
  const f = await fixture(t, async () => { throw error; });
  await assert.rejects(f.start(), /prompt rejected/);
  const result = await f.host.observe("worker");
  assert.equal(result.state, "failed");
  assert.match(result.error!, /session\/agent-busy.*missing image data/);
  f.event("assistant/message", { message: { content: [{ type: "text", text: "unrelated answer" }] } });
  assert.deepEqual(await f.host.observe("worker"), result);
  assert.deepEqual(await f.restart().observe("worker"), result);
});

test("worker is queued until admission succeeds", async t => {
  let accept!: () => void;
  const pending = new Promise<void>(resolve => { accept = resolve; });
  const f = await fixture(t, () => pending);
  let created!: () => void;
  const ready = new Promise<void>(resolve => { created = resolve; });
  const task = f.start(async () => { created(); });
  await ready;
  assert.equal((await f.host.observe("worker")).state, "queued");
  accept(); await task;
  assert.equal((await f.host.observe("worker")).state, "running");
});

test("cancelled handoff cannot leave a running worker", async t => {
  const f = await fixture(t, async () => { assert.fail("cancelled input must not be submitted"); });
  await assert.rejects(f.start(async () => { throw new Error("input changed"); }), /input changed/);
  assert.equal((await f.restart().observe("worker")).state, "failed");
});

test("fast completion during admission is not overwritten with running", async t => {
  const f = await fixture(t, async () => { f.event("turn/end", { reason: { kind: "completed" } }); });
  await f.start();
  assert.equal((await f.host.observe("worker")).state, "done");
  for (let attempt = 0; attempt < 50; attempt++) {
    if ((await f.restart().observe("worker")).state === "done") return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail("completed receipt was not persisted");
});
