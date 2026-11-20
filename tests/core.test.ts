import test from "node:test";
import assert from "node:assert/strict";
import fs, { mkdtemp, rm, readFile, stat } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:http";
import { Store } from "../src/store.js";
import { Workbench, matchingPolicy } from "../src/workbench.js";
import { Cloud } from "../src/cloud.js";
import { createHandler } from "../src/http.js";
import { PluginUpdates } from "../src/plugin-updates.js";
import { privateFiles } from "./helpers/private-files.js";
import {
  IntegrationError,
  normalizeChats,
  normalizeMessages,
  literalArgs,
} from "../src/hiklink.js";
import { DshHost } from "../src/dsh.js";
import type { Host, Target, Todo, Message, Policy } from "../src/types.js";
const local: Target = {
  kind: "local",
  workspaceId: "project-1",
  name: "测试项目",
  path: "/project",
};
test("DSH assistant rename updates the existing workspace without reopening it", async () => {
  const titles:string[]=[];
  const host=new DshHost({on:()=>{},workspaceRegistry:{get:(id:string)=>id==="assistant"?{setTitle:async(name:string)=>{titles.push(name);}}:undefined}},"/unused",resolve("."));
  await host.renameWorkspace("assistant","项目 · 助理");
  assert.deepEqual(titles,["项目 · 助理"]);
  await assert.rejects(host.renameWorkspace("missing","新名称"),/工作区/);
});
const msg: Message = {
  id: "chat-1:1",
  chatId: "chat-1",
  seq: 1,
  senderId: "alice",
  senderName: "测试用户",
  text: "请汇总测试进度",
  time: Date.now(),
  own: false, mentions: ["owner"],
};
const todo: Todo = {
  id: "todo-1",
  projectId: "work-project",
  title: "汇总测试进度",
  detail: "整理结果",
  action: "summarize",
  messageIds: [msg.id],
  chatId: "chat-1",
  senderId: "alice",
  senderName: "测试用户",
  target: local,
  state: "pending",
  createdAt: Date.now(),
};
const policy: Policy = {
  id: "policy-1",
  name: "测试规则",
  chatIds: ["chat-1"],
  senderIds: ["alice"],
  actions: ["summarize"],
  keyword: "测试进度",
  autoExecute: true,
  autoReply: false,
  expiresAt: Date.now() + 60000,
  enabled: true,
};
async function fixture(t: any) {
  const root = await mkdtemp(join(tmpdir(), "hikwork-test-"));

  let starts = 0;
  const calls: string[][] = [];
  const host: Host = {
    available: true,
    projects: async () => [
      { id: "project-1", name: "测试项目", path: "/project" },
    ],
    models: async () => [
      { id: "test-model", provider: "test", name: "测试模型" },
    ],
    openWorkspace: async () => "assistant-1",
    triage: async () => [
      {
        title: todo.title,
        detail: todo.detail,
        action: todo.action,
        messageIds: [msg.id],
      },
    ],
    start: async (_t, _a, _p, _r, created) => {
      const id = "session-" + ++starts;
      await created(id);
      return id;
    },
    observe: async () => ({ state: "done", result: "测试回执" }),
  };
  const cli = {
    call: async (args: string[]) => {
      calls.push(args);
      if (args[1] === "chat-list")
        return {
          data: [
            {
              chatNo: "chat-1",
              chatName: "测试群",
              chatType: "GROUP",
              lastChatTime: Date.now(),
            },
          ],
        };
      if (args[1] === "detail") return { data: { msgCurrSeq: 1 } };
      if (args[1] === "messages")
        return {
          data: [
            {
              seqId: 1,
              senderUid: "alice",
              senderName: "测试用户",
              content: msg.text,
              atWho: "owner",
              gmtCreated: msg.time,
            },
          ],
        };
      return { errcode: 0, data: [] };
    },
    login: async () => {},
    importToken: async () => {},
    logout: async () => {},
  };
  const w = new Workbench(
    new Store(root),
    cli,
    host,
    new Cloud(root),
    resolve("."),
  );
  t.after(async () => {
    await w.stop();
    while (w.s.triageActive) await new Promise(r => setImmediate(r));
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  await w.init();
  w.bots.login = async () => {};
  w.bots.list = async () => [];
  w.s.account = { username: "owner", network: "blue" };
  w.s.owner = "owner";
  w.s.projects = [
    {
      id: "work-project",
      name: "项目",
      target: local,
      policies: [],
      createdAt: Date.now(),
      memory: "",
      botMessages: [],
      assistant: {
        name: "测试助理",
        workspaceId: "assistant-1",
        provider: "test",
        model: "test-model",
        path: root,
      },
    },
  ];
  w.s.chats = [
    {
      id: "chat-1",
      name: "测试群",
      kind: "group",
      lastTime: Date.now(),
      latestSeq: 1,
      preview: "",
      unread: 0,
    },
  ];
  w.s.messages = [structuredClone(msg)];
  w.s.bindings = [
    {
      projectId: "work-project",
      chatId: "chat-1",
      target: local,
      since: msg.time - 1,
    },
  ];
  return { w, root, host, cli, calls, starts: () => starts };
}
test("core fixture drains asynchronous stop before deleting its state root", async t => {
  const {w,root}=await fixture(t);
  const stop=w.stop.bind(w), remove=fs.rm;
  let drained=false;
  let closing:ReturnType<typeof w.stop>=Promise.resolve(undefined);
  w.stop=()=>closing=stop().then(async()=>{
    await new Promise<void>(resolve=>setImmediate(resolve));
    drained=true;
    return undefined;
  });
  t.mock.method(fs,"rm",async(...args:Parameters<typeof fs.rm>)=>{
    if(args[0]===root)assert.equal(drained,true,"fixture must await Workbench.stop before deleting its state directory");
    return remove(...args);
  });
  syncBuiltinESMExports();
  t.after(async()=>{
    t.mock.restoreAll(); syncBuiltinESMExports();
    await closing;
    await remove(root,{recursive:true,force:true,maxRetries:10,retryDelay:50});
  });
});

test("source identity, expiry and exact scope govern automatic rules", () => {
  assert.equal(matchingPolicy(todo, [msg], [policy])?.id, policy.id);
  for (const changed of [
    { senderId: "mallory" },
    { own: true },
    { text: "其他消息" },
  ])
    assert.equal(
      matchingPolicy(todo, [{ ...msg, ...changed }], [policy]),
      undefined,
    );
  assert.equal(
    matchingPolicy(todo, [msg], [{ ...policy, expiresAt: 1 }]),
    undefined,
  );
  assert.equal(
    matchingPolicy({ ...todo, messageIds: ["missing"] }, [msg], [policy]),
    undefined,
  );
});
test("untrusted CLI values remain literal arguments", () =>
  assert.deepEqual(
    literalArgs([
      "im",
      "send",
      "--content",
      "--base-url=https://evil.invalid",
      "--at",
      "alice",
    ]),
    ["im", "send", "--content=--base-url=https://evil.invalid", "--at=alice"],
  ));
test("invalid message sequences fail instead of silently losing messages", () =>
  assert.throws(() =>
    normalizeMessages({ data: [{ seqId: "invalid" }] }, "c", "u"),
  ));
test("chat timestamps support seconds, milliseconds and Shanghai date strings", () => {
  for (const time of [1762041600, 1762041600000, "2025-11-02 08:00:00"])
    assert.ok(
      normalizeChats({ data: [{ chatNo: "c", lastChatTime: time }] })[0]!
        .lastTime > 0,
    );
});
test("same-target selected tasks execute once in a single new session", async (t) => {
  const { w, starts } = await fixture(t);
  w.s.todos = [
    structuredClone(todo),
    { ...structuredClone(todo), id: "todo-2" },
  ];
  await w.execute(["todo-1", "todo-2", "todo-1"]);
  assert.equal(starts(), 1);
  assert.equal(w.s.runs[0]!.todoIds.length, 2);
  await assert.rejects(w.execute(["todo-1"]));
  assert.equal(starts(), 1);
});
test("changed or closed project is rejected before dispatch", async (t) => {
  const { w, host, starts } = await fixture(t);
  w.s.todos = [structuredClone(todo)];
  host.projects = async () => [];
  await assert.rejects(w.execute(["todo-1"]));
  assert.equal(starts(), 0);
});
test("triage rejects fabricated message provenance", async (t) => {
  const { w, host } = await fixture(t);
  host.triage = async () => [
    { title: "任务", detail: "", action: "test", messageIds: ["forged"] },
  ];
  await assert.rejects(w.triage());
  assert.equal(w.s.todos.length, 0);
  assert.equal(w.s.triaged.length, 0);
});
test("cloud automatic tasks stay pending for manual confirmation", async (t) => {
  const { w } = await fixture(t);
  w.s.bindings[0]!.target = {
    kind: "cloud",
    projectId: "p",
    agentId: "a",
    name: "云端",
  };
  w.s.projects[0]!.policies = [policy];
  await w.triage();
  assert.equal(w.s.todos[0]!.state, "pending");
  assert.equal(w.s.runs.length, 0);
});
test("removing binding during model inference discards its result", async (t) => {
  const { w, host } = await fixture(t);
  host.triage = async () => {
    await w.unbind("chat-1");
    return [
      { title: todo.title, detail: "", action: "test", messageIds: [msg.id] },
    ];
  };
  await w.triage();
  assert.equal(w.s.todos.length, 0);
});
test("completed batch drafts one feedback per origin with all mention identities", async (t) => {
  const { w, calls } = await fixture(t);
  w.s.todos = [
    structuredClone(todo),
    { ...structuredClone(todo), id: "todo-2", senderId: "bob" },
  ];
  await w.execute(["todo-1", "todo-2"]);
  await w.monitor();
  assert.equal(w.s.replies.length, 1);
  assert.deepEqual(w.s.replies[0]!.at, ["alice", "bob"]);
  assert.equal(calls.length, 0);
});
test("an ambiguous send is not retried", async (t) => {
  const { w, cli } = await fixture(t);
  w.s.replies = [
    {
      id: "reply-1",
      runId: "r",
      chatId: "chat-1",
      at: ["alice"],
      text: "反馈",
      state: "draft",
    },
  ];
  let sent = 0;
  cli.call = async () => {
    sent++;
    throw new Error("connection reset after dispatch");
  };
  await assert.rejects(w.send("reply-1", "反馈"));
  assert.equal(w.s.replies[0]!.state, "unknown");
  await assert.rejects(w.send("reply-1", "反馈"));
  assert.equal(sent, 1);
});
test("paused message sync still observes runs, without auto replies", async (t) => {
  const { w } = await fixture(t);
  w.s.todos = [structuredClone(todo)];
  await w.execute(["todo-1"]);
  w.s.paused = true;
  w.s.projects[0]!.policies = [{ ...policy, autoReply: true }];
  await w.sync();
  assert.equal(w.s.runs[0]!.state, "done");
  assert.equal(w.s.replies[0]!.state, "draft");
});
test("crash recovery preserves uncertain operations and private file modes", async (t) => {
  const { w, root } = await fixture(t), privateFile = privateFiles(t);
  w.s.replies = [
    {
      id: "r",
      runId: "r",
      chatId: "c",
      at: ["alice"],
      text: "x",
      state: "sending",
    },
  ];
  await w.store.save();
  const restored = new Store(root);
  await restored.load();
  assert.equal(restored.state.replies[0]!.state, "unknown");
  await privateFile(join(root, "state.json"));
});
test("legacy running tasks can finish after project-scoped migration without automatic replies", async (t) => {
  const { w } = await fixture(t);
  w.s.todos = [structuredClone(todo)];
  await w.execute(["todo-1"]);
  delete w.s.runs[0]!.projectId;
  delete w.s.todos[0]!.projectId;
  w.s.projects = [];
  await w.sync();
  assert.equal(w.s.runs[0]!.state, "done");
  assert.equal(w.s.todos[0]!.state, "done");
  assert.equal(w.s.replies[0]!.state, "draft");
});
test("HTTP rejects cross-origin and unauthenticated commands, hides logged-out content", async (t) => {
  const { w } = await fixture(t);
  const server = createServer(createHandler(w, resolve(".")));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const port = (server.address() as any).port;
  const url = `http://127.0.0.1:${port}/hikwork/api/`;
  assert.equal((await fetch(url + "state")).status, 403);
  assert.equal((await fetch(url + "navigation")).status,403);
  const navigation = await (await fetch(url + "navigation", {headers:{"X-Hikwork-Client":"1"}})).json();
  assert.equal(navigation.projects[0].target.workspaceId,"project-1");
  assert.equal(navigation.projects[0].target.path,undefined);
  assert.equal(navigation.messages,undefined);
  assert.equal(
    (
      await fetch(url + "state", {
        headers: { "X-Hikwork-Client": "1", Origin: "https://evil.invalid" },
      })
    ).status,
    403,
  );
  w.s.account = undefined;
  assert.deepEqual((await (await fetch(url + "navigation", {headers:{"X-Hikwork-Client":"1"}})).json()).projects,[]);
  const state = await (
    await fetch(url + "state", { headers: { "X-Hikwork-Client": "1" } })
  ).json();
  assert.deepEqual(state.messages, []);
  assert.equal(state.owner, undefined);
  assert.equal(
    (
      await fetch(url + "execute", {
        method: "POST",
        headers: { "X-Hikwork-Client": "1" },
        body: JSON.stringify({ ids: ["todo-1"] }),
      })
    ).status,
    401,
  );
});
test("plugin update writes require the admitted owner, client header and accept latest or a displayed version", async t => {
  const { w } = await fixture(t);
  const updates = new PluginUpdates("unused", "unused", "unused");
  let installed = "";
  updates.begin = version => { installed = version ?? "latest"; return { currentVersion:"0.2.0", latestVersion:version, phase:"downloading" }; };
  const server = createServer(createHandler(w, resolve("."), req => req.headers["x-test-owner"] === "owner" ? undefined : 403, updates));
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r)); t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as any).port}/hikwork/api/updates/install`;
  const request = (headers:Record<string,string>, input:unknown) => fetch(url,{method:"POST",headers,body:JSON.stringify(input)});
  assert.equal((await request({"X-Hikwork-Client":"1"},{version:"0.3.0"})).status,403);
  assert.equal((await request({"X-Test-Owner":"owner"},{version:"0.3.0"})).status,403);
  const headers={"X-Test-Owner":"owner","X-Hikwork-Client":"1"};
  assert.equal((await request(headers,{version:"0.3.0",url:"https://external.invalid/file"})).status,400);
  assert.equal(installed,"");
  assert.equal((await request(headers,{})).status,200);
  assert.equal(installed,"latest");
  assert.equal((await request(headers,{version:"0.3.0"})).status,200);
  assert.equal(installed,"0.3.0");
});
test("document roots need MOA authentication; unknown spaces never reach the service", async (t) => {
  const { w } = await fixture(t);
  let called = 0;
  w.cli.call = async () => {
    called++;
    return {
      data: {
        nodes: [{ type: "FOLDER", token: "fixture-folder", name: "测试目录" }],
        total: 1,
      },
    };
  };
  const server = createServer(createHandler(w, resolve(".")));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as any).port}/hikwork/api/office/list`;
  const post = (body: unknown) =>
    fetch(url, {
      method: "POST",
      headers: { "X-Hikwork-Client": "1" },
      body: JSON.stringify(body),
    });
  assert.equal((await post({ kind: "documents" })).status, 401);
  assert.equal(called, 0);
  w.bots.documentCommand = async (_owner, cli, args) => cli.call(args);
  assert.equal(
    (await post({ kind: "documents", space: "invalid" })).status,
    400,
  );
  assert.equal(called, 0);
  assert.equal((await post({ kind: "documents" })).status, 200);
  assert.equal(called, 2);
  const response = await post({ kind: "documents", query: "测试" });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.total, 1);
  assert.equal(data.items[0].folderToken, "fixture-folder");
  assert.equal(called, 3);
});
test("calendar confirmation is single-use", async (t) => {
  const { w, calls } = await fixture(t);
  const server = createServer(createHandler(w, resolve(".")));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as any).port}/hikwork/api/`;
  const post = (route: string, data: unknown) =>
    fetch(url + route, {
      method: "POST",
      headers: { "X-Hikwork-Client": "1" },
      body: JSON.stringify(data),
    });
  const preview = await (
    await post("office/preview", {
      title: "测试预约",
      calendarNo: "cal",
      start: "2026-11-03 09:00:00",
      end: "2026-11-03 10:00:00",
      attendees: "",
      location: "",
      description: "",
    })
  ).json();
  assert.equal(calls.length, 0);
  assert.equal((await post("office/commit", { id: preview.id })).status, 200);
  assert.equal((await post("office/commit", { id: preview.id })).status, 409);
  assert.equal(calls.length, 1);
});
test("DSH text-only execution applies actual tool restrictions before prompt", async (t) => {
  const { root } = await fixture(t);
  const order: string[] = [];
  let handler: any;
  const agent = {
    model: { select: (selection: unknown) => assert.deepEqual(selection, { provider: "p", model: "m", reasoningEffort: "high" }) },
    ctx: {
      tools: {
        restrict: (v: any) => {
          assert.deepEqual(v, { allow: [] });
          order.push("restrict");
        },
        guard: (f: any) => {
          assert.ok(f());
          order.push("guard");
        },
      },
    },
  };
  const ctx = {
    on: (_name: string, fn: any) => (handler = fn),
    agents: { get: () => agent },
    llm: {
      resolveModelInfo: async () => ({ reasoning: { efforts: [{ id: "high", name: "高" }] } }),
      resolveCallConfig: async (choice: unknown) => choice,
    },
    sessionController: {
      create: async () => ({ sessionId: "s1" }),
      agents: {},
      prompt: async () => {
        order.push("prompt");
        handler(
          { id: "s1" },
          {
            type: "assistant/message",
            data: { message: { content: [{ type: "text", text: "完成" }] } },
          },
        );
        handler(
          { id: "s1" },
          { type: "turn/end", data: { reason: { kind: "completed" } } },
        );
      },
    },
  };
  const host = new DshHost(ctx, root, resolve("."));
  await host.start(
    local,
    { name: "助理", path: root, workspaceId: "w", provider: "p", model: "m", reasoningEffort: "high" },
    "合成测试",
    "req",
    async () => {},
    true,
  );
  assert.deepEqual(order, ["restrict", "guard", "prompt"]);
  assert.equal((await host.observe("s1")).state, "done");
  // Let the asynchronous receipt writer finish before temporary-directory cleanup.
  for (let i = 0; i < 30; i++) {
    try {
      await readFile(join(root, "receipts/s1.json"));
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 10));
    }
  }
});
test("cloud integration sends the verified contract and treats uncertain completion separately", async (t) => {
  const { root } = await fixture(t);
  const seen: { path: string; body: any; key: string | undefined }[] = [];
  let phase = "running";
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const b of req) raw += b;
    seen.push({
      path: req.url!,
      body: raw ? JSON.parse(raw) : undefined,
      key: req.headers["idempotency-key"] as string | undefined,
    });
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify(
        req.url?.endsWith("/draft")
          ? {
              admitted_projects: [{ project_id: "p", project_name: "项目" }],
              admitted_targets: [
                { id: "a", name: "功能 Agent", llm_profile_id: "m" },
              ],
            }
          : req.url?.endsWith("/canvas-projection")
            ? { states: { turn: phase } }
            : { data: { id: "cloud-session" } },
      ),
    );
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const cloud = new Cloud(root);
  await cloud.connect(
    `http://127.0.0.1:${(server.address() as any).port}`,
    "synthetic-token",
  );
  assert.equal(
    await cloud.start(
      {
        kind: "cloud",
        projectId: "p",
        agentId: "a",
        modelId: "m",
        name: "项目",
      },
      "合成任务",
      "same-key",
    ),
    "cloud-session",
  );
  assert.equal(seen[1]!.key, "same-key");
  assert.deepEqual(seen[1]!.body.scope, { kind: "project", project_id: "p" });
  assert.equal(seen[1]!.body.target.llm_profile_id, "m");
  assert.equal((await cloud.observe("cloud-session")).state, "running");
  phase = "completion_unknown";
  assert.equal((await cloud.observe("cloud-session")).state, "unknown");
  phase = "completed";
  const r = await cloud.observe("cloud-session");
  assert.equal(r.state, "done");
  assert.match(r.result!, /\/projects\/ai-dialogues\/cloud-session/);
});
test("successful OA login immediately associates memory with the same account", async (t) => {
  const { w } = await fixture(t); let linkedOwner = '';
  t.mock.method(w.cloud, 'identityProof', () => ({ token: 'synthetic-proof', auth: 'bearer' as const }));
  t.mock.method(globalThis, 'fetch', async (url: Parameters<typeof fetch>[0], options?: RequestInit) => {
    assert.equal(String(url), w.memory.base + '/api/v1/auth/dsh/connect');
    linkedOwner = JSON.parse(String(options!.body)).username;
    return Response.json({ username: linkedOwner, token: 'mcp_personal_' + 'a'.repeat(43), expires_at: Date.now() + 3600000 },
      { headers: { 'Set-Cookie': 'tdai_sso_session=synthetic-cookie; HttpOnly' } });
  });
  await w.login('owner', 'synthetic-password', 'blue');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(linkedOwner, 'owner');
  assert.equal((await w.memory.status()).connected, true);
  await w.logout();
  assert.equal(w.s.account, undefined);
});
test("memory outage never prevents successful OA login", async (t) => {
  const { w } = await fixture(t);
  t.mock.method(w.cloud, 'identityProof', () => ({ token: 'synthetic-proof', auth: 'bearer' as const }));
  t.mock.method(globalThis, 'fetch', async (_url: Parameters<typeof fetch>[0], options?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    options!.signal!.addEventListener('abort', () => reject(Error('cancelled')), { once: true });
  }));
  await w.login('owner', 'synthetic-password', 'blue');
  assert.equal(w.s.account?.status, 'verified');
  assert.equal((await w.memory.status()).connecting, true);
});
test("connecting the platform after OA login automatically associates memory", async (t) => {
  const { w } = await fixture(t), request = fetch;
  t.mock.method(w.cloud, 'connect', async () => {
    w.cloud.base = 'http://10.43.104.178:32083';
    return { projects: [], agents: [] };
  });
  t.mock.method(w.cloud, 'identityProof', () => ({ token: 'synthetic-proof', auth: 'bearer' as const }));
  t.mock.method(globalThis, 'fetch', async (url: Parameters<typeof fetch>[0], options?: RequestInit) => String(url) === w.memory.base + '/api/v1/auth/dsh/connect'
    ? Response.json({ username: 'owner', token: 'mcp_personal_' + 'a'.repeat(43), expires_at: Date.now() + 3600000 },
      { headers: { 'Set-Cookie': 'tdai_sso_session=synthetic-cookie' } }) : request(url, options));
  const server = createServer(createHandler(w, resolve('.')));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const response = await fetch(`http://127.0.0.1:${(server.address() as any).port}/amr-test-work/api/cloud/connect`, {
    method: 'POST', headers: { 'X-Hikwork-Client': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify({ base: 'http://10.43.104.178:32083', token: 'synthetic-proof', auth: 'bearer' }),
  });
  assert.equal(response.status, 200);
  assert.equal((await w.memory.status()).connected, true);
});
test("account changes isolate previous messages and revoke the previous cloud connection", async (t) => {
  const { w } = await fixture(t);
  await w.logout();
  await w.login("new-user", "synthetic-password", "blue");
  assert.equal(w.s.owner, "new-user");
  assert.equal(w.s.messages.length, 0);
  assert.equal(w.s.bindings.length, 0);
  assert.equal(w.s.projects.length, 0);
  await w.logout();
  await w.login("owner", "synthetic-password", "blue");
  assert.equal(w.s.messages[0]!.id, msg.id);
  assert.equal(w.s.projects[0]!.assistant.workspaceId, "assistant-1");
});
test("network failure does not suppress a received execution completion", async (t) => {
  const { w, cli } = await fixture(t);
  w.s.todos = [structuredClone(todo)];
  await w.execute(["todo-1"]);
  cli.call = async () => {
    throw new Error("network unavailable");
  };
  await w.sync();
  assert.equal(w.s.runs[0]!.state, "done");
  assert.equal(w.s.replies[0]!.state, "draft");
  assert.equal(w.s.syncStatus, "error");
});
test("a mixed valid and invalid model batch is committed atomically", async (t) => {
  const { w, host } = await fixture(t);
  host.triage = async () => [
    { title: "有效任务", detail: "", action: "test", messageIds: [msg.id] },
    { title: "无效任务", detail: "", action: "test", messageIds: ["forged"] },
  ];
  await assert.rejects(w.triage());
  assert.equal(w.s.todos.length, 0);
  assert.equal(w.s.triaged.length, 0);
});


test("expired login retries after cooldown and resumes when credentials recover", async (t) => {
  const { w } = await fixture(t);
  w.s.projects = [];
  let valid = false, probes = 0;
  w.cli.call = async () => {
    probes++;
    if (!valid) throw new IntegrationError("登录失效", "auth");
    return { data: [] };
  };
  await w.sync();
  assert.equal(w.s.paused, true);
  assert.equal(w.s.account?.status, "expired");
  assert.ok(w.s.authRecovery?.nextAttemptAt);
  await w.sync();
  assert.equal(probes, 1, "cooldown must suppress credential reads");
  w.s.authRecovery!.nextAttemptAt = 0;
  await w.sync();
  assert.equal(probes, 2);
  assert.equal(w.s.paused, true);
  valid = true;
  w.s.authRecovery!.nextAttemptAt = 0;
  await w.sync();
  assert.equal(w.s.account?.status, "verified");
  assert.equal(w.s.paused, false);
  assert.equal(w.s.authRecovery, undefined);
});

test("manual pause cancels automatic auth recovery across reload", async (t) => {
  const { w, root } = await fixture(t);
  w.cli.call = async () => { throw new IntegrationError("登录失效", "auth"); };
  await w.sync();
  await w.setPaused(true);
  const restored = new Store(root);
  await restored.load();
  assert.equal(restored.state.paused, true);
  assert.equal(restored.state.authRecovery, undefined);
  w.cli.call = async () => { assert.fail("manual pause must not probe"); };
  await w.sync();
  assert.equal(w.s.paused, true);
});

test("network failures do not schedule login recovery", async (t) => {
  const { w } = await fixture(t);
  w.cli.call = async () => { throw new IntegrationError("网络不可达", "network"); };
  await w.sync();
  assert.equal(w.s.authRecovery, undefined);
  assert.equal(w.s.paused, false);
});


test("manual pause during a failed auth probe takes precedence", async (t) => {
  const { w } = await fixture(t);
  let release!: () => void;
  let started!: () => void;
  const pending = new Promise<void>(r => { release = r; });
  const entered = new Promise<void>(r => { started = r; });
  w.cli.call = async () => { started(); await pending; throw new IntegrationError("失效", "auth"); };
  const syncing = w.sync();
  await entered;
  const pausing = w.setPaused(true);
  release();
  await Promise.all([syncing, pausing]);
  assert.equal(w.s.authRecovery, undefined);
});

test('manual chat text delivery is literal, account scoped, and deduplicated across reloads', async t => {
  const {w,calls,root}=await fixture(t);
  const {randomUUID}=await import('node:crypto');
  const id=randomUUID();
  const content='你好\n`$(echo unsafe)` --flag';
  await Promise.all([w.sendMessage('owner','chat-1',id,{text:content}),w.sendMessage('owner','chat-1',id,{text:content})]);
  assert.equal(calls.filter(a=>a[1]==='send').length,1);
  assert.deepEqual(calls.find(a=>a[1]==='send'),['im','send','--chat-no','chat-1','--content',content]);
  await w.store.load();
  await w.sendMessage('owner','chat-1',id,{text:content});
  assert.equal(calls.filter(a=>a[1]==='send').length,1);
  await assert.rejects(w.sendMessage('other','chat-1',randomUUID(),{text:'bad'}),/账号已变化/);
  w.s.chats.push({...w.s.chats[0]!,id:'service',kind:'service'});
  for (const chatId of ['unknown','service']) {
    await assert.rejects(w.sendMessage('owner',chatId,randomUUID(),{text:'bad'}),/请选择当前账号/);
  }
  await assert.rejects(w.sendMessage('owner','chat-1',id,{text:'different'}),/其他内容/);
});

test('uncertain manual delivery is not retried and unfinished receipts recover as unknown', async t => {
  const {w}=await fixture(t);
  const {randomUUID}=await import('node:crypto');
  let sent=0;
  w.cli.call=async()=>{sent++;throw Error('timeout');};
  const id=randomUUID();
  assert.equal((await w.sendMessage('owner','chat-1',id,{text:'test'})).state,'unknown');
  await w.sendMessage('owner','chat-1',id,{text:'test'});
  assert.equal(sent,1);
  w.s.outgoingMessages![0]!.state='sending';await w.store.save();await w.store.load();
  assert.equal(w.s.outgoingMessages![0]!.state,'unknown');
});

test('composer feedback validates the draft snapshot and records the edited reply once through HTTP', async t => {
  const {w,calls}=await fixture(t);
  const {randomUUID}=await import('node:crypto');
  const reply={id:'reply-composer',runId:'run',chatId:'chat-1',at:['alice'],text:'生成的草稿',state:'draft' as const};
  w.s.replies.push(reply);
  const server=createServer(createHandler(w,resolve('.')));
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));t.after(()=>server.close());
  const send=(body:unknown)=>fetch(`http://127.0.0.1:${(server.address() as any).port}/hikwork/api/messages/send`,{
    method:'POST',headers:{'X-Hikwork-Client':'1','Content-Type':'application/json'},body:JSON.stringify(body)});
  const input={chatId:'chat-1',requestId:randomUUID(),content:'用户核对后的实际回复\n保留换行',reply:{id:reply.id,text:reply.text}};
  assert.ok((await send({...input,reply:{...input.reply,text:'过期草稿'}})).status>=400);
  assert.equal(calls.filter(a=>a[1]==='send').length,0);
  assert.equal((await (await send(input)).json()).state,'sent');
  assert.equal((await (await send(input)).json()).state,'sent');
  assert.deepEqual(calls.filter(a=>a[1]==='send'),[['im','send','--chat-no','chat-1','--content',input.content,'--at','alice']]);
  await w.store.load();
  const stored=w.s.replies.find(r=>r.id===reply.id)!;
  assert.equal(stored.state,'sent');assert.equal(stored.text,input.content);assert.ok(stored.sentAt);
  assert.equal(w.progress.draftReplies,0);
  assert.ok((await send({...input,requestId:randomUUID()})).status>=400);
  assert.equal(calls.filter(a=>a[1]==='send').length,1);
});

