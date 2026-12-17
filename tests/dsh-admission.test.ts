import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DshHost } from "../src/dsh.js";
import { handleDshRouteRequest } from "../src/index.js";

async function fixture(t: TestContext, prompt: () => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "prompt-admission-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const handlers = new Map<string, (...args: any[]) => void>();
  const ctx = { on(name: string, fn: (...args: any[]) => void) { handlers.set(name, fn); },
    agents: { get: () => ({model:{select(selection:unknown){assert.deepEqual(selection,JSON.parse(JSON.stringify(selection)),"DSH session events require JSON data");}}, ctx: { tools: { restrict() {} } } }) },
    llm: { resolveCallConfig: async () => ({ provider: "fixture", model: "fixture" }) },
    sessionController: { create: async () => ({ sessionId: "worker" }), agents: {}, prompt },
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

test("a reasoning-only final step clears intermediate tool narration from the receipt", async t => {
  const f = await fixture(t, async () => {});
  await f.start();
  f.event("assistant/message", {message:{content:[{type:"text",text:"Read rest."},{type:"tool-call"}]}});
  f.event("assistant/message", {message:{content:[{type:"reasoning",text:"private"}]}});
  f.event("turn/end", {reason:{kind:"completed"}});
  for (let attempt = 0; attempt < 50; attempt++) {
    if ((await f.restart().observe("worker")).state === "done") break;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  const receipt = await f.restart().observe("worker");
  assert.equal(receipt.state,"done");
  assert.equal(receipt.result,undefined);
});

test("delivery starts a fresh session under its project with an isolated working directory", async t => {
  const root=await mkdtemp(join(tmpdir(),"project-delivery-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const agent={model:{select(){}},ctx:{tools:{restrict(){},guard(){}}}};
  let workingPath="",submitted=false;
  const ctx={on(){},agents:{get:()=>agent},llm:{resolveCallConfig:async()=>({provider:"test",model:"test"})},
    workingDirectory:{set:async(actual:unknown,path:string)=>{assert.equal(actual,agent);workingPath=path;}},
    sessionController:{create:async(request:{workspaceId:string;sessionId:string})=>{
      assert.equal(request.workspaceId,"original-project");assert.match(request.sessionId,/^session-/);return {sessionId:request.sessionId};
    },prompt:async()=>{assert.equal(workingPath,root);submitted=true;}}};
  const host=new DshHost(ctx,root,root);
  await host.start({kind:"local",workspaceId:"original-project",path:"/project",name:"Project"},
    {provider:"test",model:"test",name:"Project",workspaceId:"original-project",path:"/project"},
    "implement","delivery-request",async()=>{},false,false,"standard",[],{path:root,branch:"codex/work-example"},"amr-result");
  assert.equal(submitted,true);
});

test("current DSH route uses the admitted owner peer without repeating legacy authentication", async () => {
  let legacyCalls = 0, handled = 0;
  const req = {}, res = { writeHead() { assert.fail("owner peer must be accepted"); }, end() {} };
  const ctx = { connection: { admit() { legacyCalls++; throw Error("legacy admission must not run"); } } };
  await handleDshRouteRequest(ctx, req, res, { principal: { kind: "owner" } }, async (actualReq: unknown, actualRes: unknown) => {
    assert.equal(actualReq, req);
    assert.equal(actualRes, res);
    handled++;
  });
  assert.equal(legacyCalls, 0);
  assert.equal(handled, 1);
});

test("DSH route rejects non-owner peers and retains legacy admission for older hosts", async () => {
  let handled = 0;
  const response = () => ({ status: 0, body: "", writeHead(status: number) { this.status = status; }, end(body = "") { this.body = body; } });
  const nonOwner = response();
  await handleDshRouteRequest({ connection: { admit() { assert.fail("host peer must not be reauthenticated"); } } }, {}, nonOwner,
    { principal: { kind: "guest" } }, async () => { handled++; });
  assert.equal(nonOwner.status, 403);
  assert.equal(handled, 0);

  const rejected = response();
  await handleDshRouteRequest({ connection: { admit: () => ({ rejection: 401 }) } }, {}, rejected, undefined,
    async () => { handled++; });
  assert.equal(rejected.status, 401);
  assert.equal(rejected.body, "unauthorized");

  const accepted = response();
  await handleDshRouteRequest({ connection: { admit: () => ({ peer: { principal: { kind: "owner" } } }) } }, {}, accepted, undefined,
    async () => { handled++; });
  assert.equal(accepted.status, 0);
  assert.equal(handled, 1);
});
