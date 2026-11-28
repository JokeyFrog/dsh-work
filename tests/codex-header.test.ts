import assert from "node:assert/strict";
import test from "node:test";
import { CodexTerminals } from "../src/codex-terminals.js";
import { codexHeaderProjection } from "../src/codex-header.js";

test("only listed PTYs can be stopped, including a child PTY found on a later page", async () => {
  const calls: string[] = [];
  let itemId = "child-job";
  const terminals = new CodexTerminals(async (method, params: any) => {
    calls.push(method);
    assert.equal(params.threadId, "child");
    if (method.endsWith("/terminate")) return { terminated: true };
    return params.cursor === "next"
      ? { data: [{ itemId, processId: "42", osPid: 9200 }], nextCursor: null }
      : { data: [], nextCursor: "next" };
  });
  terminals.accept({ method: "item/started", params: { threadId: "child", item: { id: "child-job", type: "commandExecution",
    source: "unifiedExecStartup", command: "build", cwd: "/project", processId: "42" } } });
  terminals.accept({ method: "item/commandExecution/outputDelta", params: { threadId: "child", itemId: "child-job", delta: "x".repeat(64 * 1024) } });
  const { rows } = await terminals.list();
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.pid, 9200);
  assert.equal(rows[0]!.gap, true);
  // A later command may have the same process id. The original stop button belongs to the original item.
  itemId = "next-job";
  assert.equal(await terminals.stop(rows[0]!.id), false);
  assert.ok(!calls.some(method => method.endsWith("/terminate")));
  assert.deepEqual((await terminals.list()).rows, []);
});

test("CLI without the roster RPC leaves native jobs available and stops probing", async () => {
  let calls = 0;
  const terminals = new CodexTerminals(async () => { calls++; throw Object.assign(Error(), { code: -32601 }); });
  const event = { method: "item/started", params: { threadId: "root", item: { id: "cmd", source: "unifiedExecStartup", processId: "43" } } };
  terminals.accept(event);
  assert.deepEqual(await terminals.list(), { rows: [], watching: false });
  terminals.accept(event);
  assert.deepEqual(await terminals.list(), { rows: [], watching: false });
  assert.equal(calls, 1);
});

test("legacy child records replay once and unfinished children disconnect independently of completed children", () => {
  const records = ["one", "two"].map(id => ({ type: "plugin:amr-codex/subagent", time: 1, data: { event: {
    method: "turn/started", params: { threadId: id },
  } } }));
  const terminal = { type: "plugin:amr-codex/subagent", time: 2, data: { event: {
    method: "turn/completed", params: { threadId: "one", turn: { status: "completed" } },
  } } };
  const header = [...records, ...records, terminal, { type: "plugin:amr-codex/disconnected" }]
    .reduce(codexHeaderProjection.apply, codexHeaderProjection.init());
  assert.deepEqual(header.children.map(c => [c.id, c.status]), [["one", "completed"], ["two", "offline"]]);
});

test("simultaneous stop confirmations from two windows send one Codex terminate request", async () => {
  let requests = 0;
  const terminals = new CodexTerminals(async method => {
    if (method.endsWith("/list")) return { data: [{itemId:"cmd",processId:"42"}] };
    requests++;
    return { terminated: true };
  });
  terminals.accept({ method:"item/started", params:{threadId:"thread", item:{type:"commandExecution",source:"unifiedExecStartup",id:"cmd",processId:"42"}} });
  const { rows } = await terminals.list();
  const id = rows[0]!.id;
  assert.deepEqual(await Promise.all([terminals.stop(id),terminals.stop(id)]), [true,true]);
  assert.equal(await terminals.stop(id),true);
  assert.equal(requests,1);
});