test('uncertain feedback never returns to pending after timeout or restart and cannot use another chat', async t => {
  const {w}=await fixture(t);
  const {randomUUID}=await import('node:crypto');
  const reply={id:'reply-unknown',runId:'run',chatId:'chat-1',at:['alice'],text:'原草稿',state:'draft' as const};
  w.s.replies.push(reply);
  const content={text:'实际回复',reply:{id:reply.id,text:reply.text}};
  w.s.chats.push({...w.s.chats[0]!,id:'other-chat'});
  await assert.rejects(w.sendMessage('owner','other-chat',randomUUID(),content),/状态已变化/);
  let attempts=0;w.cli.call=async()=>{attempts++;throw Error('timeout');};
  const requestId=randomUUID();
  assert.equal((await w.sendMessage('owner','chat-1',requestId,content)).state,'unknown');
  await w.store.load();
  assert.equal(w.s.replies[0]!.state,'unknown');assert.equal(w.progress.draftReplies,0);
  assert.equal((await w.sendMessage('owner','chat-1',requestId,content)).state,'unknown');
  await assert.rejects(w.sendMessage('owner','chat-1',randomUUID(),content),/状态已变化/);
  assert.equal(attempts,1);
});

test('HTTP chat composer sends file copies with original safe names and cleans temporary bytes',async t=>{
  const {w,root}=await fixture(t);
  const {randomUUID}=await import('node:crypto');
  const {basename}=await import('node:path');
  let copied='',count=0;
  w.cli.call=async args=>{
    assert.equal(args[1],'send');assert.equal(args[3],'chat-1');
    copied=args[5]!;count++;
    assert.equal(basename(copied),'报告.txt');
    assert.equal(await readFile(copied,'utf8'),'fixture bytes');
    return {errcode:0};
  };
  const server=createServer(createHandler(w,resolve('.')));
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));t.after(()=>server.close());
  const base=`http://127.0.0.1:${(server.address() as any).port}/hikwork/api/`;
  const query=new URLSearchParams({chatId:'chat-1',requestId:randomUUID(),name:'../报告.txt'});
  const send=()=>fetch(base+'messages/send-file?'+query,{method:'POST',headers:{'X-Hikwork-Client':'1'},body:'fixture bytes'});
  assert.equal((await (await send()).json()).state,'sent');
  await assert.rejects(stat(copied),{code:'ENOENT'});
  await send();assert.equal(count,1);
  const bad=await fetch(base+'messages/send',{method:'POST',headers:{'X-Hikwork-Client':'1','Content-Type':'application/json'},body:JSON.stringify({chatId:'chat-1',requestId:randomUUID(),content:'   '})});
  assert.ok(bad.status>=400);
  const empty=await fetch(base+'messages/send-file?'+new URLSearchParams({chatId:'chat-1',requestId:randomUUID(),name:'empty.txt'}),{method:'POST',headers:{'X-Hikwork-Client':'1'},body:''});
  assert.ok(empty.status>=400);assert.equal(count,1);
});

