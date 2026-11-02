import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { Store } from "../src/store.js";
import { Workbench } from "../src/workbench.js";
import { Cloud } from "../src/cloud.js";
import { DshHost } from "../src/dsh.js";
import { matchesRule } from "../src/controller.js";
import { projectRoute } from "../src/project-http.js";
import type {
  ControllerResult,
  DispatchRule,
} from "../src/controller-schema.js";
import type { Host, Message, WorkProject } from "../src/types.js";

const config = {
  provider: "test",
  model: "test-model",
  enabled: true,
  intervalSeconds: 30,
  maxWorkers: 3,
  preferences: "",
  rules: [] as DispatchRule[],
};
const message = (id: string, chatId = "group"): Message => ({
  id,
  chatId,
  seq: 1,
  senderId: "alice",
  senderName: "Alice",
  text: "请测试设备重连",
  time: Date.now(),
  own: false,
});
const draft = (m: Message, topic = "reconnect") => ({
  topic,
  title: topic,
  detail: "验证断线后重连",
  action: "test" as const,
  messageIds: [m.id],
  steps: ["复现断线", "执行重连测试"],
  suggestion: "交由测试项目执行",
  needsClarification: false,
});
const empty = (): ControllerResult => ({
  answer: "已整理",
  items: [],
  memories: [],
});
async function fixture(t: any) {
  const root = await mkdtemp(join(tmpdir(), "controller-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const starts: { textOnly?: boolean; prompt: string }[] = [];
  const host: Host = {
    available: true,
    projects: async () => [
      { id: "local", name: "本地测试", path: "/example/test" },
    ],
    models: async () => [{ provider: "test", id: "test-model", name: "Test" }],
    openWorkspace: async () => "controller-workspace",
    triage: async () => [],
    control: async (_a, _p, _s, id, onSession) => {
      await onSession(id ?? "main-session");
      return empty();
    },
    start: async (_t, _a, p, _r, created, textOnly) => {
      starts.push({ textOnly, prompt: p });
      const id = randomUUID();
      await created(id);
      return id;
    },
    observe: async () => ({ state: "running" }),
  };
  const cli = {
    call: async (_args: string[]): Promise<any> => ({ data: [] }),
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
  w.s.account = { username: "owner", network: "blue" };
  w.s.owner = "owner";
  const local: WorkProject = {
    id: randomUUID(),
    name: "本地测试",
    target: {
      kind: "local",
      workspaceId: "local",
      path: "/example/test",
      name: "本地测试",
    },
    assistant: {
      name: "测试助理",
      path: root,
      workspaceId: "local",
      provider: "test",
      model: "test-model",
    },
    createdAt: Date.now(),
    policies: [],
    botMessages: [],
    memory: "",
  };
  w.s.projects.push(local);
  const p = await w.controller.configure(config);
  p.controller!.since = 0;
  w.s.chats = [
    {
      id: "group",
      name: "测试群",
      kind: "group",
      lastTime: Date.now(),
      latestSeq: 1,
      preview: "",
      unread: 0,
    },
  ];
  const rule = (targetProjectId = local.id): DispatchRule => ({
    id: randomUUID(),
    name: "测试派发",
    chatIds: ["group"],
    senderIds: ["alice"],
    actions: ["test"],
    keyword: "测试",
    expiresAt: Date.now() + 60000,
    enabled: true,
    allowTools: true,
    targetProjectId,
  });
  return { w, root, host, cli, p, local, starts, rule };
}

test("controller is singleton; concurrent UI and HikBot turns reuse one persisted session", async (t) => {
  const { w, host, p, root } = await fixture(t);
  let active = 0,
    max = 0;
  const sessions: (string | undefined)[] = [];
  host.control = async (_a, prompt, _s, id, save) => {
    active++;
    max = Math.max(max, active);
    sessions.push(id);
    await save(id ?? "one-session");
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(JSON.parse(prompt).owner, "owner");
    active--;
    return empty();
  };
  assert.equal((await w.controller.configure(config)).id, p.id);
  await Promise.all([
    w.controller.run("我的习惯"),
    w.botCommand(p, {
      id: "bot-1",
      text: "查看进展",
      sender: "owner",
      session: "owner",
      unsupported: false,
    }),
  ]);
  assert.equal(max, 1);
  assert.deepEqual(sessions, [undefined, "one-session"]);
  assert.equal(w.s.projects.filter((p) => p.controller).length, 1);
  assert.equal(
    JSON.parse(await readFile(join(root, "state.json"), "utf8")).projects[0]
      .chatSessionId,
    "one-session",
  );
});

test("history enriches one todo, independent tasks from one message survive, completed work stays closed", async (t) => {
  const { w, host, p } = await fixture(t);
  const a = message("a");
  w.s.messages.push(a);
  host.control = async () => ({
    ...empty(),
    items: [draft(a), draft(a, "independent")],
  });
  await w.controller.run();
  assert.equal(w.s.todos.length, 2);
  const first = w.s.todos[0]!,
    b = message("b", "private");
  w.s.chats.push({ ...w.s.chats[0]!, id: "private", kind: "direct" });
  w.s.messages.push(b);
  host.control = async (_a, prompt) => {
    const input = JSON.parse(prompt);
    assert.equal(input.existingTodos.length, 2);
    return {
      ...empty(),
      items: [{ ...draft(b), todoId: first.id, detail: "补充固件版本" }],
    };
  };
  p.controller!.lastRun = 0;
  await w.controller.run();
  assert.equal(w.s.todos.length, 2);
  assert.equal(first.detail, "补充固件版本");
  assert.deepEqual(first.messageIds, ["a", "b"]);
  first.state = "done";
  w.s.messages.push(message("c", "private"));
  p.controller!.lastRun = 0;
  host.control = async () => ({
    ...empty(),
    items: [{ ...draft(message("c", "private")), todoId: first.id }],
  });
  await w.controller.run();
  assert.equal(first.state, "done");
  assert.equal(w.s.todos.length, 2);
});

test("all model output is validated before committing any todo or habit; failed sources are not marked processed", async (t) => {
  const { w, host, p } = await fixture(t);
  const a = message("a");
  w.s.messages.push(a);
  host.control = async () => ({
    ...empty(),
    items: [draft(a), draft(message("forged"), "bad")],
  });
  await assert.rejects(w.controller.run(), /来源无效/);
  assert.equal(w.s.todos.length, 0);
  assert.equal(w.s.triaged.length, 0);
  p.controller!.phase = "idle";
  host.control = async () => ({
    ...empty(),
    items: [draft(a)],
    memories: [{ fact: "用户偏好", messageIds: [a.id] }],
  });
  await assert.rejects(w.controller.run(), /本人证据/);
  assert.equal(w.s.todos.length, 0);
});

test("owner habits and execution history persist with evidence and are visible to later conversation", async (t) => {
  const { w, host, p, root } = await fixture(t);
  host.control = async (_a, prompt, _s, id, save) => {
    await save(id ?? "session");
    const input = JSON.parse(prompt);
    return {
      ...empty(),
      memories: [
        { fact: "先测试再改代码", messageIds: [input.newMessages[0].id] },
      ],
    };
  };
  await w.controller.run("先测试再改代码");
  const reloaded = new Store(root);
  await reloaded.load();
  assert.equal(
    reloaded.state.projects[0]!.controller!.memories[0]!.fact,
    "先测试再改代码",
  );
  assert.match(
    await readFile(join(p.assistant.path, "MEMORY.md"), "utf8"),
    /先测试再改代码/,
  );
  host.control = async (_a, prompt) => {
    assert.equal(JSON.parse(prompt).memories.length, 1);
    assert.ok(Array.isArray(JSON.parse(prompt).workHistory));
    return empty();
  };
  await w.controller.run("我的习惯是什么");
});

test("automatic code/test dispatch uses existing local DSH worker, snapshots the rule and never launches twice", async (t) => {
  const { w, host, p, local, starts, rule } = await fixture(t);
  const a = message("a");
  w.s.messages.push(a);
  p.controller!.rules = [rule()];
  host.control = async () => ({ ...empty(), items: [draft(a)] });
  await w.controller.run();
  assert.equal(starts.length, 1);
  assert.equal(starts[0]!.textOnly, false);
  assert.match(starts[0]!.prompt, /复现断线/);
  assert.equal(w.s.todos[0]!.projectId, local.id);
  assert.equal(w.s.runs[0]!.dispatch!.rule.name, "测试派发");
  p.controller!.rules[0]!.name = "changed";
  assert.equal(w.s.runs[0]!.dispatch!.rule.name, "测试派发");
  await assert.rejects(
    w.dispatchController(w.s.todos[0]!.id, local.id),
    /状态无效/,
  );
  assert.equal(starts.length, 1);
});

test("automatic cloud dispatch requires tool permission and calls the existing cloud worker adapter", async (t) => {
  const { w, host, p, local, rule, starts } = await fixture(t);
  const cloudProject = structuredClone(local);
  cloudProject.id = randomUUID();
  cloudProject.target = {
    kind: "cloud",
    projectId: randomUUID(),
    agentId: randomUUID(),
    name: "云测试",
  };
  w.s.projects.push(cloudProject);
  w.cloud.catalog = async () => ({
    projects: [
      {
        id:
          cloudProject.target.kind === "cloud"
            ? cloudProject.target.projectId
            : "",
        name: "云测试",
      },
    ],
    agents: [
      {
        id:
          cloudProject.target.kind === "cloud"
            ? cloudProject.target.agentId
            : "",
        name: "测试Agent",
      },
    ],
  });
  let calls = 0;
  w.cloud.start = async () => {
    calls++;
    return "cloud-session";
  };
  const r = rule(cloudProject.id);
  await assert.rejects(
    w.controller.configure({ ...config, rules: [{ ...r, allowTools: false }] }),
    /明确允许/,
  );
  p.controller!.rules = [r];
  const a = message("a");
  w.s.messages.push(a);
  host.control = async () => ({ ...empty(), items: [draft(a)] });
  await w.controller.run();
  assert.equal(calls, 1);
  assert.equal(starts.length, 0);
  assert.equal(w.s.runs[0]!.sessionId, "cloud-session");
});

test("rules revalidate every source and action; text-only rules retain real tool restrictions", async (t) => {
  const { w, host, p, local, starts, rule } = await fixture(t);
  const a = message("a");
  w.s.messages.push(a);
  host.control = async () => ({
    ...empty(),
    items: [{ ...draft(a), action: "summarize" }],
  });
  await w.controller.run();
  const todo = w.s.todos[0]!,
    r = { ...rule(), actions: ["summarize" as const], allowTools: false };
  assert.equal(matchesRule(r, todo, [a]), true);
  for (const changed of [
    { senderId: "mallory" },
    { own: true },
    { chatId: "other" },
    { text: "no keyword" },
  ])
    assert.equal(matchesRule(r, todo, [{ ...a, ...changed }]), false);
  assert.equal(matchesRule({ ...r, expiresAt: 1 }, todo, [a]), false);
  assert.equal(matchesRule({ ...r, enabled: false }, todo, [a]), false);
  p.controller!.rules = [{ ...r, enabled: false }];
  await assert.rejects(w.dispatchController(todo.id, local.id, r.id), /已失效/);
  p.controller!.rules = [r];
  await w.dispatchController(todo.id, local.id, r.id);
  assert.equal(starts[0]!.textOnly, true);
});

test("worker capacity queues pending work and releases it after the previous result; unrelated projects do not duplicate starts", async (t) => {
  const { w, host, p, starts, rule } = await fixture(t);
  p.controller!.maxWorkers = 1;
  p.controller!.rules = [rule()];
  const a = message("a");
  w.s.messages.push(a);
  host.control = async () => ({
    ...empty(),
    items: [draft(a), draft(a, "second")],
  });
  await w.controller.run();
  assert.equal(starts.length, 1);
  assert.equal(w.s.todos[1]!.state, "pending");
  host.observe = async () => ({ state: "done", result: "测试通过" });
  await w.monitor();
  p.controller!.lastRun = 0;
  await w.controller.run();
  assert.equal(starts.length, 2);
  assert.equal(w.s.todos[0]!.state, "done");
});

test("all unbound private/group chats are scanned; one failed chat preserves its cursor without starving others", async (t) => {
  const { w, cli, p } = await fixture(t);
  w.inbox.sync = async () => {};
  let fail = true;
  const calls: string[][] = [];
  cli.call = async (args) => {
    calls.push(args);
    const chat = args[3];
    if (args[1] === "chat-list")
      return {
        data:
          args.length > 2
            ? []
            : [
                {
                  chatNo: "group",
                  chatName: "群",
                  chatType: "GROUP",
                  lastChatTime: Date.now(),
                },
                {
                  chatNo: "direct",
                  chatName: "私聊",
                  chatType: "SINGLE",
                  lastChatTime: Date.now(),
                },
              ],
      };
    if (args[1] === "detail") {
      if (chat === "group" && fail) throw new Error("offline");
      return { data: { msgCurrSeq: 1 } };
    }
    if (args[1] === "messages")
      return {
        data: [
          {
            seqId: 1,
            senderUid: "alice",
            content: "请测试设备重连",
            gmtCreated: Date.now(),
          },
        ],
      };
    return { data: [] };
  };
  await w.sync();
  await w.controller.run();
  assert.equal(w.s.cursors.group, undefined);
  assert.equal(w.s.cursors.direct, 1);
  assert.match(w.s.lastError!, /待重试/);
  fail = false;
  p.controller!.lastRun = 0;
  await w.sync();
  await w.controller.run();
  assert.equal(w.s.cursors.group, 1);
  assert.equal(w.s.lastError, undefined);
  assert.equal(w.s.messages.length, 2);
  assert.equal(
    calls.filter((c) => c[1] === "messages" && c[3] === "direct").length,
    1,
  );
});

test("restart holds interrupted controller turns and uncertain dispatches for review", async (t) => {
  const { w, p, root } = await fixture(t);
  p.controller!.phase = "running";
  w.s.runs.push({
    id: "uncertain",
    todoIds: [],
    target: p.target,
    state: "queued",
    createdAt: 1,
    requestId: "request",
  });
  await w.store.save();
  const s = new Store(root);
  await s.load();
  assert.equal(s.state.projects[0]!.controller!.phase, "error");
  assert.equal(s.state.runs[0]!.state, "unknown");
});

test("controller HTTP boundary rejects extra execution fields and invalid worker limits", async (t) => {
  const { w } = await fixture(t);
  await assert.rejects(
    projectRoute(w, "controller/configure", false, {
      ...config,
      maxWorkers: 0,
    }),
  );
  await assert.rejects(
    projectRoute(w, "controller/chat", false, {
      text: "do work",
      target: "hidden",
    }),
  );
  await assert.rejects(
    projectRoute(w, "controller/dispatch", false, {
      id: "todo",
      targetProjectId: randomUUID(),
      ruleId: "forged",
    }),
  );
});

test("DSH controller turns resume the same session after host reload and restrict tools before every prompt", async (t) => {
  const { root, p } = await fixture(t);
  let createCount = 0,
    resumeCount = 0;
  let handler: any;
  let restricted = false;
  const agent = {
    ctx: {
      tools: {
        restrict: ({ allow }: any) => {
          restricted = allow.length === 0;
        },
        guard: () => {},
      },
    },
  };
  const ctx = {
    on: (_e: string, fn: any) => {
      handler = fn;
    },
    agents: { get: () => agent },
    llm: {
      resolveCallConfig: async () => ({
        provider: "test",
        model: "test-model",
      }),
    },
    sessionController: {
      agents: {
        resolveAgent: async () => {
          resumeCount++;
          return { agent };
        },
        selectForNextRequest: () => {},
      },
      create: async () => {
        createCount++;
        return { sessionId: "singleton" };
      },
      cancel: async () => {},
      prompt: async ({ sessionId }: any) => {
        assert.equal(restricted, true);
        restricted = false;
        handler(
          { id: sessionId },
          {
            type: "assistant/message",
            data: {
              message: {
                content: [{ type: "text", text: JSON.stringify(empty()) }],
              },
            },
          },
        );
        handler(
          { id: sessionId },
          { type: "turn/end", data: { reason: { kind: "completed" } } },
        );
      },
    },
  };
  let saved: string | undefined;
  const save = async (id: string) => {
    saved = id;
  };
  const a = new DshHost(ctx, root, resolve("."));
  await a.control(p.assistant, "{}", new AbortController().signal, saved, save);
  const b = new DshHost(ctx, root, resolve("."));
  await b.control(p.assistant, "{}", new AbortController().signal, saved, save);
  assert.equal(createCount, 1);
  assert.equal(resumeCount, 1);
  assert.equal(saved, "singleton");
});

test("unsettled tasks and disabled controller cannot automatically dispatch", async (t) => {
  const { w, p, host, rule, local, starts } = await fixture(t);
  const a = message("a");
  w.s.messages.push(a);
  p.controller!.rules = [rule()];
  host.control = async () => ({
    ...empty(),
    items: [{ ...draft(a), needsClarification: true }],
  });
  await w.controller.run();
  assert.equal(starts.length, 0);
  const todo = w.s.todos[0]!;
  todo.needsClarification = false;
  p.controller!.enabled = false;
  await assert.rejects(
    w.dispatchController(todo.id, local.id, p.controller!.rules[0]!.id),
    /已失效/,
  );
});

test("changing the HikBot binding during a controller turn discards its result", async (t) => {
  const { w, p, host } = await fixture(t);
  p.bot = {
    channelId: "channel",
    appId: "app",
    mode: "local",
    state: "online",
  };
  host.control = async (_a, prompt) => {
    p.bot = undefined;
    return { ...empty(), items: [draft(JSON.parse(prompt).newMessages[0])] };
  };
  await assert.rejects(
    w.botCommand(p, {
      id: "id",
      sender: "owner",
      session: "owner",
      text: "请测试",
      unsupported: false,
    }),
    /状态已变化/,
  );
  assert.equal(w.s.todos.length, 0);
});
