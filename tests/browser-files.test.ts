import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { createHandler, type RequestAccess } from "../src/http.js";
import { emptyState } from "../src/store.js";
import type { Workbench } from "../src/workbench.js";
import type { ControllerConfiguration, WorkProject } from "../src/types.js";

const client = { "X-Hikwork-Client": "1" };
const target = { kind: "local" as const, workspaceId: "dsh-project", name: "设备回归", path: "/project" };
const catalog = { projects: [{ id: "platform-project", name: "平台项目" }], agents: [] };
const models = [{ provider: "dsh", id: "local-model", name: "本机模型" }];

async function fixture(t: TestContext, access?: RequestAccess) {
  const state = emptyState();
  state.account = { username: "local-owner", network: "legacy-network", status: "expired" };
  const legacyHandoff = {
    status: { phase: "standby", revision: 1 },
    start: async () => {},
  };
  let platformHandoff: typeof legacyHandoff | undefined;
  let memoryOwner: string | undefined;
  const w = {
    s: state,
    handoff: legacyHandoff,
    get platformHandoff() { return platformHandoff; },
    get memoryOwner() { return memoryOwner; },
    requireLogin() {},
    connectPlatform: async (_base: string, _token: string, _auth: string) => catalog,
    cloud: { base: "", catalog: async () => catalog },
    memory: { status: async () => ({ connected: false }) },
    host: { available: true, models: async () => models },
    localProjects: async () => [target],
    execute: async (_ids: string[]) => {},
    createProject: async (input: { id: string; target: typeof target }) => ({ id: input.id, target: input.target }),
    controller: {
      configure: async (input: ControllerConfiguration): Promise<WorkProject> => ({
        id: "controller", name: "主控", target, memory: "", policies: [], botMessages: [], createdAt: 1,
        assistant: { name: "主控", provider: input.provider, model: input.model, path: target.path, workspaceId: target.workspaceId },
      }),
      initialize: async () => {},
    },
    workerWaits: { isWaiting: () => false },
    workerModels: { issues: () => [] },
  };
  const server = createServer(createHandler(w as unknown as Workbench, resolve("."), access));
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise<void>(done => { server.closeAllConnections(); server.close(() => done()); }));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const request = (route: string, options?: RequestInit, prefix = "/amr-test-work/api/") => fetch(base + prefix + route, options);
  const get = (route: string) => request(route, { headers: client });
  const post = (route: string, body: unknown) => request(route, {
    method: "POST", headers: { ...client, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  return { request, get, post, w, connectHandoff: () => {
    platformHandoff = legacyHandoff;
    memoryOwner = "separate-platform-owner";
  } };
}

test("retired integration routes return 404 without handling JSON or binary payloads", async t => {
  const f = await fixture(t);
  for (const route of [
    "login", "logout", "sync", "pause", "history", "reply", "unbind", "chats/block", "messages/send",
    "controller/message-priority", "projects/associate", "projects/bot", "projects/unbind-bot", "bots/sync",
    "bots/cloud-sync", "bots/create", "office/list", "office/preview", "office/commit", "office/root", "files/download", "files/open",
    "cast/start", "cast/download-online",
  ]) {
    const response = await f.post(route, {});
    assert.equal(response.status, 404, route);
    assert.deepEqual(await response.json(), { error: "操作不存在" }, route);
  }
  for (const route of ["files/content?key=old", "files/preview?key=old", "bots/avatar?id=old", "cast/status", "cast/portable-status", "cast/portable-download"]) {
    const response = await f.get(route);
    assert.equal(response.status, 404, route);
    await response.json();
  }
  for (const route of ["files/upload?folder=old&name=old.png", "messages/send-file?chatId=old&name=old.png"]) {
    const response = await f.request(route, {
      method: "POST", headers: { ...client, "Content-Type": "image/png" }, body: new Uint8Array([0, 255, 42]),
    }, "/hikwork/api/");
    assert.equal(response.status, 404, route);
    await response.json();
  }
});

test("native Work routes retain DSH owner admission and the independent API marker", async t => {
  const f = await fixture(t, req => !req.headers.authorization ? 401 : req.headers.authorization !== "fixture-owner" ? 403 : undefined);
  assert.equal((await f.get("catalog")).status, 401);
  assert.equal((await f.request("catalog", { headers: { ...client, Authorization: "fixture-guest" } })).status, 403);
  assert.equal((await f.request("catalog", { headers: { Authorization: "fixture-owner" } })).status, 403);
  const response = await f.request("catalog", { headers: { ...client, Authorization: "fixture-owner", Host: "dsh.internal", Origin: "https://dsh.internal" } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { projects: [target], models });
  const standalone = await fixture(t);
  assert.equal((await standalone.request("catalog", { headers: { ...client, Origin: "https://outside.invalid" } })).status, 403);
});

test("native projects, todos and memory do not need an OA account", async t => {
  const f = await fixture(t);
  const id = "846119c8-4ca5-48c9-a795-4c393995d552";
  const input = { id, target, provider: "dsh", model: "local-model" };
  const created = await f.post("projects/create", input);
  assert.equal(created.status, 200);
  assert.deepEqual(await created.json(), { id, target });
  assert.equal((await f.post("projects/create", { ...input, chatIds: ["old-chat"] })).status, 400);
  assert.deepEqual(await (await f.post("execute", { ids: ["todo"] })).json(), { ok: true });
  assert.deepEqual(await (await f.get("memory/status")).json(), { connected: false });
  const nav = await (await f.get("navigation")).json();
  assert.deepEqual(nav.account, { username: "local-owner" });
  assert.equal("botAuthenticated" in nav, false);
  const state = await (await f.get("state")).json();
  assert.deepEqual(state.account, { username: "local-owner" });
  for (const field of ["bots", "botAuthenticated", "downloads", "replies", "replyActivity", "documentRoot", "workProgress", "controllerActivities", "backgroundActivity"])
    assert.equal(field in state, false, field);
});

test("controller configuration keeps native review and cannot reactivate old message processing", async t => {
  const f = await fixture(t);
  const configure = t.mock.method(f.w.controller, "configure");
  const review = { provider: "dsh", model: "local-model" };
  const retired = { provider: "retired", model: "old" };
  const response = await f.post("controller/configure", {
    ...review, enabled: true, intervalSeconds: 60, maxWorkers: 3, reviewConcurrency: 2, preferences: "",
    rules: [], autoReplyEnabled: true, messageConcurrency: 2, replyConcurrency: 2,
    workModels: { messages: retired, review, replies: retired },
  });
  assert.equal(response.status, 200, await response.text());
  assert.deepEqual(configure.mock.calls[0]?.arguments[0], {
    ...review, enabled: true, intervalSeconds: 60, maxWorkers: 3, reviewConcurrency: 2, preferences: "",
    rules: [], autoReplyEnabled: false, workModels: { review },
  });
});

test("controller handoff is scoped to an independently connected platform identity", async t => {
  const f = await fixture(t);
  const start = t.mock.method(f.w.handoff, "start");
  assert.equal("handoff" in await (await f.get("state")).json(), false);
  const disconnected = await f.post("controller/start", {});
  assert.equal(disconnected.status, 409);
  assert.deepEqual(await disconnected.json(), { error: "当前工作台未连接主控协调服务" });
  assert.equal(start.mock.callCount(), 0);
  f.connectHandoff();
  assert.deepEqual((await (await f.get("state")).json()).handoff, f.w.handoff.status);
  const response = await f.post("controller/start", {});
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), f.w.handoff.status);
  assert.equal(start.mock.callCount(), 1);
});

test("platform connection accepts only explicit base/token/auth; local DSH owner is not forwarded", async t => {
  const f = await fixture(t);
  const base = "https://platform.invalid";
  const connect = t.mock.method(f.w, "connectPlatform", async () => { f.w.cloud.base = base; return catalog; });
  const input = { base, token: "platform-test-token", auth: "cookie" };
  assert.equal((await f.post("cloud/connect", { ...input, username: "local-owner" })).status, 400);
  assert.equal(connect.mock.callCount(), 0);
  const response = await f.post("cloud/connect", input);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), catalog);
  assert.deepEqual(connect.mock.calls[0]?.arguments, [base, input.token, input.auth]);
  assert.deepEqual(await (await f.get("cloud/catalog")).json(), catalog);
});