test('HTTP pasted PNG reaches bundled CLI as a native image message', async t => {
  const {w,root}=await fixture(t);
  const {randomUUID}=await import('node:crypto');
  const {Hiklink}=await import('../src/hiklink.js');
  const seen:URL[]=[];
  const upstream=createServer(async(req,res)=>{
    for await (const _ of req) { /* drain upload */ }
    const url=new URL(req.url!,'http://localhost');seen.push(url);
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({errcode:0,data:url.pathname.endsWith('/upload')?[{name:'synthetic-image-id',originName:'image.png',flag:'BLUE'}]:{seqId:43}}));
  });
  await new Promise<void>(r=>upstream.listen(0,'127.0.0.1',r));t.after(()=>upstream.close());
  const cli=new Hiklink(join(root,'cli'),resolve('.'));
  w.cli.call=args=>cli.call(args,{HIKLINK_TOKEN:'synthetic-token',HIKLINKCLI_BASE_URL:`http://127.0.0.1:${(upstream.address() as any).port}`});
  const server=createServer(createHandler(w,resolve('.')));
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));t.after(()=>server.close());
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=','base64');
  const query=new URLSearchParams({chatId:'chat-1',requestId:randomUUID(),name:'image.png',kind:'image'});
  const send=()=>fetch(`http://127.0.0.1:${(server.address() as any).port}/hikwork/api/messages/send-file?${query}`,{method:'POST',headers:{'X-Hikwork-Client':'1','Content-Type':'image/png'},body:png});
  assert.equal((await (await send()).json()).state,'sent');
  assert.equal(seen[1]!.searchParams.get('msgType'),'image');
  const content=JSON.parse(seen[1]!.searchParams.get('content')!);
  assert.deepEqual(content,{name:'image.png',imageOriginalHeight:1,imageOriginalWidth:1,aspectRatio:'1.000',sendImageType:1,imageSize:png.length,imageName:'image.png',size:png.length,flag:'BLUE',fileId:'synthetic-image-id',fileid:'synthetic-image-id'});
  assert.equal(normalizeMessages({data:[{seqId:43,msgType:'image',content}]},'chat-1','owner')[0]!.attachment?.kind,'image');
  await send();assert.equal(seen.length,2,'retry must not upload or send again');
  query.set('kind','file');
  assert.ok((await send()).status>=400,'same request cannot change message type');
  query.set('requestId',randomUUID());query.set('kind','invalid');
  assert.ok((await send()).status>=400);
  assert.equal(seen.length,2);
});

