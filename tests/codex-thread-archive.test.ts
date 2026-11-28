import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { DshCodexBridge } from "../src/dsh-codex-bridge.js";
import { setThreadArchived } from "../src/codex-thread-archive.js";

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "dsh-codex-archive-"));
  const folder = join(root, "codex-threads");
  await mkdir(folder);
  t.after(() => rm(root, { recursive: true, force: true }));
  const calls: [string, string, boolean][] = [];
  const sessions = new Map<string, { id: string; header: { id: string; createdAt: number } }>();
  const handlers = new Map<string, Function>();
  const archived = new Set<string>();
  const ctx = {
    on: (event: string, fn: Function) => handlers.set(event, fn),
    workspaceRegistry: { get archivedSessionIds() { return [...archived]; } },
    sessionPersistence: { stat: async (id: string) => sessions.get(id) },
  };
  const runner = {
    dispose() {},
    async setArchived(_root: string, key: string, thread: string, value: boolean) { calls.push([key, thread, value]); },
  };
  const mount = () => new DshCodexBridge(ctx, root, undefined, runner as any);
  async function map(id: string, createdAt = 1) {
    sessions.set(id, { id, header: { id, createdAt } });
    await writeFile(join(folder, id + ".json"), JSON.stringify({ sessionId: id, threadId: id + "-native", nativeCursor: 2, sessionCreatedAt: 1 }));
  }
  function publish() { handlers.get("domain/changed")!({ domain: "workspace", table: "", operation: "put", value: { archivedSessionIds: [...archived] } }); }
  async function archive(id: string) {
    archived.add(id);
    publish();
    await handlers.get("workspace/session-archived")!({ sessionId: id });
  }
  async function until(check: () => boolean | Promise<boolean>) {
    const end = Date.now() + 3000;
    while (!await check()) {
      assert.ok(Date.now() < end, "archive reconciliation timed out");
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  }
  async function state(id: string) { return JSON.parse(await readFile(join(folder, id + ".json"), "utf8")).archiveState; }
  return { handlers, archived, runner, mount, map, publish, archive, until, state, calls };
}

test("DSH archives only its own mapped session after the whole-conversation archive and restores it after a committed unarchive", async t => {
  const f = await fixture(t);
  await f.map("work"); await f.map("neighbor"); await f.map("reused", 2);
  const bridge = f.mount();
  try {
    f.handlers.get("agent/status")!({ agent: { id: "work" }, status: "idle" });
    await f.archive("reused");
    await f.archive("dsh-only");
    assert.deepEqual(f.calls, []);
    await f.archive("work"); await f.archive("work");
    assert.deepEqual(f.calls, [["work:1", "work-native", true]]);
    // A vetoed DSH unarchive never publishes a new durable archive list.
    await f.handlers.get("workspace/session-unarchiving")?.({ sessionId: "work" });
    assert.equal(await f.state("work"), "archived");
    f.archived.delete("work"); f.publish();
    await f.until(async () => (await f.state("work")) === undefined);
    assert.deepEqual(f.calls, [["work:1", "work-native", true], ["work:1", "work-native", false]]);
  } finally { await bridge.dispose(); }
});

test("restart recovers a failed Codex archive and an unarchive committed while DSH's plugin was offline", async t => {
  const f = await fixture(t);
  await f.map("work");
  const real = f.runner.setArchived;
  f.runner.setArchived = async () => { throw Error("CLI unavailable"); };
  let bridge = f.mount();
  try {
    await f.archive("work");
    assert.equal(await f.state("work"), "pending");
    await bridge.dispose();
    f.runner.setArchived = real;
    bridge = f.mount();
    await f.until(async () => (await f.state("work")) === "archived");
    await bridge.dispose();
    f.archived.clear();
    bridge = f.mount();
    await f.until(async () => (await f.state("work")) === undefined);
    assert.deepEqual(f.calls, [["work:1", "work-native", true], ["work:1", "work-native", false]]);
  } finally { await bridge.dispose(); }
});

test("a DSH restore committed while its native archive is in flight wins in write order", async t => {
  const f = await fixture(t);
  await f.map("work");
  const real = f.runner.setArchived;
  let resume!: () => void;
  const hold = new Promise<void>(resolve => { resume = resolve; });
  f.runner.setArchived = async (...args) => {
    await real(...args);
    if (args[3]) await hold;
  };
  const bridge = f.mount();
  try {
    const archiving = f.archive("work");
    await f.until(() => f.calls.length === 1);
    f.archived.delete("work");
    f.publish();
    resume();
    await archiving;
    await f.until(async () => (await f.state("work")) === undefined);
    assert.deepEqual(f.calls, [["work:1", "work-native", true], ["work:1", "work-native", false]]);
  } finally { resume(); await bridge.dispose(); }
});

test("Codex verifies native thread identity and checks duplicate archive receipts against the requested list", async () => {
  const calls: string[] = [];
  let provider = "other", duplicate = false;
  const request = async (method: string, params: Record<string, unknown>) => {
    calls.push(method);
    if (method === "thread/read") return { thread: { id: "owned", modelProvider: provider, cwd: "/project" } };
    if (method === "thread/archive") throw Error("archive request failed");
    assert.equal(method, "thread/list");
    assert.equal(params.archived, true);
    assert.deepEqual(params.modelProviders, ["amr_dsh"]);
    if (!params.cursor) return { data: [{ id: "neighbor" }], nextCursor: "next" };
    return { data: duplicate ? [{ id: "owned" }] : [], nextCursor: null };
  };
  await assert.rejects(setThreadArchived(request, "owned", true), /不匹配/);
  assert.deepEqual(calls, ["thread/read"]);
  provider = "amr_dsh";
  await assert.rejects(setThreadArchived(request, "different", true), /不匹配/);
  await assert.rejects(setThreadArchived(request, "owned", true), /archive request failed/);
  duplicate = true;
  await setThreadArchived(request, "owned", true);
  assert.deepEqual(calls.slice(-4), ["thread/read", "thread/archive", "thread/list", "thread/list"]);
});
