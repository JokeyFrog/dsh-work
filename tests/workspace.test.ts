import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  rm,
  readFile,
  writeFile,
  readdir,
  symlink,
  mkdir,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { Workbench } from "../src/workbench.js";
import { Store } from "../src/store.js";
import { Cloud } from "../src/cloud.js";
import { BotClient } from "../src/bots.js";
import { BotGateway } from "../src/gateway.js";
import { FileTransfers, safeFilename } from "../src/files.js";
import { normalizeMessages } from "../src/hiklink.js";
import type { Host, Target, BotChannel, Attachment } from "../src/types.js";
const target: Extract<Target, {kind: "local"}> = {
  kind: "local",
  workspaceId: "local",
  path: "/example/project",
  name: "真实目录名称",
};
const secondTarget: typeof target = {
  kind: "local", workspaceId: "second", path: "/example/second", name: "项目乙",
};
const bot: BotChannel = {
  id: "robot1",
  appId: "robot1",
  name: "原通道",
  environment: "production",
  source: "cloud",
  purpose: "agent",
  bound: false,
};
async function fixture(t: any) {
  const root = await mkdtemp(join(tmpdir(), "amr-work-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const calls: string[][] = [],
    sessions: any[] = [];
  const host: Host = {
    available: true,
    projects: async () => [
      { id: target.workspaceId, path: target.path, name: target.name },
      { id: secondTarget.workspaceId, path: secondTarget.path, name: secondTarget.name },
    ],
    models: async () => [{ id: "model", provider: "test", name: "测试模型" }],
    openWorkspace: async () => randomUUID(),
    triage: async (_a, m) => [
      {
        title: "摘要",
        detail: "分析",
        action: "summarize",
        messageIds: [m[0]!.id],
      },
    ],
    start: async (t, a, p, k, created, _textOnly, _readOnly, _complexity, _images, _delivery, _format, harness) => {
      const id = randomUUID();
      sessions.push({ t, a, p, k, id, harness });
      await created(id);
      return id;
    },
    observe: async () => ({ state: "done", result: "测试回执" }),
  };
  const cli = {
    call: async (args: string[]) => {
      calls.push(args);
      return { errcode: 0, data: [] };
    },
    login: async () => {},
    logout: async () => {},
    importToken: async () => {},
  };
  const w = new Workbench(
    new Store(root),
    cli,
    host,
    new Cloud(root),
    resolve("."),
  );
  await w.init();
  w.s.owner = "owner";
  w.s.account = { username: "owner", network: "blue" };
  w.s.chats = ["one", "two"].map((id) => ({
    id,
    name: id,
    kind: "group",
    lastTime: Date.now(),
    latestSeq: 1,
    preview: "",
    unread: 0,
  }));
  w.bots.login = async () => {};
  w.bots.list = async () => [];
  t.after(() => w.stop());
  return { w, root, cli, host, calls, sessions };
}
const inbound = (id: string, text: string) => ({
  id,
  text,
  session: "owner",
  sender: "owner",
  unsupported: false,
});
test("project names come from the current catalog; creation is idempotent and rejects duplicate targets", async (t) => {
  const { w, host } = await fixture(t);
  host.openWorkspace = async () => assert.fail("ordinary projects must not create assistant workspaces");
  const input = {
    provider: "test",
    model: "model",
    id: randomUUID(),
    target: { ...target, name: "上一次选择" },
    chatIds: ["one"],
  };
  const a = await w.createProject(input),
    b = await w.createProject({
      provider: "test",
      model: "model",
      id: randomUUID(),
      target: secondTarget,
      chatIds: ["two"],
    });
  assert.notEqual(a.assistant.path, b.assistant.path);
  assert.match(
    await readFile(join(a.assistant.path, "MEMORY.md"), "utf8"),
    /真实目录名称/,
  );
  assert.equal((await w.createProject(input)).id, a.id);
  assert.equal(w.s.projects.length, 2);
  assert.equal(a.name, target.name);
  assert.equal(a.assistant.name, target.name + " · 助理");
  assert.equal(a.assistant.workspaceId, undefined);
  assert.equal(b.assistant.workspaceId, undefined);
  assert.deepEqual(await readdir(a.assistant.path), ["MEMORY.md"]);
  a.name = "旧版别名";
  await assert.rejects(w.createProject({ ...input, id: randomUUID() }), /执行目标已关联/);
  assert.equal(a.target.name, "真实目录名称");
  assert.equal(w.s.bindings[0]!.projectId, a.id);
  assert.equal(b.name, "项目乙");
});
test("project harness and DSH model save atomically and are captured on execution",async t=>{
  const {w,host,sessions}=await fixture(t);
  host.models=async()=>[{provider:"test",id:"responses",name:"Responses",harnesses:["dsh","codex"]},
    {provider:"test",id:"chat",name:"Chat",harnesses:["dsh"]}];
  const p=await w.createProject({id:randomUUID(),target,chatIds:["one"],provider:"test",model:"responses",harness:"codex"});
  assert.equal(p.harness,"codex");
  await assert.rejects(w.updateAssistant(p.id,p.assistant.name,"test","chat",undefined,"codex"),/Responses/);
  assert.equal(p.assistant.model,"responses");assert.equal(p.harness,"codex");
  assert.equal(JSON.parse(await readFile(join(w.store.root,"state.json"),"utf8")).projects[0].harness,"codex");
  await w.updateAssistant(p.id,p.assistant.name,"test","chat",undefined,"dsh");
  assert.equal(p.harness,"dsh");assert.equal(p.assistant.model,"chat");
  await w.updateAssistant(p.id,p.assistant.name,"test","responses",undefined,"codex");
  const todo={id:randomUUID(),projectId:p.id,target:p.target,title:"汇总",detail:"核对",action:"summarize" as const,
    chatId:"one",senderId:"alice",senderName:"Alice",messageIds:[],state:"pending" as const,createdAt:Date.now()};
  w.s.todos.push(todo);
  await w.execute([todo.id]);assert.equal(sessions.at(-1).harness,"codex");assert.equal(w.s.runs[0]?.harness,"codex");
  await w.updateAssistant(p.id,p.assistant.name,"test","chat",undefined,"dsh");
  assert.equal(w.s.runs[0]?.harness,"codex","a running task keeps its original harness after settings change");
});
test("same project batches once; projects sharing a target execute in independent sessions", async (t) => {
  const { w, sessions } = await fixture(t);
  const a = await w.createProject({
      provider: "test",
      model: "model",
      id: randomUUID(),
      target,
      chatIds: ["one"],
    }),
    b = await w.createProject({
      provider: "test",
      model: "model",
      id: randomUUID(),
      target: secondTarget,
      chatIds: ["two"],
    });
  // Older states can have two plugin projects bound to the same workspace.
  b.target = { ...a.target };
  await w.botCommand(a, inbound("1", "/task 第一个"));
  await w.botCommand(a, inbound("2", "/task 第二个"));
  await w.botCommand(b, inbound("3", "/task 第三个"));
  await w.execute(w.s.todos.map((t) => t.id));
  assert.equal(sessions.length, 2);
  assert.notEqual(sessions[0].a.path, sessions[1].a.path);
  assert.deepEqual(w.s.runs.map((r) => r.todoIds.length).sort(), [1, 2]);
});
test("bot commands only list and dispatch current project tasks", async (t) => {
  const { w, sessions } = await fixture(t);
  const a = await w.createProject({
      provider: "test",
      model: "model",
      id: randomUUID(),
      target,
      chatIds: [],
    }),
    b = await w.createProject({
      provider: "test",
      model: "model",
      id: randomUUID(),
      target: secondTarget,
      chatIds: [],
    });
  await w.botCommand(a, inbound("1", "/task 甲任务"));
  await w.botCommand(b, inbound("2", "/task 乙任务"));
  assert.doesNotMatch(await w.botCommand(a, inbound("3", "/todos")), /乙任务/);
  const foreign = w.s.todos.find((t) => t.projectId === b.id)!;
  await w.botCommand(a, inbound("4", "/run " + foreign.id.slice(0, 8)));
  assert.equal(sessions.length, 0);
});
async function conversationFixture(t: any) {
  const f = await fixture(t);
  const p = await f.w.createProject({ provider: "test", model: "model", id: randomUUID(), target, chatIds: [] });
  p.bot = { channelId: "robot1", appId: "robot1", generation: "generation-one", mode: "local", state: "online" };
  const rows = [
    { id: "session-11111111-aaaa", title: "需求讨论", running: false },
    { id: "session-22222222-bbbb", title: "回归检查", running: false },
  ];
  const prompts: { sessionId: string; text: string; requestId: string }[] = [], sent: string[] = [];
  f.host.projectConversations = async supplied => { assert.equal(supplied.workspaceId, target.workspaceId); return rows; };
  f.host.promptProjectConversation = async (_target, sessionId, text, requestId) => {
    prompts.push({ sessionId, text, requestId }); return "原对话答复：" + text;
  };
  (f.w as any).gateways.set(p.id, { send: async (text: string) => { sent.push(text); }, stop() {} });
  return { ...f, p, rows, prompts, sent };
}
test("local project welcome and help list every channel command in Markdown", async t => {
  const { w } = await fixture(t);
  const p = await w.createProject({ provider: "test", model: "model", id: randomUUID(), target, chatIds: [] });
  w.s.bots = [{ ...bot }];
  const sent: string[] = [];
  w.cloud.request = async (path, body) => {
    if (path.endsWith("/local-binding")) return { data: { generation: "generation-one" } };
    if (path.endsWith("/polls")) return { data: { gateway_online: true, messages: [] } };
    if (path.endsWith("/messages")) {
      sent.push((body as { text: string }).text);
      return { data: { state: "pending" } };
    }
    throw Error(path);
  };
  await w.bindBot(p.id, bot.id);
  await w.onBotMessage(p.id, inbound("help", "/help"));
  assert.equal(sent.length, 2);
  for (const message of sent) {
    for (const command of ["/help", "/todos", "/task 事项内容", "/run 待办编号", "/status",
      "/bind", "/bind 对话编号", "/switch", "/switch 对话编号", "/bind off"]) {
      assert.ok(message.includes("`" + command + "`"), `缺少 ${command}\n${message}`);
    }
    assert.match(message, /\n\n### 待办与进度\n\n- /);
    assert.match(message, /\n\n### 项目对话\n\n- /);
  }
});
test("channel binding lists only project conversations, switches and survives state reload", async t => {
  const { w, p, rows, prompts, root } = await conversationFixture(t);
  assert.match(await w.botCommand(p, inbound("list", "/bind")), /11111111 需求讨论/);
  assert.match(await w.botCommand(p, inbound("first-switch", "/switch 11111111")), /先发送 \/bind/);
  assert.match(await w.botCommand(p, inbound("bind", "/bind 11111111")), /已关联对话：需求讨论/);
  await w.botCommand(p, inbound("talk", "继续刚才的需求"));
  assert.equal(prompts[0]!.sessionId, rows[0]!.id);
  assert.equal(w.s.todos.length, 0, "native continuation does not also triage the same input");
  await w.botCommand(p, inbound("switch", "/switch " + rows[1]!.id));
  await w.botCommand(p, inbound("talk-next", "检查这一项"));
  assert.equal(prompts[1]!.sessionId, rows[1]!.id);
  const store = new Store(root); await store.load();
  assert.deepEqual(store.state.projects[0]!.bot!.conversation, p.bot!.conversation);
  assert.match(await w.botCommand(p, inbound("current", "/switch")), /当前关联：回归检查/);
  assert.match(await w.botCommand(p, inbound("off", "/bind off")), /已解除对话关联/);
  assert.equal(p.bot!.conversation, undefined);
});
test("bound channel retains todo commands and rejects foreign, short and ambiguous conversation IDs", async t => {
  const { w, p, rows, prompts } = await conversationFixture(t);
  await w.botCommand(p, inbound("bind", "/bind 11111111"));
  const selected = { ...p.bot!.conversation! };
  for (const selector of ["foreign-conversation", "111", "session-99999999-missing"])
    assert.match(await w.botCommand(p, inbound(selector, "/switch " + selector)), /编号无效/);
  rows.push({ ...rows[0]!, id: "session-11111111-collision" });
  assert.match(await w.botCommand(p, inbound("collision", "/switch 11111111")), /编号无效/);
  assert.deepEqual(p.bot!.conversation, selected);
  await w.botCommand(p, inbound("task", "/task 核对项目接口"));
  assert.match(await w.botCommand(p, inbound("todos", "/todos")), /核对项目接口/);
  assert.match(await w.botCommand(p, inbound("status", "/status")), /1 项待办/);
  assert.ok((await w.botCommand(p, inbound("help", "/help"))).includes("`/switch 对话编号`"));
  assert.equal(prompts.length, 0);
  assert.equal(w.s.todos.length, 1);
});
test("conversation commands and forwarding require the authenticated owner and keep controller routing", async t => {
  const { w, p, prompts } = await conversationFixture(t);
  assert.match(await w.botCommand(p, { ...inbound("other", "/bind 11111111"), sender: "other" }), /绑定账号本人/);
  assert.equal(p.bot!.conversation, undefined);
  await w.botCommand(p, inbound("bind", "/bind 11111111"));
  assert.match(await w.botCommand(p, { ...inbound("other-message", "继续"), session: "other" }), /绑定账号本人/);
  w.s.paused = true;
  assert.match(await w.botCommand(p, inbound("paused", "/switch 22222222")), /已暂停/);
  assert.equal(prompts.length, 0);
  w.s.paused = false;
  p.controller = { enabled: true } as any;
  let controllerCalls = 0;
  w.controller.run = async () => { controllerCalls++; return "主控答复"; };
  await w.onBotMessage(p.id, inbound("controller-bind", "/bind"));
  await w.onBotMessage(p.id, inbound("controller-switch", "/switch 22222222"));
  assert.equal(controllerCalls, 0, "management commands are answered without entering controller input");
  await w.onBotMessage(p.id, inbound("controller-input", "查看当前进展"));
  assert.equal(controllerCalls, 1);
});
test("replayed channel input recovers the same native request without forwarding after selection changes", async t => {
  const { w, p, prompts, sent } = await conversationFixture(t);
  await w.onBotMessage(p.id, inbound("bind", "/bind 11111111"));
  const message = inbound("chat", "继续需求");
  await w.onBotMessage(p.id, message);
  await w.onBotMessage(p.id, message);
  assert.equal(prompts.length, 1); assert.equal(sent.length, 2);
  const receipt = p.botMessages.find(m => m.conversation)!;
  receipt.state = "unknown"; delete receipt.answer; receipt.replyQueued = false;
  await w.onBotMessage(p.id, message);
  assert.equal(prompts[0]!.requestId, prompts[1]!.requestId, "recovery reuses the durable native request ID");
  receipt.state = "unknown"; delete receipt.answer; receipt.replyQueued = false;
  await w.botCommand(p, inbound("switch", "/switch 22222222"));
  const sentBefore = sent.length;
  await w.onBotMessage(p.id, message);
  assert.equal(sent.length, sentBefore, "old replies stop when the selected conversation changes");
  assert.equal(prompts.length, 2, "an interrupted message never migrates into the newly selected conversation");
});
test("removed conversations and binding changes during native work cannot deliver to a new destination", async t => {
  const { w, p, rows, prompts, host, sent } = await conversationFixture(t);
  await w.botCommand(p, inbound("bind", "/bind 11111111"));
  rows.shift();
  assert.match(await w.botCommand(p, inbound("gone", "继续")), /归档、移除/);
  assert.equal(prompts.length, 0);
  await w.botCommand(p, inbound("switch", "/switch 22222222"));
  host.promptProjectConversation = async () => { p.bot = { ...p.bot!, generation: "replacement" }; return "旧对话答复"; };
  await assert.rejects(w.onBotMessage(p.id, inbound("changed", "继续")), /通道或关联对话已变化/);
  assert.equal(sent.length, 0);
});
test("invalid bot model batch is atomic and results after unlink are discarded", async (t) => {
  const { w, host } = await fixture(t);
  const p = await w.createProject({
    provider: "test",
    model: "model",
    id: randomUUID(),
    target,
    chatIds: [],
  });
  host.triage = async (_a, m) => [
    { title: "一", detail: "", action: "answer", messageIds: [m[0]!.id] },
    { title: "二", detail: "", action: "answer", messageIds: ["fabricated"] },
  ];
  await assert.rejects(w.botCommand(p, inbound("1", "整理事项")), /来源/);
  assert.equal(w.s.todos.length, 0);
  host.triage = async (_a, m) => {
    p.bot = { channelId: "new", appId: "new", mode: "local", state: "online" };
    return [
      { title: "一", detail: "", action: "answer", messageIds: [m[0]!.id] },
    ];
  };
  await assert.rejects(w.botCommand(p, inbound("2", "整理事项")), /状态已变化/);
  assert.equal(w.s.todos.length, 0);
});
test("unified login uses the same password for both services and does not expose it in state", async (t) => {
  const { w, cli } = await fixture(t);
  const auth: any[] = [];
  cli.login = async (...args: any[]) => {
    auth.push(["im", ...args]);
  };
  w.bots.login = async (...args: any[]) => {
    auth.push(["moa", ...args]);
  };
  await w.login("owner", "synthetic-only", "blue");
  assert.equal(auth.length, 2);
  assert.equal(auth[0][2], auth[1][2]);
  assert.doesNotMatch(JSON.stringify(w.s), /synthetic-only/);
});
test("five-bot limit and unknown create receipts prohibit an accidental sixth bot", async (t) => {
  const { w } = await fixture(t);
  let creates = 0;
  w.bots.create = async () => {
    creates++;
    throw new Error("timeout");
  };
  w.s.bots = Array.from({ length: 5 }, (_, i) => ({ ...bot, id: "" + i }));
  await assert.rejects(w.createBot("new"), /5/);
  assert.equal(creates, 0);
  w.s.bots = [];
  await assert.rejects(w.createBot("new"), /timeout/);
  await assert.rejects(w.createBot("new"), /未确认/);
  assert.equal(creates, 1);
});
test("personal notification and cloud-owned bots cannot start local gateways", async (t) => {
  const { w } = await fixture(t);
  const p = await w.createProject({
    provider: "test",
    model: "model",
    id: randomUUID(),
    target,
    chatIds: [],
  });
  w.s.bots = [{ ...bot, purpose: "personal_notification" }];
  await assert.rejects(w.bindBot(p.id, bot.id), /Agent/);
  w.s.bots = [{ ...bot, bound: true, dialogueId: "cloud" }];
  await assert.rejects(w.bindBot(p.id, bot.id), /占用/);
  assert.equal(p.bot, undefined);
});
test("file and image metadata decode the observed IM payload fields", () => {
  const messages = normalizeMessages(
    {
      data: [
        {
          seqId: 1,
          msgType: "file",
          senderUid: "owner",
          content: JSON.stringify({
            name: "报告.md",
            fileid: "f1",
            size: 10,
            flag: "BLUE",
          }),
          gmtCreated: Date.now(),
        },
        {
          seqId: 2,
          msgType: "image",
          senderUid: "owner",
          content: JSON.stringify({
            name: "截图.png",
            fileId: "f2",
            imageSize: 20,
          }),
          gmtCreated: Date.now(),
        },
      ],
    },
    "helper",
    "owner",
  );
  assert.equal(messages[0]!.attachment?.fileId, "f1");
  assert.equal(messages[1]!.attachment?.kind, "image");
});
test("download deduplicates, detects deleted files, redownloads and isolates owners", async (t) => {
  const { root, cli } = await fixture(t);
  let count = 0;
  cli.call = async (args: string[]) => {
    count++;
    await writeFile(args.at(-1)!, "test-file");
    return { errcode: 0, data: [] };
  };
  const f = new FileTransfers(root, cli);
  const a: Attachment = {
    key: "im:a",
    source: "im",
    fileId: "id",
    kind: "file",
    size: 9,
    name: "../../report.md",
  };
  f.register("owner", a);
  await Promise.all([f.download("owner", a.key), f.download("owner", a.key)]);
  assert.equal(count, 1);
  assert.equal((await f.list("owner"))[0]!.state, "downloaded");
  assert.deepEqual(await f.list("other"), []);
  await assert.rejects(f.download("other", a.key), /重新加载/);
  const records = JSON.parse(
    await readFile(join(root, "downloads.json"), "utf8"),
  );
  await rm(records[0].path);
  assert.equal((await f.list("owner"))[0]!.state, "missing");
  await f.download("owner", a.key);
  assert.equal(count, 2);
  assert.equal(safeFilename("../../report.md"), "report.md");
});
test("download refuses a symlink escape and oversized declared files", async (t) => {
  const { root, cli } = await fixture(t);
  const outside = await mkdtemp(join(tmpdir(), "amr-outside-"));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await symlink(outside, join(root, "downloads"));
  const f = new FileTransfers(root, cli);
  f.register("owner", {
    key: "a",
    source: "im",
    kind: "file",
    fileId: "id",
    size: 1,
    name: "a",
  });
  await assert.rejects(f.download("owner", "a"), /目录不可用/);
  assert.deepEqual(
    (await readdir(outside)).filter((n) => n === "a"),
    [],
  );
  f.register("owner", {
    key: "b",
    source: "im",
    kind: "file",
    fileId: "id",
    size: 101 * 1024 * 1024,
    name: "b",
  });
  await assert.rejects(f.download("owner", "b"), /100 MB/);
});
test("bot listing comes only from platform; old bot secrets are removed", async (t) => {
  const { root } = await fixture(t);
  await writeFile(join(root, "bot-credentials.json"), "{}");
  const c = new Cloud(root);
  const requests: string[] = [];
  c.request = async (path) => { requests.push(path); return {data:{items:[{id:"bot",app_id:"robot",name:"个人消息",purpose:"personal_notification",environment:"production",bound:false}]}}; };
  const b = new BotClient(root, resolve("."), c, async () => { throw new Error("direct MOA forbidden"); });
  await b.load();
  assert.equal((await b.list("owner"))[0]!.purpose, "personal_notification");
  assert.deepEqual(requests, ["/hikbot-channels"]);
  await assert.rejects(readFile(join(root, "bot-credentials.json")), /ENOENT/);
});
test("cloud binding uses the established API and does not create another dialogue", async (t) => {
  const { w } = await fixture(t);
  const p = await w.createProject({
    provider: "test",
    model: "model",
    id: randomUUID(),
    target,
    chatIds: [],
  });
  p.target = {
    kind: "cloud",
    projectId: randomUUID(),
    agentId: randomUUID(),
    name: "云端",
  };
  p.cloudDialogueId = randomUUID();
  w.s.bots = [{ ...bot, id: randomUUID(), source: "cloud" }];
  const calls: string[] = [];
  w.bots.rename = async () => {
    calls.push("rename");
  };
  w.cloud.bindBot = async (id) => {
    assert.equal(id, p.cloudDialogueId);
    calls.push("bind");
    return { state: "active" };
  };
  w.cloud.start = async () => {
    throw new Error("must not create again");
  };
  await w.bindBot(p.id, w.s.bots[0]!.id);
  assert.deepEqual(calls, ["rename", "bind"]);
  assert.equal(p.bot!.state, "online");
});

test("duplicate bot messages are processed once and changing channels cannot collide on sequence", async (t) => {
  const { w } = await fixture(t);
  const p = await w.createProject({
    provider: "test",
    model: "model",
    id: randomUUID(),
    target,
    chatIds: [],
  });
  p.bot = {
    channelId: bot.id,
    appId: bot.appId,
    mode: "local",
    state: "online",
  };
  let sends = 0;
  (w as any).gateways.set(p.id, {
    send: async () => {
      sends++;
    },
    stop: () => {},
  });
  await w.onBotMessage(p.id, inbound("1", "/task first"));
  await w.onBotMessage(p.id, inbound("1", "/task first"));
  assert.equal(w.s.todos.length, 1);
  assert.equal(sends, 1);
  p.bot.appId = "robot2";
  await w.onBotMessage(p.id, inbound("1", "/task second"));
  assert.equal(w.s.todos.length, 2);
});

import { attention, InboxScanner } from "../src/inbox.js";
test("inbox uses exact atWho identities, excludes own messages and file-helper conversations", () => {
  const raw = {
    seqId: 2,
    senderUid: "alice",
    senderName: "Alice",
    content: "mention text",
    atWho: "owner,other",
    gmtCreated: Date.now(),
  };
  const m = normalizeMessages({ data: [raw] }, "group", "owner")[0]!;
  const chat = {
    id: "group",
    name: "群",
    kind: "group" as const,
    lastTime: Date.now(),
    latestSeq: 2,
    preview: "",
    unread: 0,
  };
  assert.equal(attention(chat, m, "owner")?.kind, "mention");
  assert.equal(attention(chat, m, "own"), undefined);
  assert.equal(attention(chat, { ...m, own: true }, "owner"), undefined);
  assert.equal(
    attention({ ...chat, kind: "direct" }, { ...m, mentions: [] }, "owner")
      ?.kind,
    "direct",
  );
  assert.equal(
    attention({ ...chat, kind: "file-helper" }, m, "owner"),
    undefined,
  );
});
test("inbox backfills older pages and does not rescan unchanged completed conversations", async (t) => {
  const { w, cli } = await fixture(t);
  w.s.chats = w.s.chats.slice(0, 1);
  const now = Date.now();
  let reads = 0;
  cli.call = async (args) => {
    if (args[1] === "detail")
      return { errcode: 0, data: { msgCurrSeq: 150 } } as any;
    reads++;
    const end = Number(args.at(-1));
    return {
      errcode: 0,
      data: [
        {
          seqId: end === 150 ? 140 : 40,
          senderUid: "alice",
          content: "message",
          atWho: end === 150 ? "other" : "owner",
          gmtCreated: now,
        },
      ],
    };
  };
  const scanner = new InboxScanner(cli);
  await scanner.sync(w.s);
  assert.equal(w.s.inbox.length, 0);
  assert.equal(w.s.inboxPending, 1);
  await scanner.sync(w.s);
  assert.equal(w.s.inbox[0]!.seq, 40);
  assert.equal(w.s.inboxPending, 0);
  await scanner.sync(w.s);
  assert.equal(reads, 2);
  assert.equal(w.s.messages.length, 0);
});

test("inbox includes personal and broadcast mentions, excluding plain text", () => {
  const chat = { id: "group", name: "群", kind: "group" as const, lastTime: Date.now(), latestSeq: 1, preview: "", unread: 0 };
  const message = (atWho: string, senderUid = "alice") => normalizeMessages({ data: [{
    seqId: 1, senderUid, content: "@所有人 请关注通知", atWho, gmtCreated: Date.now(),
  }] }, chat.id, "owner")[0]!;
  for (const atWho of ["owner", "all", " other, all ", "owner,all"])
    assert.equal(attention(chat, message(atWho), "owner")?.kind, "mention");
  for (const atWho of ["", "small", "allison", "other"])
    assert.equal(attention(chat, message(atWho), "owner"), undefined);
  assert.equal(attention(chat, message("all", "owner"), "owner"), undefined);
  assert.equal(attention({ ...chat, kind: "service" }, message("all"), "owner"), undefined);
});

test("inbox rescans completed legacy groups for restored broadcast mentions only once", async (t) => {
  const { w, cli } = await fixture(t);
  w.s.chats = w.s.chats.slice(0, 1);
  const chat = w.s.chats[0]!;
  const now = Date.now();
  w.s.inboxScanVersion = 3;
  w.s.inboxScans[chat.id] = { observedTime: chat.lastTime, beforeSeq: 0, complete: true, scannedAt: now };
  let reads = 0;
  w.cli.call = async args => {
    if (args[1] === "detail") return { data: { msgCurrSeq: 2 } };
    reads++;
    return { data: [{ seqId: 2, senderUid: "alice", content: "群通知", atWho: "all", gmtCreated: now }] };
  };
  const scanner = new InboxScanner(cli);
  await scanner.sync(w.s);
  assert.equal(w.s.inbox[0]?.seq, 2);
  assert.equal(w.s.inbox[0]?.kind, "mention");
  await w.store.save();
  const restored = new Store(w.store.root);
  await restored.load();
  await new InboxScanner(cli).sync(restored.state);
  assert.equal(reads, 1, "completed broadcast-aware scans survive restart");
});

test("inbox refreshes only damaged legacy previews and preserves upstream replacement characters", async t => {
  const { w, cli, calls } = await fixture(t);
  w.s.inboxScanVersion = 4;
  for (const chat of w.s.chats) {
    w.s.inboxScans[chat.id] = {observedTime: chat.lastTime, beforeSeq: 0, complete: true, scannedAt: chat.lastTime};
    w.s.inbox.push({chatId: chat.id, messageId: chat.id + ":1", seq: 1, time: chat.lastTime,
      senderName: "同事", kind: "mention", preview: chat.id === "one" ? "@测��员5 原文�" : "完整"});
  }
  w.cli.call = async args => {
    calls.push(args);
    assert.equal(args[3], "one");
    if (args[1] === "detail") return {data: {msgCurrSeq: 1}};
    return {data: [{seqId: 1, senderUid: "peer", content: "@测试员5 原文�", atWho: "owner", gmtCreated: Date.now()}]};
  };
  const scanner = new InboxScanner(cli);
  await scanner.sync(w.s);
  assert.equal(w.s.inbox.find(i => i.chatId === "one")?.preview, "@测试员5 原文�");
  await scanner.sync(w.s);
  assert.deepEqual(calls.map(args => args[1]), ["detail", "messages"]);
});

test("opening history restores a damaged cached message from the matching source", async t => {
  const { w } = await fixture(t);
  const row = {seqId: 1, content: "@测试员5 原文�", senderName: "测试同事", senderUid: "peer"};
  const [source] = normalizeMessages([row], "one", "owner");
  const cached = {...source!, text: "@测��员5 原文�", senderName: "测��同事"};
  const other = {...cached, id: "two:1", chatId: "two"};
  w.s.messages.push(cached, other);
  await w.store.save();
  w.cli.call = async args => args[1] === "detail" ? {data: {msgCurrSeq: 1}} : {data: [row]};
  await w.history("one", undefined, undefined, true);
  const restored = new Store(w.store.root);
  await restored.load();
  assert.deepEqual(restored.state.messages.map(m => [m.id, m.text, m.senderName]), [
    ["one:1", row.content, row.senderName], ["two:1", "@测��员5 原文�", "测��同事"],
  ]);
});

test("project creation keeps independent model settings without a workspace; invalid models cannot create a project", async (t) => {
  const { w, host } = await fixture(t);
  host.renameWorkspace = async () => assert.fail("model settings must not rename a target workspace");
  await assert.rejects(
    w.createProject({
      id: randomUUID(),
      target,
      chatIds: [],
      provider: "test",
      model: "missing",
    }),
    /可用的模型/,
  );
  assert.equal(w.s.projects.length, 0);
  const p = await w.createProject({
    id: randomUUID(),
    target,
    chatIds: [],
    provider: "test",
    model: "model",
  });
  assert.equal("assistant" in w.s, false);
  assert.equal("policies" in w.s, false);
  assert.equal(p.assistant.name, target.name + " · 助理");
  const directory = p.assistant.path;
  host.models = async () => [
    { id: "second", provider: "test", name: "另一个模型", reasoning: { efforts: [{ id: "deep", name: "深度" }] } },
    { id: "fixed", provider: "test", name: "固定模型" },
  ];
  await w.updateAssistant(p.id, "项目专用助理", "test", "second", "deep");
  assert.equal(p.assistant.reasoningEffort, "deep");
  await assert.rejects(w.updateAssistant(p.id, "项目专用助理", "test", "fixed", "deep"), /思考等级/);
  assert.equal(p.assistant.model, "second");
  await w.updateAssistant(p.id, "项目专用助理", "test", "second");
  assert.equal(p.assistant.reasoningEffort, undefined);
  assert.equal(p.assistant.path, directory);
  assert.equal(p.assistant.model, "second");
});
test("project policies cannot authorize another project or a reassigned conversation", async (t) => {
  const { w, host, sessions } = await fixture(t);
  const a = await w.createProject({
    id: randomUUID(),
    target,
    chatIds: ["one"],
    provider: "test",
    model: "model",
  });
  const b = await w.createProject({
    id: randomUUID(),
    target: secondTarget,
    chatIds: ["two"],
    provider: "test",
    model: "model",
  });
  const policy = {
    id: "rule",
    name: "摘要",
    chatIds: ["one"],
    senderIds: ["sender"],
    actions: ["summarize" as const],
    keyword: "摘要",
    autoExecute: true,
    autoReply: false,
    expiresAt: Date.now() + 60000,
    enabled: true,
  };
  await assert.rejects(w.updatePolicies(b.id, [policy]), /本项目/);
  await w.updatePolicies(a.id, [policy]);
  assert.equal(b.policies.length, 0);
  await w.associateProject(b.id, ["one"]);
  w.s.messages = [
    {
      id: "one:1",
      chatId: "one",
      seq: 1,
      senderId: "sender",
      senderName: "发送者",
      text: "需要摘要",
      time: Date.now() + 1,
      own: false, mentions: ["owner"],
    },
  ];
  let assistantPath = "";
  const historyMessage = {...w.s.messages[0]!, id:"one:history", own:true, time:Date.now()-1000};
  w.s.messages.unshift(historyMessage);
  host.triage = async (assistant, pending, _signal, history) => {
    assert.deepEqual(pending.map(m => m.id), ["one:1"]);
    assert.deepEqual(history, [historyMessage]);
    assistantPath = assistant.path;
    return [
      {
        title: "摘要",
        detail: "摘要",
        action: "summarize",
        messageIds: ["one:1"],
      },
    ];
  };
  await w.triage();
  assert.equal(assistantPath, b.assistant.path);
  assert.equal(w.s.todos[0]!.projectId, b.id);
  assert.equal(w.s.todos[0]!.policyId, undefined);
  assert.equal(sessions.length, 0);
});

test("execution target catalog excludes internal assistant workspaces", async (t) => {
  const { w, host, root } = await fixture(t);
  host.projects = async () => [
    {
      id: "old-assistant",
      name: "旧助理",
      path: join(root, "agents", "owner"),
    },
    {
      id: "project-assistant",
      name: "项目助理",
      path: join(root, "projects", "owner", "p"),
    },
    { id: "local", name: "真实项目", path: "/example/project" },
  ];
  assert.deepEqual(
    (await w.localProjects()).map((p) => p.id),
    ["local"],
  );
});

test("cloud project name comes from the selected catalog project and excludes the agent", async t => {
  const { w, host } = await fixture(t);
  host.openWorkspace = async () => assert.fail("cloud projects must not create local assistant workspaces");
  const project = { id: randomUUID(), name: "云端 / 算法" };
  const agent = { id: randomUUID(), name: "测试 Agent" };
  w.cloud.catalog = async () => ({ projects: [project], agents: [agent] });
  const p = await w.createProject({
    id: randomUUID(), target: { kind: "cloud", projectId: project.id, agentId: agent.id, name: "旧名称" },
    chatIds: [], provider: "test", model: "model",
  });
  assert.equal(p.name, project.name);
  assert.equal(p.target.name, project.name + " / " + agent.name);
  assert.equal(p.assistant.workspaceId, undefined);
  assert.deepEqual(await readdir(p.assistant.path), ["MEMORY.md"]);
});

test("host rename failure preserves the assistant name", async t => {
  const { w, host } = await fixture(t);
  const p = await w.createProject({ id: randomUUID(), target, chatIds: [], provider: "test", model: "model" });
  p.assistant.workspaceId = "legacy-assistant";
  host.renameWorkspace = async () => { throw Error("宿主不可用"); };
  await assert.rejects(w.updateAssistant(p.id, "新助理", "test", "model"), /宿主不可用/);
  assert.equal(p.assistant.name, target.name + " · 助理");
});

test("startup migrates the generated assistant title only on its matching host workspace", async t => {
  const {w,host}=await fixture(t);
  const p=await w.createProject({id:randomUUID(),target,chatIds:[],provider:"test",model:"model"});
  p.assistant.workspaceId="legacy-assistant";
  p.name="旧项目";
  p.assistant.name="旧项目助理";
  delete p.assistant.followProjectName;
  await w.store.save();
  const renames: string[][]=[];
  host.renameWorkspace=async(id,name)=>{renames.push([id,name]);};
  host.projects=async()=>[
    {id:"legacy-assistant",name:"旧项目助理",path:"/different/path"},
    {id:target.workspaceId,name:target.name,path:target.path},
  ];
  await w.init();
  assert.equal(w.s.projects[0]!.assistant.name,"旧项目 · 助理");
  assert.deepEqual(renames,[]);
  host.projects=async()=>[{id:"legacy-assistant",name:"旧项目助理",path:p.assistant.path}];
  await w.init();
  assert.deepEqual(renames,[[p.assistant.workspaceId,"旧项目 · 助理"]]);
});

test('first OA login can reach settings without platform SSO; DSH credential connects directly', async t => {
  const {w,cli}=await fixture(t);
  cli.login=async()=>{};w.bots.login=async()=>{};
  w.cloud.base='';
  w.bots.list=async()=>{assert.fail('not connected yet');};
  w.host.cloudSignIn=async()=>{assert.fail('DSH credential must bypass SSO');};
  await w.login('owner','fixture-password','blue');
  assert.deepEqual(w.s.bots,[]);
  let connected=false;
  w.cloud.connect=async(base,token,auth,owner)=>{
    assert.equal(token,'hkplug_fixture-only');assert.equal(auth,'bearer');assert.equal(owner,'owner');
    w.cloud.base=base;connected=true;return {projects:[],agents:[]};
  };
  w.bots.cloudLogin=async()=>{};w.bots.list=async()=>[];
  await w.login('owner','fixture-password','blue',undefined,'https://platform.example','hkplug_fixture-only');
  assert.ok(connected);
  assert.doesNotMatch(JSON.stringify(w.s),/hkplug_fixture-only|fixture-password/);
});