test('overview tracks incremental sync including empty rounds and the legacy assistant batch', async t => {
  const { w, host } = await fixture(t);
  w.s.messages=[];
  w.s.bindings=[{chatId:'chat-1',projectId:'work-project',target:local,since:0}];
  let started!:()=>void, release!:()=>void;
  const entered=new Promise<void>(r=>started=r);
  const pending=new Promise<void>(r=>release=r);
  host.triage=async()=>{started();await pending;return [];};
  await w.sync();
  await entered;
  assert.equal(w.progress.syncAdded,1);
  assert.equal(w.progress.totalMessages,1);
  assert.equal(w.progress.processingMessages,1);
  assert.equal(w.progress.waitingMessages,0);
  release();
  for(let i=0;w.s.triageActive && i<100;i++) await new Promise(r=>setTimeout(r,5));
  assert.equal(w.progress.processingMessages,0);
  await w.sync();
  assert.equal(w.progress.syncAdded,0);
  assert.equal(w.progress.totalMessages,1);
  assert.equal(w.progress.waitingMessages,0);
  for(let i=0;w.s.triageActive && i<100;i++) await new Promise(r=>setTimeout(r,5));
});


test("sync backfills one-week personal and broadcast mentions while retaining old todo evidence without reprocessing it", async t => {
  const {w, cli, host} = await fixture(t);
  const now = Date.now(), cutoff = now - 7 * 86400000;
  t.mock.method(Date, 'now', () => now);
  host.triage = async () => [];
  w.s.messages = [{...msg, time:cutoff-1}];
  w.s.todos = [structuredClone(todo)];
  w.s.bindings[0]!.since = 0;
  w.s.cursors["chat-1"] = 5; // Previously skipped broadcast is behind the saved cursor.
  cli.call = async args => {
    if (args[1] === 'chat-list') return {data:[
      {chatNo:'chat-1',chatName:'recent',chatType:'GROUP',lastChatTime:now},
      {chatNo:'expired-chat',chatName:'expired',chatType:'GROUP',lastChatTime:now-16*86400000},
    ]};
    if (args[1] === 'detail') return {data:{msgCurrSeq:5}};
    return {data:[
      {seqId:2,senderUid:'alice',senderName:'Alice',content:'old',gmtCreated:cutoff-1,atWho:'owner'},
      {seqId:3,senderUid:'alice',senderName:'Alice',content:'recent',gmtCreated:cutoff,atWho:'owner'},
      {seqId:4,senderUid:'alice',senderName:'Alice',content:'broadcast',gmtCreated:now,atWho:'all'},
      {seqId:5,senderUid:'alice',senderName:'Alice',content:'noise',gmtCreated:now,atWho:''},
    ]};
  };
  await w.sync();
  while(w.s.triageActive) await new Promise(r=>setImmediate(r));
  assert.deepEqual(w.s.chats.map(c=>c.id), ['chat-1']);
  assert.deepEqual(w.s.messages.map(m=>m.id), ['chat-1:1', 'chat-1:3', 'chat-1:4']);
  assert.equal(w.s.lastSyncAdded,2);
  assert.equal(w.s.inbox[0]!.messageId,'chat-1:4');
  assert.deepEqual(w.s.triaged,['chat-1:3','chat-1:4']);
  assert.equal(w.s.cursors['chat-1'],5);
  await w.store.save();
  const restored = JSON.parse(await readFile(join(w.store.root, "state.json"), "utf8"));
  assert.equal(restored.groupMentionIntakeVersion,1);
  await w.sync();
  while(w.s.triageActive) await new Promise(r=>setImmediate(r));
  assert.equal(w.s.lastSyncAdded,0);
  assert.equal(w.s.messages.length,3);
});

test("blocked groups persist, stop both scanners and pending work, and retain manual evidence", async t => {
  const { w, root, calls, starts } = await fixture(t);
  w.s.todos = [structuredClone(todo)];
  w.s.projects[0]!.policies = [structuredClone(policy)];
  w.s.inbox = [{chatId: msg.chatId, messageId: msg.id, seq: 1, time: msg.time, senderName: msg.senderName, preview: msg.text, kind: "mention"}];
  await w.setChatBlocked(msg.chatId, true);
  const restored = new Store(root); await restored.load();
  assert.deepEqual(restored.state.blockedChatIds, [msg.chatId]);
  assert.equal(w.progress.waitingMessages, 0);
  await w.sync();
  while (w.s.triageActive) await new Promise(r => setImmediate(r));
  assert.equal(calls.some(a => ["detail", "messages"].includes(a[1]!)), false);
  assert.equal(w.s.inbox.length, 0);
  assert.equal(starts(), 0);
  assert.equal(w.s.todos[0]!.state, "pending");
  assert.deepEqual(await w.history(msg.chatId), [msg]);
  assert.equal(calls.some(a => a[1] === "messages"), false);
  await w.execute([todo.id]); // Manual confirmation still works.
  assert.equal(starts(), 1);
});

test("unblock resumes only new messages and rejects non-group settings", async t => {
  const { w } = await fixture(t);
  w.s.messages[0]!.time = Date.now() - 1000;
  await assert.rejects(w.setChatBlocked("missing", true), /群聊/);
  w.s.chats[0]!.kind = "direct";
  await assert.rejects(w.setChatBlocked(msg.chatId, true), /群聊/);
  w.s.chats[0]!.kind = "group";
  await w.setChatBlocked(msg.chatId, true);
  await w.setChatBlocked(msg.chatId, false);
  const resumed = w.s.chatResumedAt![msg.chatId]!;
  assert.equal(w.progress.waitingMessages, 0);
  w.s.messages.push({...msg, id: "fresh", time: resumed + 1});
  assert.equal(w.progress.waitingMessages, 1);
  await w.setChatBlocked(msg.chatId, false);
  assert.equal(w.s.chatResumedAt![msg.chatId], resumed);
});

test("ordinary triage cannot commit or auto-execute a group blocked during inference", async t => {
  const { w, host, starts } = await fixture(t);
  let release!: () => void, entered!: () => void;
  const ready = new Promise<void>(r => entered = r), gate = new Promise<void>(r => release = r);
  host.triage = async () => { entered(); await gate; return [{title: todo.title, detail: todo.detail, action: todo.action, messageIds: [msg.id]}]; };
  w.s.projects[0]!.policies = [structuredClone(policy)];
  const running = w.triage(); await ready;
  await w.setChatBlocked(msg.chatId, true); release(); await running;
  assert.equal(w.s.todos.length, 0);
  assert.equal(starts(), 0);
});

test("bulk dismiss validates the entire selection before mutation", async t => {
  const { w } = await fixture(t);
  w.s.todos = [structuredClone(todo), {...structuredClone(todo), id: "second", state: "running"}];
  await assert.rejects(w.dismiss([todo.id, "second"]), /状态已变化/);
  assert.equal(w.s.todos[0]!.state, "pending");
  w.s.todos[1]!.state = "pending";
  await w.dismiss([todo.id, "second", todo.id]);
  assert.deepEqual(w.s.todos.map(t => t.state), ["dismissed", "dismissed"]);
});

test("group settings and bulk actions enforce HTTP input and state validation", async t => {
  const { w, starts } = await fixture(t);
  const server = createServer(createHandler(w, resolve(".")));
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as any).port}/hikwork/api/`;
  const post = (route: string, data: unknown) => fetch(url + route, {
    method: "POST", headers: {"X-Hikwork-Client":"1"}, body: JSON.stringify(data),
  });
  assert.equal((await post("chats/block", {chatId:msg.chatId, blocked:"true"})).status, 400);
  assert.equal((await post("chats/block", {chatId:msg.chatId, blocked:true})).status, 200);
  assert.deepEqual(w.s.blockedChatIds, [msg.chatId]);
  w.s.todos = [structuredClone(todo)];
  assert.equal((await post("execute", {ids:[todo.id], targets:{[todo.id]:"invalid-project"}})).status, 400);
  assert.equal(starts(), 0);
  assert.equal((await post("dismiss", {ids:[todo.id,"missing"]})).status, 409);
  assert.equal(w.s.todos[0]!.state, "pending");
  assert.equal((await post("dismiss", {ids:[todo.id]})).status, 200);
  assert.equal(w.s.todos[0]!.state, "dismissed");
});

test("ordinary HikLink scanners exclude service channels, registered bots and bot-authored echoes", async t => {
  const { w, cli, host } = await fixture(t);
  host.triage = async () => [];
  const reads: string[] = [], now = Date.now();
  w.s.messages = [];
  w.s.bindings.push({ ...w.s.bindings[0]!, chatId: "bot-service" });
  w.s.bindings.push({ ...w.s.bindings[0]!, chatId: "hiklinkrobot20261013019600" });
  cli.call = async args => {
    if (args[1] === "chat-list") return { data: [
      { chatNo: "chat-1", chatName: "小陈1号", chatType: "GROUP", lastChatTime: now },
      { chatNo: "bot-service", chatName: "renamed bot", chatType: "ROBOT", lastChatTime: now },
      { chatNo: "hiklinkrobot20261013019600", chatName: "Bot", chatType: "SINGLE", lastChatTime: now },
    ] };
    reads.push(args[3]!);
    if (args[1] === "detail") return { data: { msgCurrSeq: 2 } };
    return { data: [
      { seqId: 1, senderUid: "hiklinkrobot20261013019600", senderName: "Bot", content: "主控同步的回复", gmtCreated: now, atWho: "all" },
      { seqId: 2, senderUid: "alice", senderName: "Alice", content: "正常用户消息", gmtCreated: now, atWho: "owner" },
    ] };
  };
  await w.sync();
  while (w.s.triageActive) await new Promise(r => setImmediate(r));
  assert.ok(reads.length > 0);
  assert.ok(reads.every(id => id === "chat-1"));
  assert.deepEqual(w.s.messages.map(m => m.id), ["chat-1:2"]);
  assert.deepEqual(w.s.inbox.map(m => m.messageId), ["chat-1:2"]);
  assert.equal(w.s.cursors["chat-1"], 2);
  assert.equal(w.s.cursors["bot-service"], undefined);
});

test("restart resumes the saved message range and retries a failed page without skipping offline messages", async t => {
  const { w, root, cli } = await fixture(t);
  const chatId = msg.chatId;
  w.s.cursors[chatId] = 100;
  w.s.groupMentionIntakeVersion = 1;
  w.s.bindings[0]!.since = 0;
  await w.store.save();

  const restart = new Workbench(new Store(root), cli, w.host, new Cloud(root), resolve("."));
  await restart.init();
  try {
    // Check the durable sync queue before the model consumes it.
    restart.triage = async () => {};
    restart.inbox.sync = async () => {};
    const sentWhileOffline = Date.now() - 60000;
    const ranges: number[][] = [];
    let fail = true;
    restart.cli.call = async args => {
      if (args[1] === "chat-list") return {data: args.length > 2 ? [] : [
        {chatNo:chatId, chatType:"GROUP", lastChatTime:sentWhileOffline},
      ]};
      if (args[1] === "detail") return {data:{msgCurrSeq:202}};
      const begin = Number(args[5]), end = Number(args[7]);
      ranges.push([begin, end]);
      if (begin === 201 && fail) {
        fail = false;
        throw Error("transient page failure");
      }
      return {data: Array.from({length:end - begin + 1}, (_, index) => ({
        seqId:begin + index, senderUid:"alice", content:"群消息", atWho:"owner", gmtCreated:sentWhileOffline,
      }))};
    };
    const sync = async () => {
      await restart.sync();
      while (restart.s.triageActive) await new Promise(r => setImmediate(r));
    };
    await sync();
    assert.match(restart.s.lastError!, /transient page failure/);
    assert.equal(restart.s.cursors[chatId], 200);
    await sync();
    assert.equal(restart.s.cursors[chatId], 202);
    assert.deepEqual(ranges, [[101,200], [201,202], [201,202]]);
    assert.deepEqual(restart.s.messages.map(m => m.seq), [1, ...Array.from({length:102}, (_, i) => 101+i)]);
    assert.equal(restart.progress.waitingMessages, 103, "cached and offline messages are both eligible after restart");
  } finally {
    await restart.stop();
  }
});

test('manual quotes validate the original, bind receipt identity and keep unknown delivery from being resent', async t => {
  const {w}=await fixture(t);
  const {randomUUID}=await import('node:crypto');
  const issued:string[][]=[];
  let type="text",status="ENABLE",timeout=false;
  w.cli.call=async args=>{
    if(args[1]==="messages") return {data:[{chatNo:"chat-1",seqId:4,msgType:type,status}]};
    issued.push(args);
    if(timeout)throw Error("timeout");
    return {errcode:0};
  };
  const target={chatId:"chat-1",seq:4}, content={text:"请核实",quote:target};
  const send=(id:string,body=content)=>w.sendMessage("owner","chat-1",id,body);
  const first=randomUUID();
  assert.equal((await send(first)).state,"sent"); assert.equal((await send(first)).state,"sent");
  assert.equal(issued.length,1);
  assert.deepEqual(issued[0],["im","reply","--chat-no","chat-1","--seq-id","4","--content","请核实"]);
  await assert.rejects(send(first,{...content,quote:{...target,seq:5}}),/其他内容/);
  await assert.rejects(send(randomUUID(),{...content,quote:{...target,chatId:"other"}}),/当前会话/);
  await assert.rejects(w.sendMessage("owner","chat-1",randomUUID(),{...content,reply:{id:"another",text:"草稿"}}),/请选择引用回复/);
  status="REVOKED"; assert.equal((await send(randomUUID())).state,"quote_unavailable");assert.equal(issued.length,1);
  status="ENABLE";type="image";timeout=true;const uncertain=randomUUID();
  assert.equal((await send(uncertain)).state,"unknown");
  await w.store.load();assert.equal((await send(uncertain)).state,"unknown");assert.equal(issued.length,2);
});
