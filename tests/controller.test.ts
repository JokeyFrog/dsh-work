import test from "node:test";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { writeNodeCli } from "./node-cli-fixture.js";
import { randomUUID } from "node:crypto";
import { Store } from "../src/store.js";
import { Workbench } from "../src/workbench.js";
import { Cloud } from "../src/cloud.js";
import { DshHost } from "../src/dsh.js";
import { communicationStyle, contextState } from "../src/controller-context.js";
import { updateCommunicationStyle } from "../src/communication-style.js";
import { inputBudget, allocateTokens, contextComplexity } from "../src/context-budget.js";
import { evidenceAspects, evidenceCoverageSchema } from "../src/controller-schema.js";
import { lifecycleState, reconcileLifecycle, nextLifecycleEvent } from "../src/controller-lifecycle.js";
import { matchesRule } from "../src/controller.js";
import { projectRoute } from "../src/project-http.js";
import type {
  ControllerResult,
  DispatchRule,
} from "../src/controller-schema.js";
import type { ControllerConfiguration, Host, Message, Reply, Todo, WorkProject } from "../src/types.js";

const config = {
  provider: "test",
  model: "test-model",
  enabled: true,
  autoReplyEnabled: true,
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
  mentions: ["owner"],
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
  coverage: evidenceCoverageSchema.parse(Object.fromEntries(evidenceAspects.map(key => [key, {status:"not_needed",reason:"合成场景已给出明确输入，无此方面的待查事实",sourceIds:[]}]))),
  items: [],
  memories: [],
});
const countTokens = (value: unknown) => Math.ceil((typeof value === "string" ? value : JSON.stringify(value)).length / 4) + 8;
const tokenMeter = { estimateMessage: (message: any) => message.content.reduce((sum: number, b: any) => sum + Math.ceil((b.text ?? JSON.stringify(b)).length / 4) + 4, 4) };
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>(r => { resolve = r; });
  return { promise, resolve };
};
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4ioAAAAASUVORK5CYII=", "base64");
const imageMessage = (id: string): Message => ({ ...message(id), text: "", attachment: {
  key: "im:" + id, source: "im", kind: "image", name: "截图.png", size: png.length, fileId: id,
} });
// Script the model's explicit read requests before its final business response.
function askFor(host: Host, requests: (input: any) => NonNullable<ControllerResult["contextRequests"]>) {
  const finish = host.control!;
  host.control = async (assistant, prompt, signal) => {
    const input = JSON.parse(prompt);
    if (input.mode === "message-turn") {
      const done = new Set(input.retrieval.responses.map((r: any) => JSON.stringify(r.request)));
      const remaining = requests(input).filter(q => !done.has(JSON.stringify(q)));
      if (remaining.length) return { ...empty(), contextRequests: remaining.slice(0, 3) };
    }
    return finish(assistant, prompt, signal);
  };
}
const around = (input: any): NonNullable<ControllerResult["contextRequests"]> => [{kind:"around",messageId:input.newMessages[0].id,before:30,after:15}];
async function fixture(t: any, configuration: ControllerConfiguration = config) {
  const root = await mkdtemp(join(tmpdir(), "controller-"));
  const starts: { textOnly?: boolean; prompt: string }[] = [];
  const host: Host = {
    available: true,
    countTokens,
    projects: async () => [
      { id: "local", name: "本地测试", path: "/example/test" },
    ],
    models: async () => [{ provider: "test", id: "test-model", name: "Test" }],
    openWorkspace: async () => "controller-workspace",
    triage: async () => [],
    control: async () => empty(),
    reviewOwnerAttention: async () => ({ needed: true, withinScope: true, questionsSupported: true, reviewSupported:true, reason: '合成场景的原事项确实需要本人决定' }),
    reviewTodoIdentity: async () => ({sameTodo:true,reason:"合成场景明确为同一请求的后续"}),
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
  t.after(async () => {
    w.stop();
    while (w.s.triageActive) await new Promise(r => setImmediate(r));
    await Promise.allSettled([(w.controller as any).maintenance, (w.controller as any).messageBatch, (w.controller as any).supervising, (w.controller as any).draining, (w.controller as any).messageDrain, (w.controller as any).reviewDrain, (w.controller as any).reviewBatch, (w.controller as any).publication, (w.controller as any).advancing, ...(w as any).observations.values(), ...(w as any).sourceClarificationChecks.values()].filter(Boolean));
    await w.store.save();
    await rm(root, { recursive: true, force: true });
  });
  w.delivery={resume:async(_root,_target,_todo,_id,d)=>structuredClone(d),prepare:async(_root,_target,todo,runId)=>({path:root,branch:"codex/work-"+todo.id.slice(0,12)+"-"+runId.slice(0,8),targetBranch:"develop",remote:"git@example.test:team/repo.git",state:"prepared",checks:[{cwd:"",command:"test",args:[]}]}),
    publish:async(d)=>{d.state="submitted";d.url="https://example.test/team/repo/-/merge_requests/1";return {url:d.url,branch:d.branch,targetBranch:d.targetBranch,commit:"verified-commit"};}};
  await w.init();
  // Most fixtures exercise extraction with local context; remote expansion has a dedicated test.
  w.history = async () => [];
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
  const p = await w.controller.configure(configuration);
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

test("message evidence search bounds unrelated source scans so workbench reads remain responsive", async t => {
  const {w,p,host,local}=await fixture(t);
  const {retrieveControllerRound}=await import("../src/controller-retrieval.js");
  const anchor=message("search-anchor");
  w.s.chats.push({...w.s.chats[0]!,id:"foreign"});
  let sourceReads=0,checking=true;
  w.s.messages=[anchor,...Array.from({length:2500},(_,i)=>({...message("history-"+i,"foreign"),mentions:[],
    get id(){if(checking)assert.ok(++sourceReads<=100000,"evidence search repeatedly scans unrelated todo sources");return "history-"+i;},
  }))];
  w.s.todos=Array.from({length:100},(_,i)=>({...draft(anchor),id:"unrelated-"+i,chatId:"elsewhere",senderId:"alice",senderName:"Alice",state:"pending" as const,createdAt:1,target:local.target,
    messageIds:Array.from({length:10},(_,j)=>"archived-"+i+"-"+j),
  }));
  host.countTokens=()=>1;
  let calls=0;
  host.control=async(_a,json)=>{
    const input=JSON.parse(json);calls++;
    if(calls===1)return {...empty(),contextRequests:[{kind:"search",scope:"messages",query:"no matching evidence"}]};
    assert.equal(input.retrieval.responses[0].count,0);
    assert.deepEqual(input.history,[],"unmentioned foreign group messages remain inaccessible");
    return empty();
  };
  try {
    await retrieveControllerRound(w,p,[anchor],new AbortController().signal);
    assert.equal(calls,2);
    assert.ok(sourceReads<100000);
  } finally {checking=false;}
});

test("running settings save immediately, survive reload and apply only to the next queued task", async t => {
  const { w, p, host, root } = await fixture(t);
  host.models = async () => [{provider:"test",id:"test-model",name:"Old"}, {provider:"test",id:"next-model",name:"Next"}];
  const entered = deferred(), release = deferred();
  const seen: { model: string; preferences: string }[] = [];
  host.control = async (assistant, prompt, _signal, _instructions, onOutput) => {
    seen.push({model:assistant.model, preferences:JSON.parse(prompt).preferences});
    if (seen.length === 1) { onOutput?.("正在核对当前对话"); entered.resolve(); await release.promise; }
    return empty();
  };
  const first = w.controller.run("先处理当前任务");
  await entered.promise;
  const started = p.controller!.lastStartedAt;
  await w.controller.configure({...config,model:"next-model",preferences:"新的处理习惯",intervalSeconds:90,maxWorkers:2});
  assert.equal(p.controller!.phase,"running"); assert.equal(p.controller!.lastStartedAt,started);
  assert.equal(p.assistant.model,"test-model"); assert.equal(p.controller!.preferences,"");
  assert.equal(p.controller!.pendingConfiguration?.model,"next-model");
  const saved = new Store(root); await saved.load();
  assert.equal(saved.state.projects.find(row=>row.id===p.id)!.controller!.pendingConfiguration?.model,"next-model");
  await assert.rejects(w.controller.configure({...config,model:"missing-model"}),/模型/);
  assert.equal(p.controller!.pendingConfiguration?.model,"next-model");
  const second = w.controller.run("接着处理下一次任务");
  assert.equal(seen.length,1);
  release.resolve(); await first; await second;
  assert.deepEqual(seen,[{model:"test-model",preferences:""},{model:"next-model",preferences:"新的处理习惯"}]);
  assert.equal(p.controller!.pendingConfiguration,undefined);
  assert.equal(p.controller!.maxWorkers,2);
});

test("activity exposes only the current conversation, bounds output and clears on success, failure and logout", async t => {
  const { w, host, p } = await fixture(t);
  const entered = deferred(), release = deferred();
  w.s.messages.push({...message("active-message"),text:"请核对这条对话"});
  host.control = async (_a,_p,_s,_i,onOutput) => { onOutput?.("输出片段".repeat(500)); entered.resolve(); await release.promise; return empty(); };
  const pending = w.controller.run(); await entered.promise;
  const activity = w.controller.activity!;
  assert.equal(activity.kind, "messages");
  assert.equal(activity.messages[0]!.chatName,"测试群"); assert.equal(activity.messages[0]!.text,"请核对这条对话");
  assert.equal(activity.output.length,1000);
  assert.deepEqual(w.controller.currentActivities, [activity]);
  const account = w.s.account; w.s.account=undefined;
  assert.equal(w.controller.activity,undefined);
  w.s.account=account;
  release.resolve(); await pending;
  assert.equal(w.controller.activity,undefined);
  assert.deepEqual(w.controller.currentActivities, []);
  p.controller!.lastFinishedAt=0;
  host.control=async()=>{ assert.ok(w.controller.activity); throw Error("fixture stream error"); };
  await assert.rejects(w.controller.run("失败任务"),/fixture stream error/);
  assert.equal(w.controller.activity,undefined);
  assert.deepEqual(w.controller.currentActivities, []);
});

test("DSH progress streams text, honors completed blocks and excludes reasoning",async t=>{
  const {root,p}=await fixture(t); const text=JSON.stringify(empty()), updates:string[]=[];
  const host=new DshHost({tokenMeter,on(){},llm:{resolveModelInfo:async()=>({context:{contextWindow:131072}}),stream:async function*(){
    yield {type:"reasoning-delta",text:"private reasoning"};
    yield {type:"text-delta",index:0,text:"provisional"};
    yield {type:"block-end",index:0,block:{type:"text",text}};
    yield {type:"finish",reason:{kind:"stop"}};
  }}},root,resolve("."));
  await host.control(p.assistant,"{}",new AbortController().signal,undefined,value=>updates.push(value));
  assert.equal(updates[0],"provisional"); assert.equal(updates.at(-1),text.slice(-1000));
  assert.ok(updates.every(value=>!value.includes("private reasoning")));
});

test("controller is singleton; concurrent UI and HikBot turns reuse one persisted session", async (t) => {
  const { w, host, p, root } = await fixture(t);
  let active = 0,
    max = 0;
  host.ensureControllerSession = async (_a,id,save) => { await save(id ?? "one-session"); return id ?? "one-session"; };
  host.control = async (_a, prompt) => {
    active++;
    max = Math.max(max, active);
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
  assert.equal(w.s.projects.filter((p) => p.controller).length, 1);
  assert.equal(
    JSON.parse(await readFile(join(root, "state.json"), "utf8")).projects[0]
      .chatSessionId,
    "one-session",
  );
});

test("history enriches one todo, independent tasks from one message survive, completed work stays closed", async (t) => {
  const { w, host, p } = await fixture(t);
  let now=Date.now();t.mock.method(Date,"now",()=>now);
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
  w.s.messages.push(b);now+=3000;
  host.control = async (_a, prompt) => {
    const input = JSON.parse(prompt);
    assert.equal(input.existingTodos.length, 1);
    return {
      ...empty(),
      items: [{ ...draft(b), todoId: first.id, detail: "补充固件版本" }],
    };
  };
  askFor(host, () => [{kind:"todo",id:first.id}]);
  p.controller!.lastFinishedAt = 0;
  await w.controller.run();
  assert.equal(w.s.todos.length, 2);
  assert.equal(first.detail, "补充固件版本");
  assert.deepEqual(first.messageIds, ["a", "b"]);
  first.state = "done";
  w.s.messages.push(message("c", "private"));now+=3000;
  p.controller!.lastFinishedAt = 0;
  host.control = async () => ({
    ...empty(),
    items: [{ ...draft(message("c", "private")), todoId: first.id }],
  });
  askFor(host, () => [{kind:"todo",id:first.id}]);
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
  p.controller!.lastFinishedAt = 0; contextState(p).messageRetries = {}; contextState(p).maintenanceRetryAt=0;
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
  host.control = async (_a, prompt) => {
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
  await w.setTodoAutoProgress(w.s.todos.map(t => t.id), true);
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

test("automatic cloud code dispatch stays pending because isolated PR delivery is local only", async (t) => {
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
  await w.setTodoAutoProgress(w.s.todos.map(t => t.id), true);
  assert.equal(calls, 0);
  assert.equal(starts.length, 0);
  assert.equal(w.s.runs.length, 0);
  assert.equal(w.s.todos[0]!.state, "pending");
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
  await w.setTodoAutoProgress([todo.id], true);
  assert.equal(starts[0]!.textOnly, true);
});

test("worker capacity releases after a malformed report without falsely declaring code delivered", async (t) => {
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
  await w.setTodoAutoProgress(w.s.todos.map(t => t.id), true);
  assert.equal(starts.length, 1);
  assert.equal(w.s.todos[1]!.state, "pending");
  await assert.rejects(w.dispatchController(w.s.todos[1]!.id,p.controller!.rules[0]!.targetProjectId,p.controller!.rules[0]!.id),/独立工作副本/);
  host.observe = async () => ({ state: "done", result: "测试通过" });
  await w.monitor();
  p.controller!.lastFinishedAt = 0;
  await w.controller.run();
  assert.equal(starts.length, 2);
  assert.equal(w.s.todos[0]!.state, "failed");
  assert.equal(w.s.todos[0]!.progression?.errorKind, "report");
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
            atWho: "owner",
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
  p.controller!.lastFinishedAt = 0;
  await w.sync();
  await w.controller.run();
  assert.equal(w.s.cursors.group, 1);
  assert.equal(w.s.lastError, undefined);
  assert.equal(w.s.messages.length, 2);
  assert.equal(
    calls.filter((c) => c[1] === "messages" && c[3] === "direct").length,
    1,
  );
  await w.store.save();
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
    model: {select() {}, current: () => ({provider:"test",model:"test"})},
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
      rename: async ({title}: {title: string}) => assert.equal(title,"主控 Agent"),
      agents: {
        resolveAgent: async () => {
          resumeCount++;
          return { agent };
        },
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
  await a.ensureControllerSession(p.assistant, saved, save);
  await a.controllerNotice(p.assistant, saved!, "你好", new AbortController().signal);
  const b = new DshHost(ctx, root, resolve("."));
  await b.ensureControllerSession(p.assistant, saved, save);
  await b.controllerNotice(p.assistant, saved!, "整理完成", new AbortController().signal);
  assert.equal(createCount, 1);
  assert.equal(resumeCount, 4);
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


test("background extraction uses the selected model without creating visible sessions", async t => {
  const {root, p} = await fixture(t);
  const ctx = {tokenMeter,on: () => {}, llm: {resolveModelInfo:async()=>({context:{contextWindow:131072}}),stream: async function* (input: any) {
    assert.equal(input.model, "test-model");
    assert.deepEqual(input.tools, []);
    yield {type:"text-delta", text:JSON.stringify(empty())};
    yield {type:"finish", reason:{kind:"stop"}};
  }}};
  const host = new DshHost(ctx, root, resolve("."));
  assert.deepEqual(await host.control(p.assistant,"{}",new AbortController().signal),empty());
});

test("configuration creates one native session, greets once, imports history without automatic execution", async t => {
  const {w, host, p, starts, rule} = await fixture(t);
  host.controllerHistory = async () => [];
  host.createControllerSession = async (_a, id) => id;
  let creates=0, greetings=0;
  host.ensureControllerSession = async (_a,id,save) => { if (!id) {creates++; await save("native");} return id ?? "native"; };
  host.controllerNotice = async () => {greetings++;};
  p.chatSessionId = undefined;
  p.controller!.historyImportedAt = undefined;
  const before = message("historical"); before.time=Date.now()-86400000;
  w.s.messages.push(before);
  w.s.cursors.group=100;
  await w.controller.configure({...config,rules:[rule()]});
  await w.controller.initialize();
  await w.controller.initialize();
  assert.equal(creates,1); assert.equal(greetings,1);
  p.controller!.phase = "error";
  p.controller!.error = "上次整理中断，请在主控对话核对后重试";
  await w.controller.initialize();
  assert.equal(p.controller!.phase,"idle");
  assert.equal(greetings,1);
  p.controller!.phase = "error";
  p.controller!.error = "模型连接失败";
  await w.controller.configure({...config,rules:[rule()]});
  await w.controller.initialize();
  assert.equal(p.controller!.phase,"idle");
  assert.equal(p.controller!.error,undefined);
  assert.equal(w.s.cursors.group,undefined);
  host.control = async () => ({...empty(),items:[draft(before)]});
  await w.controller.run();
  assert.equal(w.s.todos.length,1); assert.equal(starts.length,0);
  w.s.account = undefined;
  host.ensureControllerSession = async () => assert.fail("logged-out startup must not resume the previous account's controller");
  await w.controller.initialize();
});

test("native user input is processed once, internal notices and cancelled turns are excluded", async t => {
  const {root,p} = await fixture(t);
  let event: (session:any,event:any)=>void;
  const input:string[]=[];
  const agent={model:{select(){},current:()=>({provider:"test",model:"test"})},ctx:{tools:{restrict:()=>{},guard:()=>{}}}};
  const ctx={on:(_name:string,fn:any)=>event=fn,llm:{resolveCallConfig:async()=>({provider:'test',model:'test-model'})},sessionController:{rename:async()=>{},agents:{resolveAgent:async()=>({agent})},cancel:async()=>{},prompt:async({sessionId,requestId,content}:any)=>{
    event({id:sessionId},{type:'user/message',data:{content,source:{kind:'user',rpcId:requestId}}});
    event({id:sessionId},{type:'user/message',data:{content:[{type:'text',text:'用户补充'}],source:{kind:'user',rpcId:'native-input'}}});
    event({id:sessionId},{type:'assistant/message',data:{message:{content:[{type:'text',text:'已收到'}]}}});
    event({id:sessionId},{type:'turn/end',data:{reason:{kind:'completed'}}});
  }}};
  const host=new DshHost(ctx,root,resolve('.'));
  host.onControllerMessage((_id,text)=>input.push(text));
  await host.ensureControllerSession(p.assistant,'native',async()=>{});
  await host.controllerNotice(p.assistant,'native','后台通知',new AbortController().signal);
  assert.deepEqual(input,['用户补充']);
  event!({id:'native'},{type:'user/message',data:{content:[{type:'text',text:'取消的请求'}],source:{kind:'user',rpcId:'cancelled'}}});
  event!({id:'native'},{type:'turn/end',data:{reason:{kind:'aborted'}}});
  assert.deepEqual(input,['用户补充']);
});

test("controller structured requests inherit the current DSH model output setting", async t => {
  const {root,p}=await fixture(t);
  let configured: number | undefined = 64000;
  const dsh=new DshHost({tokenMeter,on(){},llm:{
    resolveModelInfo:async()=>({context:{contextWindow:1000000},defaultMaxTokens:configured}),
    stream:async function* (input:any){
      assert.equal(input.maxTokens,configured);
      assert.deepEqual(input.tools,[]);
      yield {type:'text-delta',text:JSON.stringify(empty())};
      yield {type:'finish',reason:{kind:'stop'}};
    },
  }},root,resolve('.'));
  for (const maxTokens of [64000,32768,undefined]) {
    configured=maxTokens;
    await dsh.control(p.assistant,'{}',new AbortController().signal);
  }
});

test("controller input uses the full DSH window with only its configured output reservation", async t => {
  const {root,p}=await fixture(t);
  let capacity=1000000,calls=0;
  const dsh=new DshHost({on(){},tokenMeter:{estimateMessage:(m:any)=>m.role==='system'?100:800000},llm:{
    resolveModelInfo:async()=>({context:{contextWindow:capacity},defaultMaxTokens:64000}),
    stream:async function*(){calls++;yield {type:'text-delta',text:JSON.stringify(empty())};yield {type:'finish',reason:{kind:'stop'}};},
  }},root,resolve('.'));
  assert.equal(await dsh.controllerBudget(p.assistant),936000);
  await dsh.control(p.assistant,'完整输入',new AbortController().signal);
  assert.equal(calls,1);
  capacity=700000;
  await assert.rejects(dsh.control(p.assistant,'完整输入',new AbortController().signal),/超过 token 预算/);
  assert.equal(calls,1);
});

test("configured output is reserved when assembling and sending controller context", async t => {
  const {root,w,p,host}=await fixture(t);
  let configured=64000;
  let calls=0;
  const dsh=new DshHost({tokenMeter,on(){},llm:{
    resolveModelInfo:async()=>({context:{contextWindow:1000000},defaultMaxTokens:configured}),
    stream:async function* (){
      calls++;
      yield {type:'text-delta',text:JSON.stringify(empty())};
      yield {type:'finish',reason:{kind:'stop'}};
    },
  }},root,resolve('.'));
  host.controllerBudget=assistant=>dsh.controllerBudget(assistant);
  host.control=(...args)=>dsh.control(...args);
  await w.controller.run('请深入分析跨模块根因');
  assert.equal(p.controller!.context!.lastBudget!.ceiling,inputBudget(1000000,64000)-dsh.countTokens(await readFile('agent/controller.md','utf8'))-512);
  configured=32768;
  assert.equal(await w.controller.sessions.budget(),inputBudget(1000000,32768));
  configured=64000;
  const boundary=new DshHost({on(){},tokenMeter:{estimateMessage:()=>inputBudget(1000000,64000)+1},llm:{
    resolveModelInfo:async()=>({context:{contextWindow:1000000},defaultMaxTokens:configured}),
    stream:async function* (){assert.fail('input must leave space for the configured output');},
  }},root,resolve('.'));
  await assert.rejects(boundary.control(p.assistant,'{}',new AbortController().signal),/超过 token 预算/);
  assert.equal(calls,1);
});

test("model transport diagnostics expose the failure code and redact credential values", async t => {
  const {root,p}=await fixture(t);
  const host=new DshHost({tokenMeter,on:()=>{},llm:{resolveModelInfo:async()=>({context:{contextWindow:131072}}),stream:async function*(){
    yield {type:'finish',reason:{kind:'error',failure:{code:'TRANSPORT',message:'Connection error. token=private-value'}}};
  }}},root,resolve('.'));
  await assert.rejects(host.control(p.assistant,'{}',new AbortController().signal),e=>{
    assert.match((e as Error).message,/TRANSPORT/);
    assert.doesNotMatch((e as Error).message,/private-value/);
    return true;
  });
});

test('personal mentions and direct messages are included ahead of a group history backlog', async t => {
  const {w,host,p} = await fixture(t);
  w.s.chats.push({...w.s.chats[0]!,id:'direct',kind:'direct'});
  w.s.messages = Array.from({length:80},(_,i)=>({...message('group:'+i),time:Date.now()-10000+i}));
  w.s.messages.push({...message('direct:1','direct'),time:Date.now()-4000}, {...message('mention:1'),mentions:['owner']});
  const inputs:any[]=[];
  host.control=async(_a,prompt)=>{inputs.push(JSON.parse(prompt));return empty();};
  await w.controller.run();await w.controller.run();
  assert.deepEqual(inputs.map(input=>input.newMessages[0].id).sort(),['direct:1','mention:1']);
  assert.ok(inputs.every(input=>input.newMessages.length===1));
});

test('HikBot input reaches the native controller conversation before extraction can fail', async t => {
  const {w,host,p}=await fixture(t);
  p.chatSessionId='native';
  p.bot={appId:'bot',channelId:'channel',mode:'local',state:'online',nameSynced:true};
  const notices:string[]=[];
  host.controllerNotice=async (_a,_id,text)=>{notices.push(text);};
  host.control=async()=>{throw Error('model unavailable');};
  await assert.rejects(w.controller.run('请检查私聊任务',{projectId:p.id,appId:'bot'}));
  assert.ok(notices.some(n=>n.includes('请检查私聊任务')));
});

test('manual assignment starts follow-up without requiring a model match', async t => {
  const {w,host,local,p,starts}=await fixture(t);
  host.control=async (_a,prompt)=>({...empty(),items:[{...draft(JSON.parse(prompt).newMessages[0]),recommendedProjectId:local.id}]});
  await w.controller.run('请测试重连');
  const todo=w.s.todos[0]!;
  assert.equal(todo.recommendedProjectId,local.id);
  assert.equal(todo.projectId,p.id);
  await projectRoute(w,'controller/associate',false,{id:todo.id,targetProjectId:local.id});
  assert.equal(todo.projectId,local.id);
  assert.equal(todo.state,'running');
  assert.equal(todo.autoAdvance,true);
  assert.equal(todo.confirmedProject?.id,local.id);
  assert.equal(starts.length,1);
});

test('unknown recommended project cannot enter saved todos', async t => {
  const {w,host}=await fixture(t);
  host.control=async (_a,prompt)=>({...empty(),items:[{...draft(JSON.parse(prompt).newMessages[0]),recommendedProjectId:randomUUID()}]});
  await assert.rejects(w.controller.run('请测试重连'),/推荐项目无效/);
  assert.equal(w.s.todos.length,0);
});

test('workbench logout removes the current OA identity and bot credentials', async t => {
  const {w,root}=await fixture(t);
  const {writeFile}=await import('node:fs/promises');
  await writeFile(join(root,'moa-credential.json'),JSON.stringify({username:'owner',token:'fixture'}));
  await writeFile(join(root,'bot-credentials.json'),'{}');
  await w.bots.load();
  assert.equal(w.bots.authenticated('owner'),true);
  await w.logout();
  assert.equal(w.bots.authenticated('owner'),false);
  assert.equal(w.s.account,undefined);
  assert.equal(w.s.paused,true);
  await assert.rejects(readFile(join(root,'moa-credential.json')), {code:'ENOENT'});
});

test('overview reports actual controller batches, excludes ineligible messages, and releases failed batches', async t => {
  const { w, host, p } = await fixture(t);
  host.controllerBudget = async () => inputBudget(65536);
  w.s.messages = [
    ...Array.from({length:45},(_,i)=>message('queued-'+i)),
    {...message('already'), text:'已整理'},
    {...message('service','unknown-service')},
    {...message('feedback'),text:'[HikWork · 自动回复]'},
    {...message('empty'),text:''},
  ];
  w.s.triaged = ['already'];
  assert.equal(w.progress.totalMessages,49);
  assert.equal(w.progress.waitingMessages,45);
  host.control = async () => {
    assert.equal(w.progress.processingMessages,1);
    assert.equal(w.progress.waitingMessages,44);
    return empty();
  };
  await w.controller.run();
  assert.equal(w.progress.processingMessages,0);
  assert.equal(w.progress.waitingMessages,44);
  p.controller!.lastFinishedAt=0;
  host.control=async()=>{
    assert.equal(w.progress.processingMessages,1);
    assert.equal(w.progress.waitingMessages,43);
    throw Error('fixture extraction failed');
  };
  await assert.rejects(w.controller.run(),/fixture extraction failed/);
  assert.equal(w.progress.processingMessages,0);
  assert.equal(w.progress.waitingMessages,44);
  w.s.account=undefined;
  assert.equal(w.progress.totalMessages,0);
  assert.equal(w.progress.waitingMessages,0);
});

test("failed extraction waits a full interval after completion and retries automatically", async t => {
  const {w, host, p} = await fixture(t);
  let now = Date.now(), calls = 0;
  t.mock.method(Date, 'now', () => now);
  w.s.messages.push(message('retry'));
  host.control = async () => {
    calls++;
    if (calls === 1) { now += 180000; throw new Error('upstream timeout'); }
    return empty();
  };
  await assert.rejects(w.controller.run(), /upstream timeout/);
  assert.equal(p.controller!.phase, 'error');
  assert.deepEqual(w.s.triaged, []);
  await w.controller.run();
  now += 29999;
  await w.controller.run();
  assert.equal(calls, 1);
  now++;
  await w.controller.run();
  assert.equal(calls, 2);
  assert.equal(p.controller!.phase, 'idle');
  assert.equal(p.controller!.error, undefined);
  assert.deepEqual(w.s.triaged, ['retry']);
});

test("interval ticks during a slow turn are skipped while manual inputs remain ordered", async t => {
  const {w, host} = await fixture(t);
  const entered = deferred(), release = deferred();
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const inputs: string[] = [];
  host.control = async (_a, prompt) => {
    inputs.push(JSON.parse(prompt).newMessages[0].text);
    if (inputs.length === 1) { entered.resolve(); await release.promise; }
    return empty();
  };
  const first = w.controller.run('first');
  await entered.promise;
  now += 180000;
  w.s.messages.push(message('arrived-during-processing'));
  const ticks = Array.from({length: 8}, () => w.controller.run());
  const second = w.controller.run('second');
  let ticksSettled = false;
  const skipped = Promise.all(ticks).then(() => { ticksSettled = true; });
  await new Promise(r => setImmediate(r));
  const skippedWhileRunning = ticksSettled;
  release.resolve();
  await Promise.all([first, second, skipped]);
  assert.equal(skippedWhileRunning, true, 'timer ticks must not join the queue');
  assert.deepEqual(inputs, ['first', 'second']);
  await w.controller.run();
  assert.equal(inputs.length, 3);
  now += 30000;
  await w.controller.run();
  assert.equal(inputs.length, 3);
});

test("record failure preserves successful extraction and retries the journal before the next source", async t => {
  const {w,host,p}=await fixture(t);p.chatSessionId='native';w.controller.sessions.bind('native');
  const rows=new Map<string,any[]>([['native',[]]]);let calls=0,fail=true;
  host.controllerHistory=async id=>rows.get(id)??[];
  host.createControllerSession=async(_a,id)=>{rows.set(id,[]);return id;};
  host.controllerRecord=async(id,text,key)=>{if(fail)throw Error('record unavailable');const list=rows.get(id)!;if(!list.some(e=>e.key===key))list.push({id:id+':1',key,text,role:'user',time:1});};
  host.control=async()=>{calls++;return empty();};
  w.s.messages=[message('notice-first')];await w.controller.run();
  await Promise.allSettled([(w.controller as any).maintenance].filter(Boolean));
  assert.match(contextState(p).maintenanceError!,/record unavailable/);
  assert.deepEqual(w.s.triaged,['notice-first']);assert.equal(calls,1);
  fail=false;contextState(p).maintenanceRetryAt=0;w.s.messages.push(message('notice-next'));
  await w.controller.run();await (w.controller as any).maintenance;
  assert.equal(calls,2);assert.equal(new Set(w.s.triaged).size,2);
});

test("history is chronological and does not duplicate new messages", async t => {
  const {w, host} = await fixture(t);
  const history = Array.from({length: 205}, (_, i) => ({...message('old-'+i), time:Date.now() - 1000 + i,seq:i+1}));
  w.s.messages = [...history].reverse();
  w.s.triaged = history.map(m => m.id);
  w.s.messages.push({...message('new'),seq:206});
  host.control = async (_a, prompt) => {
    const input = JSON.parse(prompt);
    assert.deepEqual(input.newMessages.map((m:Message) => m.id), ['new']);
    assert.ok(input.history.length > 0 && input.history.length <= 30);
    assert.deepEqual(input.history.map((m:Message) => m.id), history.slice(-input.history.length).map(m => m.id));
    assert.ok(!input.history.some((m:Message) => m.id === "new"));
    return empty();
  };
  askFor(host, around);
  await w.controller.run();
});

test("extraction tolerates the old two-minute limit, aborts at thirty minutes, and distinguishes cancellation", async t => {
  const {root, p} = await fixture(t);
  t.mock.timers.enable({apis: ['setTimeout']});
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    const timer = new AbortController();
    setTimeout(() => timer.abort(new DOMException('timeout', 'TimeoutError')), ms);
    return timer.signal;
  });
  let entered = deferred();
  const host = new DshHost({tokenMeter,on:()=>{}, llm:{resolveModelInfo:async()=>({context:{contextWindow:131072}}),stream: async function* ({signal}: {signal:AbortSignal}) {
    entered.resolve();
    await new Promise<void>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), {once:true});
    });
  }}}, root, resolve('.'));
  let settled = false;
  const first = host.control(p.assistant, '{}', new AbortController().signal);
  const rejected = assert.rejects(first, /超过 30 分钟/).then(() => { settled = true; });
  await entered.promise;
  t.mock.timers.tick(120000);
  await new Promise(r => setImmediate(r));
  assert.equal(settled, false);
  t.mock.timers.tick(1679999);
  await new Promise(r => setImmediate(r));
  assert.equal(settled, false);
  t.mock.timers.tick(1);
  await rejected;
  entered = deferred();
  const cancel = new AbortController();
  const second = host.control(p.assistant, '{}', cancel.signal);
  const cancelled = assert.rejects(second, /已取消/);
  await entered.promise;
  cancel.abort();
  await cancelled;
});

test("a hung native prompt still times out at thirty minutes and releases the caller", async t => {
  const {root, p} = await fixture(t);
  t.mock.timers.enable({apis: ['setTimeout']});
  const entered = deferred();
  let cancelled = 0;
  const agent = {
    model: {select() {}, current: () => ({provider:"test",model:"test"})},ctx:{tools:{restrict:()=>{}, guard:()=>{}}}};
  const host = new DshHost({on:()=>{},
    llm:{resolveCallConfig:async()=>({provider:'test',model:'test-model'})},
    sessionController:{agents:{resolveAgent:async()=>({agent})},
      prompt:async()=>{entered.resolve(); await new Promise(()=>{});},
      cancel:async()=>{cancelled++;}}
  }, root, resolve('.'));
  const pending = host.controllerNotice(p.assistant, 'native', 'progress', new AbortController().signal);
  const rejected = assert.rejects(pending, /超过 30 分钟/);
  await entered.promise;
  t.mock.timers.tick(120000);
  assert.equal(cancelled, 0);
  t.mock.timers.tick(1680000);
  await rejected;
  assert.equal(cancelled, 1);
});

test("queued manual input is cancelled on logout even if the same account returns", async t => {
  const {w, host} = await fixture(t);
  const entered = deferred(), release = deferred();
  const oldSignal = w.controllerSignal;
  let calls = 0;
  host.control = async () => { calls++; entered.resolve(); await release.promise; return empty(); };
  w.bots.logout = async () => {};
  const first = w.controller.run('first');
  const firstRejected = assert.rejects(first, /abort/i);
  await entered.promise;
  const queued = w.controller.run('queued');
  const queuedRejected = assert.rejects(queued, /abort/i);
  await w.logout();
  w.bots.authenticated = () => true;
  w.bots.list = async () => [];
  await w.login('owner', '', 'blue', 'fixture-token');
  assert.equal(oldSignal.aborted, true);
  assert.notEqual(w.controllerSignal, oldSignal);
  release.resolve();
  await Promise.all([firstRejected, queuedRejected]);
  assert.equal(calls, 1);
  assert.equal(w.s.messages.some(m => m.text === 'queued'), false);
  await w.controller.run('new input');
  assert.equal(calls, 2);
});

test("transient message-sync failure does not block extraction of already saved messages", async t => {
  const {w, host, cli} = await fixture(t);
  w.s.messages.push(message('saved-before-network-error'));
  cli.call = async () => { throw new Error('temporary network failure'); };
  let calls = 0;
  host.control = async () => { calls++; return empty(); };
  await w.sync();
  for (let i = 0; i < 50 && w.s.triageActive; i++) await new Promise(r => setTimeout(r, 2));
  assert.equal(calls, 1);
  assert.equal(w.s.syncStatus, 'error');
  assert.deepEqual(w.s.triaged, ['saved-before-network-error']);
});


test("rolling seven-day group window excludes expired backlog and retained evidence", async t => {
  const {w, host, p} = await fixture(t);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  p.controller!.since = now - 30 * 86400000;
  const old = {...message('expired'), time:now - 7 * 86400000 - 1};
  const boundary = {...message('boundary'), time:now - 7 * 86400000};
  w.s.messages = [old, boundary, message('recent')];
  assert.equal(w.progress.waitingMessages, 2);
  const seen:string[]=[];
  host.control = async (_a, prompt) => {
    const input = JSON.parse(prompt);
    assert.equal(input.newMessages.length,1);seen.push(input.newMessages[0].id);
    assert.deepEqual(input.history, []);
    return empty();
  };
  await w.controller.drain();
  assert.deepEqual(seen,['recent','boundary']);
  w.s.triaged = [];
  now += 1;
  assert.equal(w.progress.waitingMessages, 1);
});

test("new todo count acknowledges only observed IDs, persists and isolates accounts", async t => {
  const {w, host, root} = await fixture(t);
  host.control = async (_a, prompt) => ({...empty(), items:[draft(JSON.parse(prompt).newMessages[0], JSON.parse(prompt).newMessages[0].text)]});
  await w.controller.run('第一项');
  const first = w.s.todos[0]!;
  assert.equal(w.progress.newTodos, 1);
  await w.controller.run('第二项');
  await projectRoute(w, 'todos/seen', false, {owner:'owner', ids:[first.id]});
  assert.equal(w.progress.newTodos, 1, 'a concurrent arrival stays unread');
  first.state = 'done';
  assert.equal(w.progress.newTodos, 1, 'state changes do not create new items');
  await assert.rejects(projectRoute(w, 'todos/seen', false, {owner:'other', ids:w.s.todos.map(t => t.id)}), /账号已变化/);
  await projectRoute(w, 'todos/seen', false, {owner:'owner', ids:w.s.todos.map(t => t.id)});
  assert.equal(w.progress.newTodos, 0);
  const reloaded = new Store(root);
  await reloaded.load();
  assert.deepEqual(reloaded.state.seenTodoIds, w.s.todos.map(t => t.id));
  await w.controller.run('第三项');
  assert.equal(w.progress.newTodos, 1);
});

test("controller discards in-flight results after block even if group is immediately unblocked", async t => {
  const { w, host } = await fixture(t);
  const m = message("before-block"); m.time -= 1000;
  w.s.messages = [m];
  const ready = deferred(), gate = deferred();
  host.control = async () => { ready.resolve(); await gate.promise; return {...empty(), items:[draft(m)]}; };
  const running = w.controller.run();
  await ready.promise;
  await w.setChatBlocked("group", true);
  await w.setChatBlocked("group", false);
  gate.resolve();
  await assert.rejects(running, /屏蔽.*已变化/);
  assert.equal(w.s.todos.length, 0);
});

test("blocking suppresses pending automatic controller dispatch including mixed sources", async t => {
  const { w, host, p, local, starts, rule } = await fixture(t);
  const m = message("auto-block"); w.s.messages = [m];
  host.control = async () => ({...empty(), items:[draft(m)]});
  await w.controller.run();
  p.controller!.rules = [rule()];
  p.controller!.lastFinishedAt = 0;
  await w.setChatBlocked("group", true);
  await w.controller.run();
  assert.equal(starts.length, 0);
  const todo = w.s.todos[0]!;
  todo.chatId = "unblocked-other";
  assert.equal(w.isTodoBlocked(todo), true);
  todo.chatId = "group";
  await assert.rejects(w.dispatchController(todo.id, local.id, p.controller!.rules[0]!.id), /规则已失效/);
});

test("mixed bulk execution validates all destinations, groups by project, and rejects duplicates after start", async t => {
  const { w, host, local, starts } = await fixture(t);
  const m = message("batch"); w.s.messages = [m];
  host.control = async () => ({...empty(), items:[draft(m, "one"), draft(m, "two")]});
  await w.controller.run();
  const [one, two] = w.s.todos;
  const other = {...structuredClone(local), id: randomUUID(), name: "第二项目"};
  w.s.projects.push(other);
  const ordinary = {...structuredClone(one!), id: "ordinary", controllerId: undefined, projectId: local.id, target: local.target};
  w.s.todos.push(ordinary);
  const originalProject = one!.projectId;
  await assert.rejects(w.execute([one!.id, two!.id, ordinary.id], {[one!.id]:local.id, [two!.id]:randomUUID()}), /项目不存在/);
  assert.equal(one!.projectId, originalProject);
  assert.equal(starts.length, 0);
  await w.execute([one!.id, two!.id, ordinary.id, one!.id], {[one!.id]:local.id, [two!.id]:other.id});
  assert.equal(starts.length, 2);
  assert.deepEqual(w.s.runs.find(r => r.projectId === local.id)!.todoIds, [one!.id, ordinary.id]);
  assert.deepEqual(w.s.runs.find(r => r.projectId === other.id)!.todoIds, [two!.id]);
  assert.equal(w.s.todos.every(t => t.state === "running"), true);
  await assert.rejects(w.execute([one!.id]), /状态已变化/);
  assert.equal(starts.length, 2);
});

test('controller downloads real image bytes and combines same-chat history before triage; caches successful readings', async t => {
  const {w, host, cli, p, root} = await fixture(t);
  const m = imageMessage('screenshot'), old = message('context');
  old.text = '这是断线重连后的日志，请结合截图定位故障';
  w.s.messages = [old, m, message('unrelated', 'elsewhere')];
  w.s.triaged = [old.id];
  let downloads = 0, reads = 0;
  cli.call = async args => { downloads++; await writeFile(args[args.indexOf('--output') + 1]!, png); return {}; };
  host.readImage = async (_a, image, context) => {
    reads++;
    assert.deepEqual(image.bytes, png);
    assert.equal(image.mime, 'image/png');
    const data = JSON.parse(context);
    assert.equal(data.messageId, m.id);
    assert.ok(data.messages.some((x: Message) => x.id === m.id));
    assert.ok(!context.includes('unrelated'));
    return {state:'read', detail:'截图日志：E42 重连超时 5000 ms；结合前文属于断线恢复失败'};
  };
  host.control = async (_a, prompt) => {
    assert.match(prompt, /E42 重连超时 5000 ms/);
    assert.ok(JSON.parse(prompt).history.some((row:Message) => row.id===old.id));
    return {...empty(), items:[{...draft(m), detail:m.attachment!.reading!.detail}]};
  };
  askFor(host, around);
  await w.controller.run();
  assert.equal(w.s.todos[0]!.needsClarification, false);
  assert.ok(w.s.triaged.includes(m.id));
  const state = JSON.parse(await readFile(join(root, 'state.json'), 'utf8'));
  assert.equal(state.messages.find((x:Message) => x.id === m.id).attachment.reading.state, 'read');
  assert.ok(!JSON.stringify(state).includes(png.toString('base64')));
  w.s.messages.push(message('followup')); p.controller!.lastFinishedAt = 0;
  host.control = async (_a,prompt) => { assert.match(prompt,/E42/); return empty(); };
  askFor(host, around);
  await w.controller.run();
  assert.equal(downloads,1); assert.equal(reads,1);
});

for (const failure of ['download', 'format', 'model', 'unreadable'] as const) {
  test(`image ${failure} failure is explicit, remains unprocessed, blocks automatic dispatch and does not stop text triage`, async t => {
    const {w, host, cli, p, rule, starts} = await fixture(t);
    const m = imageMessage('broken'), text = {...message('text-request'),time:Date.now()+1,seq:2};
    w.s.messages = [m, text]; p.controller!.rules = [rule()];
    cli.call = async args => {
      if (failure === 'download') throw Error('图片已过期');
      await writeFile(args[args.indexOf('--output')+1]!, failure === 'format' ? Buffer.from('not an image') : png);
      return {};
    };
    let reads = 0;
    host.readImage = async () => { reads++; if (failure === 'model') throw Error('provider timeout token=hidden'); return {state:'recognition_failed',detail:'图片模糊，无法辨认错误码'}; };
    host.control = async (_a,prompt) => {
      assert.match(prompt, /download_failed|recognition_failed/);
      return {...empty(), items:[draft(text)]};
    };
    askFor(host, around);
    const answer = await w.controller.run();
    assert.match(answer!,/图片读取未完成/);
    assert.equal(m.attachment!.reading!.state, failure === 'download' ? 'download_failed' : 'recognition_failed');
    assert.ok(!m.attachment!.reading!.detail.includes('token=hidden'));
    assert.ok(!w.s.triaged.includes(m.id)); assert.ok(w.s.triaged.includes(text.id));
    assert.equal(w.s.todos[0]!.needsClarification,true); assert.equal(starts.length,0);
    assert.equal(reads, ['download','format'].includes(failure) ? 0 : 1);
    p.controller!.lastFinishedAt = 0;
    host.control = async () => { throw Error('must respect failed-image cooldown'); };
    askFor(host, around);
  await w.controller.run();
    // Retry after cooldown, with the same download cache and message evidence.
    m.attachment!.reading!.attemptedAt -= 300001;
    cli.call = async args => { await writeFile(args[args.indexOf('--output')+1]!, png); return {}; };
    if (failure !== 'format') {
      host.readImage = async () => ({state:'read',detail:'重试成功：E42'});
      host.control = async () => empty();
      askFor(host, around);
  await w.controller.run();
      assert.ok(w.s.triaged.includes(m.id)); assert.equal(m.attachment!.reading!.state,'read');
    }
  });
}

test('image batch limit defers excess evidence and backfills images triaged before vision support', async t => {
  const {w, host, cli} = await fixture(t);
  host.controllerBudget = async () => inputBudget(65536); // Image-limit test includes project catalog and routing instructions.
  const imageTime = Date.now();
  const images = Array.from({length:10}, (_,i)=>({...imageMessage('image-'+i), time:imageTime}));
  const text = {...message('new-text'),time:imageTime+1};
  w.s.messages = [...images, text]; w.s.triaged = [images[0]!.id];
  cli.call = async args => {await writeFile(args[args.indexOf('--output')+1]!, png); return {};};
  let reads=0;
  host.readImage = async () => { reads++; return {state:'read',detail:'已看到截图'}; };
  host.control = async () => empty();
  askFor(host, around);
  await w.controller.run();
  assert.equal(reads,8);
  assert.equal(images.filter(m=>m.attachment!.reading!.state==='deferred').length,2);
  assert.ok(images.filter(m=>m.attachment!.reading!.state==='deferred').every(m=>!w.s.triaged.includes(m.id)));
  assert.ok(w.s.triaged.includes(text.id));
});

test('read historical image is supplied to main controller with the follow-up text', async t => {
  const {w, host, cli, p} = await fixture(t);
  const old = imageMessage('historical-image');
  old.time = Date.now() - 2000; p.controller!.since = Date.now() - 1000;
  w.s.chatResumedAt = { group: Date.now() - 1000 };
  w.s.messages = [old, message('new-text')]; w.s.triaged = [old.id];
  cli.call = async args => {await writeFile(args[args.indexOf('--output')+1]!,png); return {};};
  host.readImage = async (_a,_i,context) => {assert.match(context,/new-text/);return {state:'read',detail:'历史图 E42'};};
  host.control = async (_a,prompt) => {assert.equal(JSON.parse(prompt).history[0].attachment.reading.detail,'历史图 E42');return empty();};
  askFor(host, around);
  await w.controller.run();
});

for (const change of ['logout','block'] as const) {
  test(`image reading discards results after ${change}`, async t => {
    const {w, host, cli} = await fixture(t);
    const m=imageMessage('cancel-image'); w.s.messages=[m];
    cli.call=async args=>{await writeFile(args[args.indexOf('--output')+1]!,png);return {};};
    host.readImage=async()=>{ if(change==='logout') w.s.account=undefined; else w.s.blockedChatIds=['group']; return {state:'read',detail:'must not persist'}; };
    host.control=async()=>{throw Error('must not reach extraction');};
    await assert.rejects(w.controller.run(),/状态已变化/);
    assert.equal(m.attachment!.reading,undefined);assert.ok(!w.s.triaged.includes(m.id));
  });
}

test('DSH sends admitted durable image content to an image-capable model with context and no tools', async t => {
  const {root,p}=await fixture(t);
  const ref={attachmentId:'sha256:fixture',mediaType:'image/png',width:1,height:1,bytes:png.length};
  const ctx={tokenMeter,on:()=>{}, attachments:{saveImages:async (images:any[])=>{assert.deepEqual(images[0].data,png);assert.equal(images[0].mediaType,'image/png');return [ref];}},
    llm:{resolveModelInfo:async()=>({inputModalities:['text','image'],context:{contextWindow:131072}}),stream:async function* (input:any){
      assert.deepEqual(input.tools,[]); assert.equal(input.model,p.assistant.model);
      assert.equal(input.messages[0].content[1].type,'image');
      assert.deepEqual(input.messages[0].content[1].attachment,ref);
      assert.match(input.messages[0].content[0].text,/context-marker/);
      yield {type:'text-delta',text:'{"state":"read","detail":"E42"}'};
      yield {type:'finish',reason:{kind:'stop'}};
    }}};
  const host=new DshHost(ctx,root,resolve('.'));
  assert.deepEqual(await host.readImage(p.assistant,{bytes:png,mime:'image/png',name:'a.png'},'context-marker',new AbortController().signal),{state:'read',detail:'E42'});
});

for(const modalities of [undefined,['text']]) {
  test(`text-only or unknown model capability cannot silently claim to read an image: ${modalities}`,async t=>{
    const {root,p}=await fixture(t);
    const host=new DshHost({on:()=>{},llm:{resolveModelInfo:async()=>({inputModalities:modalities})}},root,resolve('.'));
    await assert.rejects(host.readImage(p.assistant,{bytes:png,mime:'image/png',name:'a.png'},'{}',new AbortController().signal),/读图能力/);
  });
}

test('DSH rejects malformed image recognition results',async t=>{
  const {root,p}=await fixture(t);
  const host=new DshHost({tokenMeter,on:()=>{},attachments:{saveImages:async()=>[{}]},llm:{resolveModelInfo:async()=>({inputModalities:['image'],context:{contextWindow:131072}}),stream:async function*(){
    yield {type:'text-delta',text:'{"state":"read","detail":""}'};yield {type:'finish',reason:{kind:'stop'}};
  }}},root,resolve('.'));
  await assert.rejects(host.readImage(p.assistant,{bytes:png,mime:'image/png',name:'a.png'},'{}',new AbortController().signal));
});

test('oversized image metadata is refused before download, while forged small size is checked on disk', async t => {
  const {w,host,cli,p}=await fixture(t);
  const m=imageMessage('oversized'); m.attachment!.size=11*1024*1024; w.s.messages=[m];
  let downloads=0;
  cli.call=async args=>{ downloads++;await writeFile(args[args.indexOf('--output')+1]!,Buffer.alloc(11*1024*1024));return {};};
  host.readImage=async()=>{throw Error('oversized bytes must not reach model');};
  await w.controller.run();assert.equal(downloads,0);assert.equal(m.attachment!.reading!.state,'download_failed');
  m.attachment!.size=1;m.attachment!.reading!.attemptedAt-=300001;p.controller!.lastFinishedAt=0;
  await w.controller.run();assert.equal(downloads,1);assert.equal(m.attachment!.reading!.state,'recognition_failed');
  assert.ok(!w.s.triaged.includes(m.id));
});

test('incomplete image evidence does not become memory or stop valid text processing', async t=>{
  const {w,host,cli,p}=await fixture(t);
  const m=imageMessage('failed-memory'), text={...message('owner-text'),senderId:'owner',time:Date.now()+1};
  w.s.messages=[m,text];
  cli.call=async()=>{throw Error('expired');};
  host.control=async()=>({...empty(),memories:[{fact:'inferred from unavailable image',messageIds:[text.id]}]});
  askFor(host, around);
  await w.controller.run();
  assert.equal(p.controller!.memories.length,0); assert.ok(w.s.triaged.includes(text.id));
});

test('HikBot delivers the new todo once after reconnect and skips routine dispatch and completion', async t => {
  const { w, host, p, local } = await fixture(t);
  p.bot = { channelId:'channel', appId:'bot', mode:'local', state:'online', generation:randomUUID() };
  const sent: {text:string; key:string}[] = [];
  let offline=true;
  (w as any).gateways.set(p.id,{stop(){},async send(text:string,key:string){if(offline)throw new Error('offline');sent.push({text,key});}});
  const m=message('proactive'); w.s.messages=[m];
  host.control=async()=>({...empty(),items:[draft(m)]});
  await w.controller.run();
  assert.equal(w.s.channelNotices?.length,1);
  assert.equal(w.s.channelNotices?.[0]?.state,'pending');
  assert.equal(w.s.todos.length,1);
  offline=false;
  w.outbox.connected(p.id,p.bot.generation!);
  await w.flushControllerNotices(); await w.flushControllerNotices();
  assert.equal(sent.length,1);
  assert.match(sent[0]!.text,/^\*\*新增待办（1 项）\*\*\n\n- .*reconnect/);
  await w.dispatchController(w.s.todos[0]!.id,local.id);
  assert.equal(sent.length,1);
  host.observe=async()=>({state:'done',result:'finished'});
  await w.monitor(); await w.monitor();
  assert.equal(sent.length,1);
  assert.equal(new Set(sent.map(s=>s.key)).size,sent.length);
});

test('background processing keeps the handoff local and sends an owner action without a new todo', async t => {
  const {w,host,p}=await fixture(t);
  p.bot={channelId:'channel',appId:'bot',mode:'local',state:'offline',generation:'g'};
  const history='历史消息编号和完整交接'.repeat(30);
  host.control=async()=>({...empty(),answer:history,handoff:history});
  w.s.messages=[message('quiet')];
  await w.controller.run();
  assert.ok(w.s.triaged.includes('quiet'));
  assert.equal(w.s.channelNotices?.length ?? 0,0);
  host.control=async()=>({...empty(),answer:history,handoff:history,ownerAttention:{summary:'回归验收版本待确认。',counterpart:'张工',need:'统一验收版本。',recommendation:['核对发布清单再选定版本，避免字段错配。'],action:'请确认验收版本。',reason:'两个版本的字段定义不同。'}});
  w.s.messages.push(message('decision'));
  await w.controller.run();
  assert.equal(w.s.todos.length,0);
  assert.deepEqual(w.s.channelNotices?.map(n=>n.text),['### 回归验收版本待确认。\n\n**对接用户**　张工\n\n**需求**　统一验收版本。\n\n**当前卡点**　两个版本的字段定义不同。\n\n**推荐方案**\n\n1. 核对发布清单再选定版本，避免字段错配。\n\n**需要你确认**\n\n- 请确认验收版本。']);
});

test('periodic reviews notify only for a concrete owner action and do not repeat it on unchanged evidence',async t=>{
  const {w,host,p}=await fixture(t);
  p.bot={channelId:'channel',appId:'bot',mode:'local',state:'offline',generation:'g'};
  const todo=addLifecycleTodo(w,p,'review');
  let attention: ControllerResult['ownerAttention'];
  host.control=async(_a,json)=>({...lifecycleResult(JSON.parse(json)),ownerAttention:attention});
  const review=async()=>{
    const state=reconcileLifecycle(w.s,p,()=>false,Date.now()+7*86400000);
    await w.controller.run(undefined,undefined,undefined,state.pending[todo.id]!);
  };
  await review();
  assert.equal(w.s.channelNotices?.length??0,0);
  attention={summary:'回归验收环境待确认。',counterpart:'李工',need:'确定验收环境。',recommendation:['核对环境版本与发布清单。'],action:'请确认使用哪个验收环境。',reason:'两个环境的版本不同。'};
  await review(); await review();
  assert.equal(w.s.channelNotices?.length,1);
  assert.ok(w.s.channelNotices![0]!.text.includes(attention.action));
});

test('controller channel input includes todo records in its reply; old notices cannot cross a rebind', async t => {
  const { w, host, p } = await fixture(t);
  p.bot={channelId:'channel',appId:'bot',mode:'local',state:'online',generation:randomUUID()};
  host.control=async(_a,input)=>({...empty(),items:[draft(JSON.parse(input).newMessages[0])]});
  const answer=await w.controller.run('new work',{projectId:p.id,appId:'bot'});
  assert.match(answer!,/新增待办/);
  assert.equal(w.s.channelNotices?.length ?? 0,0);
  w.queueControllerNotice('stale','old target only');
  p.bot.generation=randomUUID();
  (w as any).gateways.set(p.id,{stop(){},async send(){assert.fail('stale notice delivered');}});
  await w.flushControllerNotices();
  assert.equal(w.s.channelNotices?.[0]?.state,'cancelled');
});

test('controller replies retain Markdown and complete content across restart and fenced transfers', async t => {
  const {w,host,p,root}=await fixture(t);
  p.chatSessionId='native';
  p.bot={channelId:'channel',appId:'bot',mode:'local',state:'online',generation:randomUUID()};
  const records: {seq:number; role:'assistant'|'record';text:string}[]=[];
  host.controllerRecords=async(_id,afterSeq)=>({afterSeq:records.at(-1)?.seq ?? afterSeq,records:records.filter(r=>r.seq>afterSeq)});
  await w.syncControllerConversation();
  records.push(
    {seq:2,role:'record',text:'**事项复核**\n\n等待原发起人试跑。'},
    {seq:3,role:'assistant',text:'**进展**\n\n'+'long reply '.repeat(4000)},
  );
  const sent:{text:string;key:string}[]=[];
  let online=false;
  const gateway={stop(){},async send(text:string,key:string){if(!online)throw Error('offline');sent.push({text,key});}};
  (w as any).gateways.set(p.id,gateway);
  await w.syncControllerConversation(); await w.flushControllerNotices();
  assert.equal(sent.length,0);
  const disk=new Store(root);await disk.load();
  assert.equal(disk.state.projects.find(x=>x.id===p.id)!.controllerSync!.afterSeq,3);
  w.store.state=disk.state;
  online=true;
  w.outbox.connected(p.id,p.bot.generation!);
  await w.syncControllerConversation();await w.flushControllerNotices();await w.flushControllerNotices();
  assert.ok(sent.length>1 && sent.every(s=>s.text.length<=3000));
  assert.equal(sent.map(s=>s.text).join(''), records[1]!.text.trim());
  assert.equal(new Set(sent.map(s=>s.key)).size,sent.length);
  records.push({seq:4,role:'assistant',text:'重启之后的新回复'});
  await w.syncControllerConversation();await w.flushControllerNotices();
  assert.equal(sent.at(-1)!.text,'重启之后的新回复');
  const rebound=w.controller.project!;
  online=false;records.push({seq:5,role:'assistant',text:'转移前尚未发送'});
  await w.syncControllerConversation();
  rebound.bot={...rebound.bot!,generation:randomUUID()};
  await w.flushControllerNotices();
  assert.equal(w.s.channelNotices!.at(-1)!.state,'cancelled');
});

test('DSH channel projection excludes every user input and internal prompt while advancing its cursor', async t => {
  const {root}=await fixture(t);
  const event=(seq:number,type:string,data:any)=>({seq,type,data,surfaceOp:'append'});
  const user=(text:string,rpcId:string)=>({role:'user',source:{kind:'user',rpcId},content:[{type:'text',text}]});
  const events=[event(0,'user/message',user('DSH提问','native')),
    event(1,'assistant/message',{message:{content:[{type:'text',text:'DSH实际回答'}]}}),
    event(2,'user/message',user('HikLink提问','amr-hikbot:1')),
    event(3,'assistant/message',{message:{content:[{type:'text',text:'通道实际回答'}]}}),
    event(4,'user/message',user('工作进展：\n新增待办\n请简短说明当前进展和需要我确认的内容。','amr-notice:1')),
    event(5,'assistant/message',{message:{content:[{type:'text',text:'待办建议'}]}}),
    {...event(6,'user/message',user('压缩后的隐藏提示','compaction')),surfaceOp:'replace'},
    event(7,'user/message',user('旧绑定输入','amr-hikbot:old-generation:1')),
    event(8,'user/message',user('**调查完成**\n\n需要用户确认预期值','amr-record:run:1')),
    event(9,'user/message',user('只有输入，没有回复','ui:private')),
  ];
  let closes=0;
  const host=new DshHost({on(){},sessions:{get:()=>undefined},
    sessionPersistence:{open:async(id:string,access:string)=>{
      assert.equal(id,"native"); assert.equal(access,"read");
      return {read:async(from:number)=>({events:events.filter(e=>e.seq>=from)}),close:async()=>{closes++;}};
    }}},root,resolve('.'));
  const result=await host.controllerRecords('native',-1);
  assert.deepEqual(result.records.map(r=>[r.role,r.text]),[['assistant','DSH实际回答'],['assistant','通道实际回答'],['assistant','待办建议'],['record','**调查完成**\n\n需要用户确认预期值']]);
  assert.equal(result.afterSeq,9);
  assert.equal((await host.controllerRecords('native',9)).records.length,0);
  const onlyInput=await host.controllerRecords('native',8);
  assert.equal(onlyInput.afterSeq,9);assert.deepEqual(onlyInput.records,[]);assert.equal(closes,3);
});

test('HikLink controller replies use the same native transcript without a second synthetic reply', async t => {
  const {w,host,p}=await fixture(t);
  p.chatSessionId='native';p.bot={channelId:'channel',appId:'bot',mode:'local',state:'online',generation:randomUUID()};
  const records:{seq:number;role:'assistant'|'record';text:string}[]=[];
  host.controllerChat=async(_a,_id,text)=>{records.push({seq:records.length,role:'assistant',text:'**主控**\n\n主控\n**收到，** '+text+'\n主控已记录。'});};
  host.controllerNotice=async(_a,_id,text)=>{records.push({seq:records.length,role:'record',text});};
  host.controllerRecords=async(_id,afterSeq)=>({afterSeq:records.at(-1)?.seq ?? afterSeq,records:records.filter(r=>r.seq>afterSeq)});
  const sent:string[]=[];
  (w as any).gateways.set(p.id,{stop(){},async send(text:string){sent.push(text);}});
  const msg={id:'stable-id',session:'owner',sender:'owner',text:'早上好',unsupported:false};
  await w.syncControllerConversation();
  await w.onBotMessage(p.id,msg);await w.onBotMessage(p.id,msg);await w.monitor();
  assert.deepEqual(sent,['**收到，** 早上好\n主控已记录。']);
});

test('native extraction keeps changes locally, only new work reaches HikBot', async t => {
  const {w,host,p}=await fixture(t);p.chatSessionId='native';
  const notices:string[]=[];host.controllerRecord=async(_id,text)=>{notices.push(text);};
  p.bot={channelId:'channel',appId:'bot',mode:'local',state:'offline',generation:'g'};
  await w.controller.run('纯展示验收',undefined,'native:s:1');
  assert.deepEqual(notices,[]);assert.ok(w.s.triaged.includes('native:s:1'));
  host.control=async(_a,json)=>({...empty(),items:[draft(JSON.parse(json).newMessages[0])]});
  await w.controller.run('记录测试诉求，等待指派',undefined,'native:s:2');
  assert.equal(notices.length,1);assert.match(notices[0]!,/新增待办/);
  host.control=async(_a,json)=>({...empty(),memories:[{fact:'偏好简短进展',messageIds:[JSON.parse(json).newMessages[0].id]}]});
  await w.controller.run('请记住我的汇报习惯',undefined,'native:s:3');
  assert.equal(notices.length,2);assert.equal(p.controller!.memories.length,1);
  assert.equal(w.s.channelNotices?.length,1);
});

test('shared context carries assistant proposals and stable native inputs across retries', async t => {
  const {w,p,host} = await fixture(t);
  p.chatSessionId = 'native'; w.controller.sessions.bind('native');
  host.controllerHistory = async () => [{id:'native:1',role:'assistant',text:'方案一：全量；方案二：只验证重连',time:Date.now()}];
  let calls = 0;
  host.control = async (_a, json) => {
    const data = JSON.parse(json); calls++;
    assert.ok(data.conversation.some((e:any)=>e.text.includes('方案二')));
    if (calls === 1) throw Error('interrupted');
    return empty();
  };
  await assert.rejects(w.controller.run('选第二个',undefined,'native:native:2'),/interrupted/);
  await w.controller.run('选第二个',undefined,'native:native:2');
  await w.controller.run('选第二个',undefined,'native:native:2');
  assert.equal(calls,2); assert.equal(w.s.messages.filter(m=>m.id==='native:native:2').length,1);
});

test('context budget bounds growing tasks and splits batches without losing pending sources', async t => {
  const {w,p,host} = await fixture(t);
  host.controllerBudget=async()=>12000;
  w.s.messages=Array.from({length:20},(_,i)=>({...message('large-'+i),text:'重连验证'.repeat(1500)}));
  const submitted:string[]=[];
  host.control=async(_a,json)=>{
    assert.ok(countTokens(json)<13000);
    const input=JSON.parse(json);submitted.push(...input.newMessages.map((m:Message)=>m.id));return empty();
  };
  await w.controller.run();
  assert.ok(submitted.length>0 && submitted.length<20);
  assert.deepEqual(w.s.triaged,submitted);
  p.controller!.lastFinishedAt=0;
  await w.controller.run();
  assert.equal(new Set(submitted).size,submitted.length);
  assert.ok(w.s.messages.length===20);
  await assert.rejects(w.controller.run('巨大输入'.repeat(20000)),/预算/);
  assert.equal(w.s.triaged.length,submitted.length);
});

test('memory corrections, expiry, scope and forgetting retain a traceable lineage', async t => {
  const {updateMemories,activeMemories} = await import('../src/controller-context.js');
  const {w,local}=await fixture(t);
  const a={...message('a'),senderId:'owner',time:100},b={...message('b'),senderId:'owner',time:200};
  const evidence=new Map([['a',a],['b',b]]);
  let memories=updateMemories([],[{fact:'每天提醒',key:'reminder',messageIds:['a']}],evidence,'owner',w.s.projects);
  const original=memories[0]!.id!;
  memories=updateMemories(memories,[{fact:'只在周五提醒',key:'reminder',replaces:[original],messageIds:['b']}],evidence,'owner',w.s.projects);
  assert.equal(activeMemories(memories)[0]!.fact,'只在周五提醒');
  assert.equal(memories[0]!.replacedBy,memories[1]!.id);
  assert.throws(()=>updateMemories(memories,[{fact:'旧指令覆盖',key:'reminder',messageIds:['a']}],evidence,'owner',w.s.projects),/旧消息/);
  memories=updateMemories(memories,[{fact:'删除提醒习惯',replaces:[memories[1]!.id!],forget:true,messageIds:['b']}],evidence,'owner',w.s.projects);
  assert.equal(activeMemories(memories).length,0);assert.equal(memories.length,3);
  memories=updateMemories(memories,[{fact:'项目约定',scope:local.id,messageIds:['b'],expiresAt:300}],evidence,'owner',w.s.projects);
  assert.equal(activeMemories(memories,250).length,1);assert.equal(activeMemories(memories,301).length,0);
  evidence.set('c',{...b,id:'c',time:250});
  memories=updateMemories(memories,[{fact:'项目约定',scope:local.id,key:memories[3]!.key,messageIds:['c'],expiresAt:400}],evidence,'owner',w.s.projects);
  assert.equal(activeMemories(memories,350).length,1);
  assert.throws(()=>updateMemories(memories,[{fact:'无效替换',replaces:['missing'],messageIds:['b']}],evidence,'owner',w.s.projects),/引用无效/);
});

test('more than 200 memories survive storage and relevant old facts are selected', async t => {
  const {assembleContext}=await import('../src/controller-context.js');
  const {w,p}=await fixture(t);
  p.controller!.memories=Array.from({length:250},(_,i)=>({id:String(i),fact:i===0?'重连测试必须保留串口日志':'日常规则'+i,messageIds:['m'+i]}));
  await w.store.save();await w.store.load();
  const project=w.controller.project!;
  assert.equal(project.controller!.memories.length,250);
  const input=assembleContext(w.s,project,[{...message('query'),text:'重连测试'}],[],[],{limit:6000,ceiling:6000,complexity:"standard",count:countTokens});
  assert.ok(input.memories.some(m=>m.id==='0'));assert.ok(countTokens(input)<=6000);
});

test('controller receives actual sent feedback in native context and the next message round', async t => {
  const {assembleContext}=await import('../src/controller-context.js');
  const {w,p,host}=await fixture(t);
  w.s.replies.push({id:'manual-feedback',runId:'run',chatId:'group',at:['alice'],text:'原始草稿',state:'draft'});
  w.cli.call=async()=>({errcode:0});
  await w.sendMessage('owner','group',randomUUID(),{text:'用户实际发送：已核对，请按新说明回归。',reply:{id:'manual-feedback',text:'原始草稿'}});
  const input=assembleContext(w.s,p,[message('native-feedback-scope')],[],[],{limit:6000,ceiling:6000,complexity:'standard',count:countTokens});
  assert.equal(input.replyHistory[0]!.state,'sent');assert.match(input.replyHistory[0]!.text,/用户实际发送/);
  const anchor=message('after-manual-feedback');w.s.messages=[anchor];
  host.control=async(_a,json)=>{
    const input=JSON.parse(json);
    assert.equal(input.replyHistory[0].state,'sent');assert.match(input.replyHistory[0].text,/用户实际发送/);
    assert.ok(input.replyHistory[0].sentAt);
    return {...empty(),handoff:'已核对用户的实际发送记录，无待发送反馈。',coverage:{...empty().coverage!,history:{status:'checked',reason:'发送回执确认实际正文已送达',sourceIds:['manual-feedback']}}};
  };
  await w.controller.run();
  assert.ok(w.s.triaged.includes(anchor.id));
});

test('sending feedback during model inference invalidates the old reply context before commit', async t => {
  const {w,host}=await fixture(t);
  w.s.messages=[message('feedback-race-anchor')];
  w.s.replies.push({id:'feedback-race',runId:'run',chatId:'group',at:['alice'],text:'原草稿',state:'draft'});
  w.cli.call=async()=>({errcode:0});
  host.control=async()=>{
    await w.sendMessage('owner','group',randomUUID(),{text:'用户已完成答复',reply:{id:'feedback-race',text:'原草稿'}});
    return {...empty(),handoff:'旧上下文结论'};
  };
  await assert.rejects(w.controller.run(),/回复发送状态已变化/);
  assert.deepEqual(w.s.triaged,[]);assert.equal(w.s.replies[0]!.state,'sent');
});

for (const failure of ['create','commit'] as const) test(`session rotation resumes the same target after ${failure} interruption`, async t => {
  const {w,p,host,starts}=await fixture(t);
  host.controllerBudget=async()=>12000;
  p.chatSessionId='old'; w.controller.sessions.bind('old');
  const rows=Array.from({length:40},(_,i)=>({id:'old:'+i,role:'assistant' as const,text:'用户已确定重连测试，尚未执行。待确认设备编号。'.repeat(70)+i,time:Date.now()}));
  const created=new Set<string>();let inject=true,calls=0;
  host.controllerHistory=async id=>id==='old'?rows:[];
  host.summarizeController=async()=> '目标：重连测试；状态：尚未执行；待确认：设备编号。';
  host.createControllerSession=async(_a,id)=>{created.add(id);if(failure==='create'&&inject){inject=false;throw Error('process stopped after physical creation');}return id;};
  const save=w.store.save.bind(w.store);
  t.mock.method(w.store,'save',async()=>{calls++;if(failure==='commit'&&inject&&p.controller!.context!.rotation?.stage==='created'){inject=false;throw Error('process stopped before pointer commit');}return save();});
  await assert.rejects(w.controller.sessions.maintain(new AbortController().signal),/process stopped/);
  await w.store.load();
  const pending=w.controller.project!.controller!.context!.rotation!;
  assert.ok(pending);const target=pending.to;
  await w.controller.sessions.maintain(new AbortController().signal);
  const current=w.controller.project!;
  assert.equal(current.chatSessionId,target);assert.equal(created.size,1);assert.equal(current.controller!.context!.rotation,undefined);
  assert.equal(starts.length,0);
  const checkpoint=current.controller!.context!.checkpoint!;
  const archive=JSON.parse(await readFile(checkpoint.archive,'utf8'));
  assert.deepEqual(archive,rows);assert.deepEqual(checkpoint.sourceIds,rows.map(r=>r.id));
  const {digest}=await import('../src/controller-context.js');assert.equal(checkpoint.digest,digest(archive));
  assert.ok(current.controller!.context!.sessions.find(s=>s.id==='old')!.archivedAt);
});

test('failed or cancelled summarization leaves the original session usable and archived', async t=>{
  const {w,p,host}=await fixture(t);p.chatSessionId='old';w.controller.sessions.bind('old');
  const rows=[{id:'old:1',role:'user' as const,text:'原始目标',time:Date.now()}];
  host.controllerHistory=async()=>rows;host.createControllerSession=async()=>{assert.fail('must not create before summary');};
  host.summarizeController=async()=>{throw Error('summary failed');};
  await assert.rejects(w.controller.sessions.maintain(new AbortController().signal,true),/summary failed/);
  assert.equal(p.chatSessionId,'old');assert.equal(p.controller!.context!.rotation,undefined);
  assert.deepEqual(await w.controller.sessions.archive.get('sessions','old'),rows);
});

test('native context boundary compacts before admission and refuses an irreducible oversized input',async t=>{
  const {root}=await fixture(t);const handlers=new Map<string,any>();let surface:any[]=[{text:'old'.repeat(500)}],compacted=0;
  const host=new DshHost({on:(name:string,fn:any)=>handlers.set(name,fn),tokenMeter:{measure:()=>({totalTokens:Buffer.byteLength(JSON.stringify(surface))}),estimateMessage:(message:any)=>Buffer.byteLength(JSON.stringify(message))},agentPresets:{serviceFor:(_agent:any,name:string)=>{assert.equal(name,'compaction');return {compactIfNeeded:async()=>{compacted++;surface=[{text:'compressed'}];}};}},llm:{resolveModelInfo:async()=>({context:{contextWindow:131072}})},sessionController:{agents:{}}},root,resolve('.'));
  host.bindControllerContext('native',async()=>({text:'{"preferences":"先测试"}',limit:1000}));
  const restored:any[]=[];
  const agent={model:{select(){},current:()=>({provider:"test",model:"test"})},id:'native',send:(message:any,target:string,wake:boolean)=>{assert.equal(target,'next-turn');assert.equal(wake,false);restored.push(message);},ctx:{tools:{restrict(){},guard(){}}},session:{deriveMessages:()=>surface}};
  const next=()=>Promise.resolve({kind:'enter',messages:[{role:'user',content:[{type:'text',text:'继续'}]}]});
  const result=await handlers.get('agent/pre-step')({agent,signal:new AbortController().signal},next);
  assert.equal(compacted,1);assert.ok(JSON.stringify(result.messages).includes('先测试'));
  await assert.rejects(handlers.get('agent/pre-step')({agent,signal:new AbortController().signal},()=>Promise.resolve({kind:'enter',messages:[{id:'large-input',source:{kind:'user'},content:[{type:'text',text:'大'.repeat(1000)}]}]})),/预算/);
  assert.equal(restored[0].id,'large-input');
});

test('native history keeps raw turns and compaction summaries but excludes machine context from user evidence',async t=>{
  const {root}=await fixture(t);
  const events=[
    {seq:1,type:'turn/start',data:{}},
    {seq:2,type:'user/message',data:{source:{kind:'user'},content:[{type:'text',text:'用户目标'}]}},
    {seq:3,type:'user/message',data:{source:{kind:'user',rpcId:'controller:context'},content:[{type:'text',text:'机器状态'}]}},
    {seq:4,type:'assistant/message',data:{message:{content:[{type:'text',text:'第二方案'}]}}},
    {seq:5,type:'turn/end',data:{reason:{kind:'completed'}}},
    {seq:6,type:'compaction/summary',data:{summary:[{type:'text',text:'压缩记录'}]}},
  ];
  const host=new DshHost({on:()=>{},sessionQuery:{observeSession:async()=>({events,[Symbol.dispose](){}})}},root,resolve('.'));
  const rows=await host.controllerHistory('native');
  assert.deepEqual(rows.filter(e=>e.input).map(e=>e.text),['用户目标']);
  assert.ok(rows.some(e=>e.role==='assistant'&&e.text==='第二方案'));
  assert.ok(rows.some(e=>e.role==='summary'&&e.text==='压缩记录'));
});

test('completed native inputs do not replay after rolling message pruning or restart',async t=>{
  const {w,p,host}=await fixture(t);p.chatSessionId='native';w.controller.sessions.bind('native');
  await w.controller.run('明确工作',undefined,'native:native:1');
  w.s.messages=[];w.s.triaged=[];await w.store.save();await w.store.load();
  host.control=async()=>{assert.fail('pruned native input repeated');};
  await w.controller.run('明确工作',undefined,'native:native:1');
  assert.ok(w.controller.project!.controller!.context!.completedInputs!.includes('native:native:1'));
});

test('expired business messages are archived before cleanup and can be recalled with original IDs',async t=>{
  const {w,p,cli}=await fixture(t);
  const old={...message('archived-evidence'),time:Date.now()-16*86400000,text:'重连测试的设备编号是 D42'};
  w.s.messages=[old];w.s.chats=[];
  await w.sync();
  assert.ok(!w.s.messages.some(m=>m.id===old.id));
  const rows=await w.controller.sessions.archive.searchMessages('重连测试',new Set());
  assert.equal(rows[0]!.id,old.id);assert.equal(rows[0]!.text,old.text);
});

test('cancelled summary cannot switch sessions and damaged evidence prevents recovery',async t=>{
  const {w,p,host}=await fixture(t);p.chatSessionId='old';w.controller.sessions.bind('old');
  host.controllerHistory=async()=>[{id:'old:1',role:'user',text:'原始目标',time:Date.now()}];
  let created=0;host.createControllerSession=async(_a,id)=>{created++;throw Error('create interrupted');};
  const abort=new AbortController();host.summarizeController=async()=>{abort.abort();return '摘要';};
  await assert.rejects(w.controller.sessions.maintain(abort.signal,true));
  assert.equal(created,0);assert.equal(p.chatSessionId,'old');
  host.summarizeController=async()=> '摘要';
  await assert.rejects(w.controller.sessions.maintain(new AbortController().signal,true),/create interrupted/);
  const rotation=p.controller!.context!.rotation!;
  await writeFile(rotation.checkpoint.archive,'[]');
  await assert.rejects(w.controller.sessions.maintain(new AbortController().signal),/校验失败/);
  assert.equal(created,1);assert.equal(p.chatSessionId,'old');
});

test('merged controller excludes machine context and channel echoes from native user evidence and mirrors', async t => {
  const {root}=await fixture(t);
  const handlers=new Map<string,any>();
  const events=[{seq:0,type:'turn/start',data:{}},
    ...['ui:1','controller-context:1','amr-hikbot:g:1','amr-notice:1','amr-record:1'].map((rpcId,i)=>({seq:i+1,type:'user/message',surfaceOp:'append',data:{source:{kind:'user',rpcId},content:[{type:'text',text:rpcId}]}})),
    {seq:6,type:'turn/end',data:{reason:{kind:'completed'}}}];
  const host=new DshHost({on:(name:string,fn:any)=>handlers.set(name,fn),
    sessionQuery:{observeSession:async()=>({events,[Symbol.dispose](){}})},
    sessions:{get:()=>({snapshotEvents:()=>events})}},root,resolve('.'));
  host.bindControllerContext('session',async()=>({text:'state',limit:48000}));
  const captured:string[]=[];host.onControllerMessage((_id,text)=>captured.push(text));
  for(const event of events) handlers.get('session/event')({id:'session'},event);
  assert.deepEqual(captured,['ui:1']);
  assert.deepEqual((await host.controllerHistory('session')).filter(x=>x.input).map(x=>x.text),['ui:1']);
  const mirrored=await host.controllerRecords('session',-1);
  assert.deepEqual(mirrored.records.map(x=>x.text),['amr-record:1']);
});

test('real-model overlong handoff summaries are rewritten within budget with bounded retries', async t => {
  const {root,p}=await fixture(t);let calls=0;let oversized=false;
  const host=new DshHost({tokenMeter,on(){},llm:{resolveModelInfo:async()=>({context:{contextWindow:32768}}),stream:async function*(){calls++;yield {type:'text-delta',text:JSON.stringify({summary:oversized||calls===1?'长'.repeat(1300):'目标仍未执行，待确认；原文已归档。'})};yield {type:'finish',reason:{kind:'stop'}};}}},root,resolve('.'));
  assert.equal(await host.summarizeController(p.assistant,[],new AbortController().signal),'目标仍未执行，待确认；原文已归档。');
  assert.equal(calls,2);calls=0;oversized=true;
  await assert.rejects(host.summarizeController(p.assistant,[],new AbortController().signal),/连续超出长度预算/);
  assert.equal(calls,3);
});

test('steady controller sync reads only changed segments and avoids unchanged state writes', async t => {
  const {w,host,p}=await fixture(t);
  p.chatSessionId="current";
  p.bot={channelId:"channel",appId:"bot",mode:"local",state:"online",generation:"generation"};
  contextState(p).sessions=Array.from({length:100},(_,i)=>({id:"past-"+i,startedAt:i}));
  host.onControllerRecord=()=>{};
  const versions=new Map(contextState(p).sessions.map(s=>[s.id,"first"]));
  versions.set("current","first");
  host.controllerHistoryVersions=async()=>new Map(versions);
  const reads:string[]=[];
  let latest=0;
  host.controllerRecords=async(id,after)=>{
    reads.push(id);
    const seq=id==="past-17"?latest:0;
    return {afterSeq:seq,records:after<seq?[{seq,role:"assistant",text:"update"}]:[]};
  };
  await w.syncControllerConversation();
  reads.length=0;
  let saves=0;
  const save=w.store.save.bind(w.store);
  w.store.save=()=>{saves++;return save();};
  await w.syncControllerConversation();
  assert.deepEqual(reads,["current"]);
  assert.equal(saves,0);
  reads.length=0;latest++;
  await w.syncControllerConversation("past-17");
  assert.deepEqual(reads,["past-17"]);
  assert.equal(p.controllerSync!.sessions!["past-17"],1);
  assert.equal(w.s.channelNotices!.filter(n=>n.text==="update").length,1);
  reads.length=0;latest++;versions.set("past-17","updated");
  await w.syncControllerConversation(undefined,true);
  assert.deepEqual(reads,["past-17"]);
  assert.equal(p.controllerSync!.sessions!["past-17"],2);
  host.controllerHistoryVersions=async()=>{throw Error("listing unavailable");};
  latest++;
  await w.syncControllerConversation(undefined,true);
  assert.equal(p.controllerSync!.sessions!["past-17"],3);
});

test('conversation mirrors retain per-segment cursors when archived sessions finish after rotation', async t => {
  const {w,p,host}=await fixture(t);
  p.bot={channelId:'channel',appId:'bot',mode:'local',state:'online',generation:'generation'};
  p.chatSessionId='old';
  const rows=new Map([['old',[{seq:1,role:'assistant' as const,text:'原会话答复'}]],['new',[{seq:1,role:'assistant' as const,text:'续接会话答复'}]]]);
  const reads:{id:string;after:number}[]=[];
  host.controllerRecords=async(id,after)=>{reads.push({id,after});const entries=rows.get(id)!;return {afterSeq:entries.at(-1)!.seq,records:entries.filter(r=>r.seq>after)};};
  await w.syncControllerConversation();
  p.controller!.context={sessions:[{id:'old',startedAt:1,archivedAt:2},{id:'new',startedAt:2}]};p.chatSessionId='new';
  await w.syncControllerConversation();
  rows.get('old')!.push({seq:2,role:'assistant',text:'旧会话队列迟到答复'});
  await w.store.save();await w.store.load();
  await w.syncControllerConversation();await w.syncControllerConversation();
  assert.equal(w.s.channelNotices!.filter(n=>n.text.includes('旧会话队列迟到答复')).length,1);
  assert.equal(reads.filter(x=>x.id==='old'&&x.after===-1).length,1);
  assert.deepEqual(w.controller.project!.controllerSync!.sessions,{old:2,new:1});
});

test('slow summaries release the native maintenance lock and archive turns arriving before commit', async t => {
  const {w,p,host}=await fixture(t);p.chatSessionId='old';w.controller.sessions.bind('old');
  let locked=false;
  const rows=[{id:'old:1',role:'user' as const,text:'原始目标',time:Date.now()}];
  host.controllerHistory=async id=>id==='old'?rows:[];
  host.withControllerMaintenance=async(_id,_signal,action)=>{assert.equal(locked,false);locked=true;try{return await action(new AbortController().signal);}finally{locked=false;}};
  host.summarizeController=async()=>{assert.equal(locked,false);rows.push({id:'old:2',role:'user',text:'总结期间的新输入',time:Date.now()});return '目标尚未执行';};
  host.createControllerSession=async(_a,id)=>{assert.equal(locked,true);return id;};
  await w.controller.sessions.maintain(new AbortController().signal,true);
  assert.notEqual(p.chatSessionId,'old');
  assert.deepEqual((await w.controller.sessions.archive.get<any[]>('sessions','old'))!.map(x=>x.id),['old:1','old:2']);
  assert.deepEqual(p.controller!.context!.checkpoint!.sourceIds,['old:1']);
});

test('summary progress resumes completed batches from the same verified snapshot after interruption', async t => {
  const {w,p,host}=await fixture(t);p.chatSessionId='old';w.controller.sessions.bind('old');
  const rows=Array.from({length:8},(_,i)=>({id:'old:'+i,role:'user' as const,text:(i===0?'START ':'')+'证据'.repeat(3000),time:1}));
  let calls=0,started=0,fail=true;
  host.summarizeController=async(_a,entries)=>{calls++;if(entries.some(x=>x.text.includes('START')))started++;if(calls===2&&fail)throw Error('interrupted summary');return '目标待确认，尚未执行';};
  await assert.rejects(w.controller.sessions.checkpoint(rows,new AbortController().signal),/interrupted/);
  const progress=p.controller!.context!.summaryProgress!;assert.ok(progress.offset>0&&progress.offset<progress.total);
  await w.store.load();fail=false;
  const checkpoint=await w.controller.sessions.checkpoint([...rows,{id:'late',role:'user',text:'后来的输入',time:2}],new AbortController().signal);
  assert.equal(started,1);assert.deepEqual(checkpoint.sourceIds,rows.map(x=>x.id));
});

test('controller accepts another input while the handoff model is still summarizing', async t => {
  const {w,p,host}=await fixture(t);p.chatSessionId='old';w.controller.sessions.bind('old');
  host.controllerBudget=async()=>12000;
  const started=deferred(),release=deferred();
  host.controllerHistory=async id=>id==='old'?Array.from({length:40},(_,i)=>({id:'old:'+i,role:'assistant' as const,text:'旧对话'.repeat(500)+i,time:1})):[];
  host.summarizeController=async()=>{started.resolve();await release.promise;return '旧对话已归档，工作待确认';};
  host.createControllerSession=async(_a,id)=>id;
  try {
    await w.controller.run('第一条输入');await started.promise;
    await Promise.race([w.controller.run('第二条输入'),new Promise((_,reject)=>setTimeout(()=>reject(Error('input blocked behind summary')),1000))]);
    assert.ok(w.s.messages.some(m=>m.text==='第二条输入'&&w.s.triaged.includes(m.id)));
  } finally {release.resolve();await (w.controller as any).maintenance;}
});

test('relevant durable memory is admitted before verbose conversation and unrelated todos', async t => {
  const {assembleContext}=await import('../src/controller-context.js');const {w,p}=await fixture(t);
  p.controller!.memories=[{id:'preference',fact:'CTX 验收证据先青色再橙色',messageIds:['native:source']}];
  p.controller!.context={sessions:[],checkpoint:{id:'cp',summary:'背景'.repeat(450),sourceIds:[],archive:'fixture',digest:'fixture',createdAt:1}};
  const conversation=Array.from({length:12},(_,i)=>({id:'entry:'+i,role:'assistant' as const,text:'历史讨论'.repeat(300),time:i}));
  const input=assembleContext(w.s,p,[],[],conversation,{limit:7000,ceiling:7000,complexity:"standard",count:countTokens},'CTX 验收');
  assert.ok(input.memories.some(m=>m.id==='preference'));assert.ok(countTokens(input)<=7000);
});

test('DSH maintenance waits for active native work and respects cancellation before locking', async t => {
  const {root}=await fixture(t),idle=deferred();let locked=false;
  const host=new DshHost({on:()=>{},sessionController:{agents:{resolveAgent:async()=>({agent:{whenIdle:()=>idle.promise,runMaintenance:async(action:any)=>{locked=true;return action(new AbortController().signal);}}})}}},root,resolve('.'));
  const abort=new AbortController();const work=host.withControllerMaintenance('native',abort.signal,async()=>42);
  await new Promise(r=>setImmediate(r));assert.equal(locked,false);abort.abort();idle.resolve();await assert.rejects(work,/abort/i);assert.equal(locked,false);
  assert.equal(await host.withControllerMaintenance('native',new AbortController().signal,async()=>42),42);assert.equal(locked,true);
});

test("cached bot echoes never enter controller extraction while gateway input still does", async t => {
  const { w, host, p } = await fixture(t);
  w.s.chats.push({ id: "service", name: "bot", kind: "service", lastTime: Date.now(), latestSeq: 1, preview: "", unread: 0 });
  w.s.messages.push(message("service:1", "service"), { ...message("group:bot"), senderId: "hiklinkrobot20261013019600", text: "mirrored output" }, message("group:human"));
  const prompts: any[] = [];
  host.control = async (_a, prompt) => { prompts.push(JSON.parse(prompt)); return empty(); };
  await w.controller.run();
  assert.deepEqual(prompts[0].newMessages.map((m: Message) => m.id), ["group:human"]);
  assert.ok(!JSON.stringify(prompts[0]).includes("mirrored output"));
  await w.controller.run("gateway acceptance input");
  assert.equal(prompts[1].newMessages[0].chatId, `bot:${p.id}`);
  assert.equal(prompts[1].newMessages[0].text, "gateway acceptance input");
  assert.equal(w.s.todos.length, 0);
});


test('each new channel association skips existing segments but reconnects retain new-message backlog', async t => {
  const { w, host, p } = await fixture(t);
  p.chatSessionId = 'current';
  contextState(p).sessions = [{id:'archived',startedAt:1},{id:'current',startedAt:2}];
  const records = new Map([
    ['archived', [{seq:8,role:'assistant' as const,text:'old archived reply'}]],
    ['current', [{seq:3,role:'assistant' as const,text:'old current reply'}]],
  ]);
  let fail = true;
  host.controllerRecords = async(id, afterSeq) => {
    if (fail && id === 'current') throw Error('baseline unavailable');
    return {afterSeq:records.get(id)!.at(-1)!.seq,records:records.get(id)!.filter(r=>r.seq>afterSeq)};
  };
  p.bot = {channelId:'channel',appId:'bot',mode:'local',state:'offline',generation:randomUUID()};
  w.s.paused = true;
  await assert.rejects(w.syncControllerConversation(), /baseline unavailable/);
  assert.equal(p.controllerSync, undefined);
  fail = false;
  await w.syncControllerConversation();
  assert.equal(w.s.channelNotices?.length ?? 0,0);
  assert.deepEqual(p.controllerSync!.sessions, {archived:8,current:3});
  w.s.paused = false;
  records.get('current')!.push({seq:4,role:'assistant',text:'new while offline'});
  await w.syncControllerConversation();
  assert.deepEqual(w.s.channelNotices!.map(n=>n.text), ['new while offline']);
  await w.syncControllerConversation();
  assert.equal(w.s.channelNotices!.length,1);
  p.bot.generation = randomUUID();
  await w.syncControllerConversation();
  assert.equal(w.s.channelNotices!.length,1);
  records.get('current')!.push({seq:5,role:'assistant',text:'new after transfer'});
  await w.syncControllerConversation();
  assert.equal(w.s.channelNotices!.length,2);
  assert.equal(w.s.channelNotices![1]!.text,'new after transfer');
});


test('gateway introduces itself once per association, only when upstream is online', async t => {
  const { w, p } = await fixture(t);
  p.bot = {channelId:'channel',appId:'bot',mode:'local',state:'connecting',generation:randomUUID()};
  const sent: {key:string;text:string}[] = [];
  let online = false;
  w.cloud.request = async(path, body:any) => {
    if (path.endsWith('/polls')) return {data:{gateway_online:online,messages:[],outbound_unknown:0}};
    if (path.endsWith('/messages')) {sent.push(body);return {data:{state:'pending'}};}
    throw Error(path);
  };
  const settle = async () => { for(let i=0;i<50;i++) {await new Promise(r=>setTimeout(r,2));if(p.bot?.introductionQueued) return;} };
  await w.reconnectGateways();
  await new Promise(r=>setTimeout(r,10));
  assert.equal(sent.length,0);
  online = true;
  await w.reconnectGateways(); await settle();
  assert.equal(sent.length,1);
  assert.match(sent[0]!.text,/\*\*主控已连接\*\*/);
  assert.match(sent[0]!.text,/DSH 中你的输入只保留在本地/);
  assert.equal(p.bot.introductionQueued,true);
  await w.store.save();
  const saved = JSON.parse(await readFile(join(w.store.root,"state.json"),"utf8"));
  assert.equal(saved.projects.find((x:WorkProject)=>x.id===p.id)!.bot!.introductionQueued,true);
  await w.reconnectGateways(); await settle();
  assert.equal(sent.length,1);
  p.bot = {...p.bot,generation:randomUUID(),introductionQueued:undefined};
  await w.reconnectGateways(); await settle();
  assert.equal(sent.length,2);
  assert.notEqual(sent[0]!.key,sent[1]!.key);
});

test('latest group replies precede all older personal and group backlog', async t => {
  const {w,host}=await fixture(t);
  const now=Date.now();
  w.s.messages=Array.from({length:60},(_,i)=>({...message('backlog-'+i),time:now-1000+i,mentions:['owner']}));
  const reply={...message('latest'),time:now};
  w.s.todos.push({...draft(reply),id:'tracked',chatId:'group',senderId:'alice',senderName:'Alice',target:w.s.projects[0]!.target,projectId:w.s.projects[0]!.id,state:'pending',createdAt:now,messageIds:[]});
  w.s.messages.push(reply);
  host.control=async (_a,prompt)=>{
    const rows=JSON.parse(prompt).newMessages;
    assert.equal(rows[0].id,'latest');
    assert.ok(rows.length > 0 && rows.length <= 40);
    assert.ok(rows.every((m:Message,i:number)=>!i || rows[i-1].time>=m.time));
    return empty();
  };
  await w.controller.run();
});

test('group clarification from multiple speakers updates the same todo and clears obsolete questions', async t=>{
  const {w,host,p}=await fixture(t);
  const question={...message('question'),time:Date.now()-1000};
  w.s.messages.push(question);
  host.control=async()=>({...empty(),items:[{...draft(question),needsClarification:true}]});
  await w.controller.run();
  const original=w.s.todos[0]!;
  const reply={...message('reply'),senderId:'owner',own:true,text:'已支持，按现有流程使用',time:Date.now()};
  const anchor=message('clarify-anchor');
  w.s.messages.push(reply,anchor);
  p.controller!.lastFinishedAt=0;
  host.control=async()=>({...empty(),items:[{...draft(reply),todoId:original.id,messageIds:[question.id,reply.id,anchor.id],detail:reply.text,steps:['按现有流程使用'],suggestion:'信息已补齐',needsClarification:false}]});
  askFor(host, input => [...around(input), {kind:"todo",id:original.id}]);
  await w.controller.run();
  assert.equal(w.s.todos.length,1);
  assert.equal(original.detail,reply.text);
  assert.equal(original.needsClarification,false);
  assert.deepEqual(original.messageIds,[question.id,reply.id,anchor.id]);
});

test('older backlog cannot overwrite a newer clarification or duplicate its todo', async t=>{
  const {w,host,p}=await fixture(t);
  const now=Date.now();
  const latest={...message('latest-answer'),time:now};
  w.s.messages.push(latest);
  host.control=async()=>({...empty(),items:[{...draft(latest),detail:'已确认分批生成',needsClarification:false}]});
  await w.controller.run();
  const todo=w.s.todos[0]!;
  const old={...message('older-question'),time:now-1000};
  w.s.messages.push(old);
  p.controller!.lastFinishedAt=0;
  host.control=async()=>({...empty(),items:[{...draft(old),todoId:todo.id,detail:'是否支持尚不清楚',needsClarification:true}]});
  askFor(host, input => [...around(input), {kind:"todo",id:todo.id}]);
  await w.controller.run();
  assert.equal(w.s.todos.length,1);
  assert.equal(todo.detail,'已确认分批生成');
  assert.equal(todo.needsClarification,false);
  assert.ok(todo.messageIds.includes(old.id));
});

test('unmentioned untracked groups never enter processing or image reading', async t => {
  const {w,host}=await fixture(t);
  w.s.messages=[{...message('noise'),mentions:['someone-else']},{...imageMessage('noise-image'),mentions:[]}];
  let calls=0, downloads=0;
  host.control=async()=>{calls++;return empty();};
  w.files.preview=async()=>{downloads++;throw Error('excluded image was downloaded');};
  await w.controller.run();
  assert.equal(calls,0);
  assert.equal(downloads,0);
  assert.equal(w.progress.waitingMessages,0);
  assert.deepEqual(w.s.triaged,[]);
});

test('tracked group followup receives original todo despite 121 unrelated tasks and updates it', async t => {
  const {w,host,p}=await fixture(t);
  const receivedAt = Date.now() - 5000;
  const question={...message('timeout-question'),mentions:['owner'],time:receivedAt};
  p.bot={channelId:'channel',appId:'bot',mode:'local',state:'offline',generation:'g'};
  w.s.messages.push(question);
  host.control=async()=>({...empty(),items:[{...draft(question),detail:'检查长输出超时并补充诊断证据。'.repeat(60),needsClarification:true}]});
  await w.controller.run();
  const original=w.s.todos[0]!;
  w.s.todos.unshift(...Array.from({length:121},(_,i)=>({...structuredClone(original),id:'unrelated-'+i,chatId:'other',messageIds:[],detail:'看看能否让对象分批吐出'.repeat(20)})));
  const reply={...message('batch-reply'),mentions:[],senderId:'owner',own:true,text:'看看能否让对象分批吐出',time:receivedAt+1000};
  const anchor={...message('followup-anchor'),time:receivedAt+2000};
  w.s.messages.push(reply,anchor);p.controller!.lastFinishedAt=0;
  host.control=async(_a,prompt)=>{
    const input=JSON.parse(prompt);
    assert.ok(input.existingTodos.some((todo:any)=>todo.id===original.id),'linked todo must be loaded');
    assert.equal(input.existingTodos.length,1);
    return {...empty(),items:[{...draft(reply),todoId:original.id,messageIds:[anchor.id,reply.id],detail:reply.text,needsClarification:true}]};
  };
  askFor(host, input => [...around(input), {kind:"todo",id:original.id}]);
  await w.controller.run();
  assert.equal(w.s.todos.length,122);
  assert.equal(original.detail,reply.text);
  assert.equal(w.s.channelNotices?.length,1,'only initial creation warrants a notification');
  assert.equal(original.state,'pending');
});

test('tracked group replies without a new personal mention never trigger a model call', async t => {
  const {w,host,p}=await fixture(t);
  const question=message('original');w.s.messages.push(question);
  host.control=async()=>({...empty(),items:[draft(question)]});await w.controller.run();
  w.s.messages.push({...message('reply'),mentions:[]});p.controller!.lastFinishedAt=0;
  host.control=async()=>{throw Error('background reply must not trigger extraction');};
  await w.controller.run();
  assert.equal(w.progress.waitingMessages,0);
  assert.equal(w.s.todos.length,1);
});

test('linked todo that cannot fit is left pending instead of silently omitted', async t => {
  const {w,host,p}=await fixture(t);
  host.controllerBudget=async()=>12000;
  const question=message('large-original');w.s.messages.push(question);
  host.control=async()=>({...empty(),items:[draft(question)]});
  await w.controller.run();
  w.s.todos[0]!.detail='需要保留的已有结论'.repeat(10000);
  const reply=message('large-followup');w.s.messages.push(reply);
  p.controller!.lastFinishedAt=0;
  host.control=async()=>{throw Error('must not call model with missing todo');};
  askFor(host, () => [{kind:'todo',id:w.s.todos[0]!.id}]);
  await assert.rejects(w.controller.run(),/取证超过上下文预算/);
  assert.ok(!w.s.triaged.includes(reply.id));
});

test('structured mentions admit owner and broadcasts but exclude names in plain text', async t => {
  const {w,host}=await fixture(t);
  w.s.messages=[{...message('owner-mention'),mentions:['owner']},{...message('all-mention'),mentions:['all']},{...message('plain-name'),mentions:[],text:'@owner @所有人 杰哥'}];
  const submitted:string[]=[];
  host.control=async(_a,prompt)=>{const rows=JSON.parse(prompt).newMessages;assert.equal(rows.length,1);submitted.push(rows[0].id);return empty();};
  await w.controller.drain();
  assert.deepEqual(submitted.sort(),['all-mention','owner-mention']);
  assert.ok(!w.s.triaged.includes('plain-name'));
});

test('native context does not recall unmentioned untracked group archives', async t => {
  const {w,host,p}=await fixture(t);
  let context!: (query:string)=>Promise<{text:string;limit:number}>;
  host.bindControllerContext=(_id,callback)=>{context=callback;};
  w.controller.sessions.bind('admission-session');
  await w.controller.sessions.archive.put('messages','admission-archive',[
    {...message('archive-noise'),mentions:[],text:'缓存转圈'},
    {...message('archive-mentioned'),mentions:['owner'],text:'缓存转圈'},
  ]);
  const input=JSON.parse((await context('缓存转圈')).text);
  assert.deepEqual(input.history.map((m:Message)=>m.id),['archive-mentioned']);
});

test('native context remains usable after project memories are populated', async t => {
  const {w,host,local}=await fixture(t);
  host.controllerBudget=async()=>12000;
  local.profile={summary:'设备职责说明。'.repeat(800),sources:['README.md'],fingerprint:'native-profile',available:true,updatedAt:Date.now()};
  let context!: (query:string)=>Promise<{text:string;limit:number}>;
  host.bindControllerContext=(_id,callback)=>{context=callback;};
  w.controller.sessions.bind('profile-context-session');
  const result=await context('请调查设备编号');
  const input=JSON.parse(result.text);
  assert.ok(countTokens(result.text)<=w.controller.project!.controller!.context!.lastBudget!.limit-512);
  assert.equal(input.projects[0].id,local.id);
  assert.ok(input.projects[0].description.startsWith('设备职责说明。'));
  assert.ok(input.projects[0].description.length<local.profile.summary.length);
});

test('large-model context grows with declared capacity while reserving the configured output', async t => {
  const {w,host,local}=await fixture(t);
  host.controllerBudget=async()=>inputBudget(500000);
  local.profile={summary:'设备职责说明。'.repeat(40000),sources:['README.md'],fingerprint:'large-profile',available:true,updatedAt:Date.now()};
  let context!: (query:string)=>Promise<{text:string;limit:number}>;
  host.bindControllerContext=(_id,callback)=>{context=callback;};
  w.controller.sessions.bind('large-context-session');
  const result=await context('请调查设备编号');
  assert.equal(result.limit,500000);
  assert.ok(Buffer.byteLength(result.text)>84940,'project context is not capped at 85 KB');
  const normal=w.controller.project!.controller!.context!.lastBudget!;
  assert.equal(normal.unit,"tokens");assert.ok(countTokens(result.text)<=normal.limit-512);
  const deep=await context('深入分析跨模块根因');
  assert.ok(deep.text.length>result.text.length);assert.ok(w.controller.project!.controller!.context!.lastBudget!.limit>normal.limit);
  assert.equal(inputBudget(1000000),1000000);
  assert.equal(inputBudget(500000,32768),467232);
  assert.equal(inputBudget(32768),32768);
  assert.equal(inputBudget(8192),8192);
  assert.throws(()=>inputBudget(8192,8192),/容量不足/);
});

test('background extraction admits Unicode evidence by tokens rather than UTF-8 bytes', async t => {
  const {w,host,p,root}=await fixture(t);
  const capacity=65536; // Leave room for the evolving controller instructions as well as evidence.
  const source='设备编号事实。'.repeat(5000);
  assert.ok(Buffer.byteLength(source)>84940);assert.ok(countTokens(source)<inputBudget(capacity));assert.ok(Buffer.byteLength(source)>inputBudget(capacity));
  let calls=0;
  const dsh=new DshHost({tokenMeter,on(){},llm:{resolveModelInfo:async()=>({context:{contextWindow:capacity}}),stream:async function* (input:any){
    calls++;assert.match(input.messages[0].content[0].text,/设备编号事实/);
    yield {type:'text-delta',text:JSON.stringify(empty())};yield {type:'finish',reason:{kind:'stop'}};
  }}},root,resolve('.'));
  host.control=(...args)=>dsh.control(...args);
  host.controllerBudget=(...args)=>dsh.controllerBudget(...args);
  await w.controller.run(source);
  assert.equal(calls,1);assert.equal(p.controller!.context!.lastBudget!.unit,'tokens');
  assert.ok(p.controller!.context!.lastBudget!.estimated<=p.controller!.context!.lastBudget!.limit);
});

test('complexity and evidence demand scale allocation within each model ceiling', () => {
  const ceiling=inputBudget(500000);
  const simple=allocateTokens(ceiling,contextComplexity('查编号'));
  const standard=allocateTokens(ceiling,contextComplexity('调查设备故障'));
  const deep=allocateTokens(ceiling,contextComplexity('跨模块根因分析'));
  assert.ok(simple.limit<standard.limit && standard.limit<deep.limit);
  assert.equal(contextComplexity('分析',[{contextComplexity:'deep'}]),'deep');
  assert.ok(allocateTokens(ceiling,'simple',300000).limit>standard.limit);
  assert.equal(allocateTokens(ceiling,'simple',500000).limit,ceiling);
  assert.ok(allocateTokens(inputBudget(1000000),'deep').limit>deep.limit);
  for(const invalid of [NaN,Infinity,0,-1]) assert.throws(()=>inputBudget(invalid),/容量/);
});

test('short native conversations do not rotate merely because they contain forty replies', async t => {
  const {w,p,host}=await fixture(t);p.chatSessionId='many-short-turns';w.controller.sessions.bind(p.chatSessionId);
  host.controllerBudget=async()=>inputBudget(500000);
  host.controllerHistory=async()=>Array.from({length:60},(_,i)=>({id:p.chatSessionId+':'+i,role:'assistant' as const,text:'已收到',time:i}));
  host.createControllerSession=async()=>{assert.fail('short turns still fit');};
  host.summarizeController=async()=>{assert.fail('no premature summary');};
  await w.controller.sessions.maintain(new AbortController().signal);
  assert.equal(p.chatSessionId,'many-short-turns');
});

test('investigation token allocation grows on tool-only steps and survives restart and model changes', async t => {
  const {root,local}=await fixture(t);const handlers=new Map<string,any>();
  let pressure=10000,capacity=500000,compact=true,compactions=0;
  const allowed:string[][]=[];
  const agent={model:{select(){},current:()=>({provider:"test",model:"test"})},id:'investigation-budget',session:{},ctx:{tools:{restrict:({allow}:{allow:string[]})=>allowed.push(allow)}}};
  const ctx={on:(name:string,fn:any)=>handlers.set(name,fn),agents:{get:()=>agent},
    tokenMeter:{...tokenMeter,measure:()=>({totalTokens:pressure})},
    llm:{resolveCallConfig:async()=>({provider:'test',model:'test-model'}),resolveModelInfo:async()=>({context:{contextWindow:capacity}})},
    agentPresets:{serviceFor:()=>({compactIfNeeded:async()=>{compactions++;if(compact)pressure=40000;}})},
    sessionController:{create:async()=>({sessionId:agent.id}),prompt:async()=>{},agents:{}}};
  const dsh=new DshHost(ctx,root,resolve('.'));
  await dsh.start(local.target,local.assistant,'只读调查','request',async()=>{},false,true,'simple');
  const step=()=>handlers.get('agent/pre-step')({agent,signal:new AbortController().signal},async()=>({kind:'enter',messages:[]}));
  const saved=async()=>JSON.parse(await readFile(join(root,'investigation-context',agent.id+'.json'),'utf8'));
  await step();const first=await saved();assert.equal(first.budget.unit,'tokens');assert.equal(first.complexity,'simple');
  pressure=350000;await step();const grown=await saved();assert.ok(grown.budget.limit>first.budget.limit);assert.equal(grown.complexity,'deep');
  new DshHost(ctx,root,resolve('.'));capacity=131072;pressure=140000;
  await step();const smaller=await saved();assert.equal(smaller.budget.ceiling,inputBudget(capacity));assert.ok(smaller.budget.estimated<=smaller.budget.limit);assert.equal(compactions,1);
  compact=false;pressure=140000;await assert.rejects(step(),/调查超过模型 token 容量/);
  assert.ok(allowed.every(tools=>JSON.stringify(tools)===JSON.stringify(['read','glob','grep'])));
});

test('one-week personal and broadcast mentions are the only group queue entries even with tracked work', async t => {
  const {w,host,p}=await fixture(t);
  const seed=message('seed');w.s.messages.push(seed);
  host.control=async()=>({...empty(),items:[draft(seed)]});await w.controller.run();
  const now=Date.now();
  w.s.messages.push({...message('noise'),mentions:[]}, {...message('broadcast'),mentions:['all']},
    {...message('expired'),time:now-7*86400000-1}, {...message('expired-all'),mentions:['all'],time:now-7*86400000-1}, {...message('anchor'),time:now});
  assert.equal(w.progress.waitingMessages,2);
  p.controller!.lastFinishedAt=0;
  const submitted:string[]=[];
  host.control=async(_a,prompt)=>{const rows=JSON.parse(prompt).newMessages;assert.equal(rows.length,1);submitted.push(rows[0].id);return empty();};
  await w.controller.drain();
  assert.deepEqual(submitted.sort(),['anchor','broadcast']);
});

test('mention expands bounded remote group context without queuing background replies', async t => {
  const {w,host,cli,p}=await fixture(t);
  const seed=message("remote-seed");w.s.messages.push(seed);
  host.control=async()=>({...empty(),items:[draft(seed)]});await w.controller.run();
  const original=w.s.todos[0]!;p.controller!.lastFinishedAt=0;
  w.history=Workbench.prototype.history.bind(w);
  const anchor={...message('anchor-context'),seq:100};w.s.messages.push(anchor);
  const calls:string[][]=[];
  cli.call=async args=>{
    calls.push(args);
    if(args[1]==='detail') return {data:{msgCurrSeq:500}};
    return {data:[{seqId:101,senderUid:'owner',content:'建议分批返回，仍需验证',gmtCreated:Date.now()}]};
  };
  host.control=async(_a,prompt)=>{
    const input=JSON.parse(prompt);
    assert.deepEqual(input.newMessages.map((m:Message)=>m.id),[anchor.id]);
    const reply=input.history.find((m:Message)=>m.seq===101);
    assert.ok(reply,'group context must be fetched around the mention');
    return {...empty(),items:[{...draft(anchor),todoId:original.id,messageIds:[anchor.id,reply.id],detail:reply.text}]};
  };
  askFor(host, input => [...around(input), {kind:"todo",id:original.id}]);
  await w.controller.run();
  assert.ok(calls.some(args=>args.includes('--begin-seq')&&args.includes('70')&&args.includes('115')));
  assert.equal(w.progress.waitingMessages,0);
  assert.equal(w.s.todos.length,1);
  assert.equal(original.detail,"建议分批返回，仍需验证");
  assert.ok(w.s.messages.some(m=>m.seq===101 && original.messageIds.includes(m.id)));
});

test('failed mention context expansion leaves anchor pending after the model requests context', async t => {
  const {w,host}=await fixture(t);
  w.s.messages.push(message('fetch-fails'));
  w.history=async()=>{throw Error('context unavailable');};
  host.control=async()=>{throw Error('must wait for context');};
  askFor(host, around);
  await assert.rejects(w.controller.run(),/context unavailable/);
  assert.equal(w.progress.waitingMessages,1);
  assert.deepEqual(w.s.triaged,[]);
});

test('queue count stays responsive with thousands of messages and tracked todos', async t => {
  const {w}=await fixture(t);
  w.s.chats[0]!.kind='direct';
  w.s.messages=Array.from({length:4000},(_,i)=>message('load-'+i));
  const source=w.s.messages.at(-1)!;
  w.s.todos=Array.from({length:120},(_,i)=>({...draft(source),id:'load-todo-'+i,chatId:'group',senderId:'alice',senderName:'Alice',target:w.s.projects[0]!.target,projectId:w.s.projects[0]!.id,state:'pending' as const,createdAt:Date.now()}));
  const start=performance.now();
  assert.equal(w.progress.waitingMessages,4000);
  assert.ok(performance.now()-start<1000,'queue counting must not repeatedly resolve todo provenance');
});

test("high-confidence open-project routing investigates, asks, resumes and verifies without manual assignment", async t => {
  const { w, host, p, local, starts } = await fixture(t);
  p.controller!.autoProgress = "execute";
  p.controller!.historyImportedAt = 0;
  const m = message("auto-source"); w.s.messages.push(m);
  const modes: boolean[] = [];
  const start = host.start;
  host.start = (...args) => { modes.push(!!args[6]); return start(...args); };
  host.control = async () => ({ ...empty(), items: [{ ...draft(m), acceptance: ["重连测试通过"],
    projectMatches: [{projectId:local.id,score:.96,reason:"设备测试归属本地测试项目",messageIds:[m.id]}] }] });
  askFor(host, () => [{kind:"project",id:local.id}]);
  await w.controller.run();
  const todo = w.s.todos[0]!;
  await w.setTodoAutoProgress([todo.id], true);
  assert.equal(todo.projectId, local.id); assert.equal(todo.progression?.phase, "investigating");
  assert.deepEqual(modes, [true]);
  const report = (status:string, questions:string[]=[]) => ({status,summary:"检查了重连实现",questions,nextStep:questions.length?"请确认设备型号":"执行重连测试",evidence:["src/reconnect.ts:10"],checks:status==="completed"?[{criterion:"重连测试通过",passed:true,evidence:"本地测试通过"}]:[]});
  host.observe = async () => ({state:"done",result:"AMR_RESULT\n"+JSON.stringify(report("needs_info",["设备型号是什么？"]))});
  await w.monitor();
  assert.equal(todo.state,"pending"); assert.equal(todo.progression?.phase,"waiting");
  p.controller!.lastFinishedAt=0; await w.controller.run();
  assert.equal(starts.length,1,"waiting does not relaunch itself");
  host.control = async (_a,prompt) => {
    const data=JSON.parse(prompt), reply=data.newMessages[0];
    return {...empty(),items:[{...draft(reply),todoId:todo.id,detail:"设备型号 A，验证重连",questions:[],acceptance:["重连测试通过"],projectMatches:[{projectId:local.id,score:.96,reason:"仍为原设备项目",messageIds:[reply.id]}]}]};
  };
  await w.controller.run("设备型号 A");
  assert.equal(starts.length,2); assert.equal(todo.progression?.phase,"investigating");
  host.observe = async () => ({state:"done",result:"AMR_RESULT\n"+JSON.stringify(report("ready"))});
  await w.monitor(); p.controller!.lastFinishedAt=0; await w.controller.run();
  assert.equal(starts.length,3); assert.equal(todo.progression?.phase,"executing");
  assert.deepEqual(modes,[true,true,false]);
  host.observe = async () => ({state:"done",result:"AMR_RESULT\n"+JSON.stringify(report("completed"))});
  await w.monitor(); assert.equal(todo.state,"tracking"); assert.equal(todo.progression?.phase,"verified");
  assert.equal(w.s.replies.length,0,"automatic progress never sends a group reply");
});

test("routing requires high score, margin and a currently open target", async t => {
  const { w, host, p, local, starts } = await fixture(t);
  p.controller!.historyImportedAt=0;
  const other={...structuredClone(local),id:randomUUID(),name:"另一个项目"};w.s.projects.push(other);
  let score=.89, runner=.2;
  host.control=async (_a,prompt)=>{const m=JSON.parse(prompt).newMessages[0];return {...empty(),items:[{...draft(m,m.id),projectMatches:[{projectId:local.id,score,reason:"本地设备测试",messageIds:[m.id]},{projectId:other.id,score:runner,reason:"候选",messageIds:[m.id]}]}]};};
  await w.controller.run("低匹配");assert.equal(starts.length,0);
  score=.95;runner=.9;await w.controller.run("两个项目接近");assert.equal(starts.length,0);
  host.projects=async()=>[];
  host.control=async (_a,prompt)=>{assert.deepEqual(JSON.parse(prompt).projects,[]);return empty();};
  await w.controller.run("项目已经关闭");assert.equal(starts.length,0);
});

test("project memory refreshes from bounded files, pauses on close, and is cleaned on removal", async t => {
  const { refreshProjectProfiles } = await import("../src/controller-progression.js");
  const { w, host, local, p, root } = await fixture(t);
  local.target={kind:"local",workspaceId:"local",path:root,name:local.name};
  host.projects=async()=>[{id:"local",name:local.name,path:root}];
  await writeFile(join(root,"README.md"),"# 设备测试\n负责设备重连与通信回归。");
  await refreshProjectProfiles(w);
  assert.match(local.profile!.summary,/设备重连/);assert.deepEqual(local.profile!.sources,["README.md"]);
  const fingerprint=local.profile!.fingerprint;
  await writeFile(join(root,"README.md"),"# 新职责\n负责调度回归。");await refreshProjectProfiles(w);
  assert.notEqual(local.profile!.fingerprint,fingerprint);
  host.projects=async()=>[];await refreshProjectProfiles(w);assert.equal(local.profile!.available,false);
  const m=message("cleanup");w.s.messages.push(m);
  w.s.todos.push({...draft(m),id:"cleanup",chatId:m.chatId,senderId:m.senderId,senderName:m.senderName,target:local.target,projectId:local.id,controllerId:p.id,state:"pending",createdAt:Date.now(),recommendedProjectId:local.id,projectMatches:[{projectId:local.id,score:.96,reason:"对应项目",messageIds:[m.id]}]});
  await w.removeProject(local.id);
  assert.ok(!w.s.projects.includes(local));assert.equal(w.s.todos[0]!.projectId,p.id);
  assert.equal(w.s.todos[0]!.recommendedProjectId,undefined);assert.deepEqual(w.s.todos[0]!.projectMatches,[]);
  assert.match(await readFile(join(root,"README.md"),"utf8"),/新职责/,"source files preserved");
});

test("worker completion without acceptance evidence requires review and is not relaunched", async t => {
  const { w, host, p, local, starts }=await fixture(t);p.controller!.historyImportedAt=0;
  host.control=async (_a,prompt)=>{const m=JSON.parse(prompt).newMessages[0];return {...empty(),items:[{...draft(m),acceptance:["测试通过"],projectMatches:[{projectId:local.id,score:.99,reason:"设备测试",messageIds:[m.id]}]}]};};
  await w.controller.run("测试设备");host.observe=async()=>({state:"done",result:"我已完成"});await w.monitor();
  assert.equal(w.s.todos[0]!.state,"failed");assert.equal(w.s.todos[0]!.progression?.phase,"review");
  p.controller!.lastFinishedAt=0;await w.controller.run();assert.equal(starts.length,1);
});

test("clarification replies only update a waiting task and cannot create unrelated work", async t => {
  const { w, host, p, local }=await fixture(t);p.controller!.historyImportedAt=0;
  const m=message("question-source");w.s.messages.push(m);
  host.control=async()=>({...empty(),items:[{...draft(m),projectMatches:[{projectId:local.id,score:.99,reason:"设备测试职责",messageIds:[m.id]}]}]});
  askFor(host, () => [{kind:"project",id:local.id}]);
  await w.controller.run();
  host.observe=async()=>({state:"done",result:'AMR_RESULT\n'+JSON.stringify({status:"needs_info",summary:"需要设备型号",questions:["型号？"],nextStep:"回答型号",evidence:["README.md"],checks:[]})});
  await w.monitor();
  const todo=w.s.todos[0]!;
  await w.setTodoAutoProgress([todo.id], true);
  const reply={...message("ordinary-reply"),mentions:[],text:"型号 A",time:Date.now()+1};w.s.messages.push(reply);
  host.control=async(_a,prompt)=>{const input=JSON.parse(prompt);assert.equal(input.messagePolicies[0].canCreate,false);assert.equal(input.existingTodos[0].id,todo.id);return {...empty(),items:[{...draft(reply),todoId:todo.id,detail:"型号 A"}]};};
  askFor(host, () => [{kind:"todo",id:todo.id}]);
  p.controller!.lastFinishedAt=0;await w.controller.run();
  assert.equal(w.s.todos.length,1);assert.equal(todo.detail,"型号 A");assert.ok(w.s.triaged.includes(reply.id));
});

test("DSH investigation restricts real tools before delivering its prompt", async t => {
  const { root, local }=await fixture(t);
  let allowed:string[]|undefined;
  const agent={model:{select(){},current:()=>({provider:"test",model:"test"})},ctx:{tools:{restrict:({allow}:any)=>{allowed=allow;},guard:()=>{}}}};
  const ctx:any={on:()=>{},agents:{get:()=>agent},llm:{resolveCallConfig:async()=>({provider:"test",model:"test-model"})},sessionController:{create:async()=>({sessionId:"read-only-worker"}),agents:{},prompt:async()=>{assert.deepEqual(allowed,["read","glob","grep"]);}}};
  const host=new DshHost(ctx,root,resolve("."));
  await host.start(local.target,local.assistant,"调查","request",async()=>{},false,true);
});

test("project understanding is sourced, refreshed on description change, and reused between scans", async t => {
  const { refreshProjectProfiles }=await import("../src/controller-progression.js");
  const { w, host, local, root }=await fixture(t);
  local.target={kind:"local",workspaceId:"local",path:root,name:local.name};
  host.projects=async()=>[{id:"local",name:local.name,path:root}];
  let calls=0;
  host.describeProject=async(_a,description)=>{calls++;assert.match(description,/README.md/);return {summary:"设备测试",responsibilities:["重连验证"],keywords:["设备","重连"]};};
  await writeFile(join(root,"README.md"),"负责设备重连验证");
  await refreshProjectProfiles(w,true);await refreshProjectProfiles(w,true);assert.equal(calls,1);
  assert.deepEqual(local.profile!.understanding!.responsibilities,["重连验证"]);
  await writeFile(join(root,"README.md"),"负责设备重连与调度验证");await refreshProjectProfiles(w,true);assert.equal(calls,2);
});

test("dispatch rules bind authorization to original request while same-chat clarification supplies evidence", async t => {
  const { w, local, rule }=await fixture(t);const m=message("original");
  const reply={...message("reply"),senderId:"bob",text:"设备型号 A",mentions:[]};
  const todo={...draft(m),id:"t",chatId:m.chatId,senderId:m.senderId,senderName:m.senderName,target:local.target,state:"pending" as const,createdAt:Date.now(),messageIds:[m.id,reply.id],requestMessageIds:[m.id],requestAction:"test" as const};
  assert.equal(matchesRule(rule(),todo,[m,reply]),true);
  assert.equal(matchesRule(rule(),{...todo,action:"change"},[m,reply]),false);
  assert.equal(matchesRule(rule(),todo,[m,{...reply,chatId:"another"}]),false);
  w.s.messages.push(m,reply);
});

async function clarificationFixture(t: any) {
  const f = await fixture(t);
  const {w,host,p,local,cli}=f;
  host.verifyReply = async () => ({ confidence:1, supported:true, lowRisk:true, alreadyAnswered:false,
    waitRequested:false, recipientClear:true, clarificationOnly:true, clarificationAppropriate:true, reason:"合成场景中的必要澄清" });
  p.controller!.historyImportedAt=0;
  const m=message("source-question");w.s.messages.push(m);
  host.control=async()=>({...empty(),items:[{...draft(m),acceptance:["重连测试通过"],projectMatches:[{projectId:local.id,score:.97,reason:"设备重连职责",messageIds:[m.id]}]}]});
  const sends:string[][]=[];
  cli.call=async args=>{if(args[0]==="im" && args[1]==="send") sends.push(args);return {errcode:0};};
  askFor(host, () => [{kind:"project",id:local.id}]);
  await w.controller.run();
  const todo=w.s.todos[0]!;
  host.observe=async()=>({state:"done",result:"AMR_RESULT\n"+JSON.stringify({status:"needs_info",summary:"已找到重连实现",questions:["请确认设备型号？","是否允许调整测试范围？"],sourceQuestions:["请确认设备型号？"],nextStep:"等待型号和范围确认",evidence:["src/reconnect.ts:10"],checks:[]})});
  await w.observeRuns();
  return {...f,m,todo,sends};
}

test("clarification voice: source questions are plain conversation text with internal tracking preserved",async t=>{
  const {w,todo}=await clarificationFixture(t);
  const {queueSourceClarification}=await import("../src/source-clarification.js");
  w.s.replies=[];
  queueSourceClarification(w,todo,w.s.runs.find(r=>r.id===todo.runId)!);
  assert.equal(w.s.replies[0]!.text,"请确认设备型号？");
  assert.equal(w.s.replies[0]!.clarification?.todoId,todo.id);
});

for(const delivery of ["automatic","draft"] as const)test(`clarification voice: ${delivery} questions strip legacy prefixes and expire when the owner's style changes`,async t=>{
  const {w,p,host}=await fixture(t);
  const source=message("plain-clarification");w.s.messages.push(source);
  p.controller!.memories.push({id:"voice",scope:"user",fact:"直接简短",messageIds:[],style:{dimension:"tone",basis:"explicit"}});
  host.verifyReply=async(_a,json)=>{
    const input=JSON.parse(json);assert.equal(input.proposal.text,"设备重连失败，先确认下型号？");
    assert.equal(input.communicationStyle[0].fact,"直接简短");
    return {confidence:1,supported:true,lowRisk:true,alreadyAnswered:false,waitRequested:false,recipientClear:true,
      clarificationOnly:true,clarificationAppropriate:true,reason:"纯正文符合本人风格"};
  };
  const {prepareAutomaticReply,currentPreparedReply}=await import("../src/automatic-reply.js");
  const result=await prepareAutomaticReply(w,{purpose:"clarification",delivery,messageIds:[source.id],
    text:"【工作台助理】\n[amr-test-work · 澄清 12345678]\n设备重连失败，先确认下型号？",confidence:1,
    claims:[{text:"设备重连失败",sourceIds:[source.id]}]},[source],[source],w.controllerSignal);
  assert.ok(result.reply);assert.equal(result.reply.text,"设备重连失败，先确认下型号？");
  assert.equal(currentPreparedReply(w,result.reply),true);
  p.controller!.memories[0]!.fact="沿用当前对话的称呼";
  assert.equal(currentPreparedReply(w,result.reply),false);
});

test("clarification voice: source review receives effective style and genuine chat examples and invalidates stale approval",async t=>{
  const {w,p,todo,host}=await clarificationFixture(t);
  p.controller!.preferences="用我的口吻，少客套";
  p.controller!.memories.push({id:"voice",scope:"user",fact:"直接简短",messageIds:[],style:{dimension:"tone",basis:"explicit"}},
    {id:"old-voice",scope:"user",status:"forgotten",fact:"旧客套习惯",messageIds:[],style:{dimension:"tone",basis:"observed"}});
  w.s.messages.push({...message("manual-example"),own:true,senderId:"owner",seq:0,text:"先看下现在用的哪个版本",time:Date.now()-60000});
  w.s.messages.push({...message("credential-not-style"),own:true,senderId:"owner",seq:0,text:"password: fixture-do-not-use",time:Date.now()-50000});
  let calls=0;
  host.verifyReply=async(_a,json)=>{
    calls++;const input=JSON.parse(json);
    assert.equal(input.preferences,p.controller!.preferences);
    assert.equal(input.communicationStyle[0].fact,p.controller!.memories[0]!.fact);
    assert.equal(input.communicationStyle.length,1);
    assert.deepEqual(input.styleExamples,["先看下现在用的哪个版本"]);
    return {confidence:1,supported:true,lowRisk:true,alreadyAnswered:false,waitRequested:false,recipientClear:true,
      clarificationOnly:true,clarificationAppropriate:true,reason:"已核对当前风格"};
  };
  const {reviewSourceClarification,sourceClarificationReviewed}=await import("../src/source-clarification.js");
  const reply=w.s.replies[0]!;
  assert.equal(await reviewSourceClarification(w,reply),true);
  p.controller!.memories[0]!.fact="先说结论，再用一句话提问";
  assert.equal(sourceClarificationReviewed(w,reply),false);
  assert.equal(await reviewSourceClarification(w,reply),true);assert.equal(calls,2);
  assert.equal(reply.clarification?.todoId,todo.id);
});

test("clarification voice: an unlabelled sent clarification remains automated and is not a human reply or style sample",async t=>{
  const {w,p,todo}=await clarificationFixture(t);
  const {isBotMessage,isClarificationReply}=await import("../src/message-context.js");
  const {styleSamples}=await import("../src/communication-style.js");
  const reply=w.s.replies[0]!;reply.text="重连失败先看下型号？";reply.state="sent";reply.sentAt=Date.now()-1000;
  const echo={...message("outgoing-echo"),own:true,senderId:"owner",seq:2,text:reply.text,time:Date.now()};
  w.s.messages.push(echo);
  assert.equal(isBotMessage(w.s,echo),true);
  assert.equal(isClarificationReply(w.s,echo),false);
  assert.equal(styleSamples(w.s,p,[]).some(m=>m.id===echo.id),false);
  assert.equal(isBotMessage(w.s,{...echo,own:false,senderId:todo.senderId}),false,"对方引用同一句话仍是业务输入");
});

test("clarification voice: worker questions receive the owner's current conversation examples",async t=>{
  const {w,p,todo,local}=await clarificationFixture(t);
  const {workerHandoff}=await import("../src/worker-handoff.js");
  p.controller!.preferences="直接发正文";
  w.s.messages.push({...message("manual-voice-example"),own:true,senderId:"owner",seq:0,text:"先确认下版本",time:Date.now()-60000});
  const brief=await workerHandoff(w,todo,local);
  assert.match(brief.prompt,/styleExamples/);assert.match(brief.prompt,/先确认下版本/);
});

test("clarification quality: a report with five gaps sends at most two and retains the remaining gaps", async t => {
  const { w, todo } = await clarificationFixture(t);
  const { queueSourceClarification } = await import("../src/source-clarification.js");
  w.s.replies = [];
  todo.questions = ["设备型号？", "当前版本？", "在哪个环境？", "能补充日志吗？", "能补充回执吗？"];
  todo.sourceQuestions = [...todo.questions];
  queueSourceClarification(w, todo, w.s.runs.find(r => r.id === todo.runId)!);
  assert.ok(w.s.replies[0]!.clarification!.questions.length <= 2);
  assert.equal(todo.questions.length, 5, "未外发的问题仍应留在事项内");
});

test("clarification quality: an image source uses a readable subject without an internal tracking marker", async t => {
  const { w, todo, m } = await clarificationFixture(t);
  const { queueSourceClarification } = await import("../src/source-clarification.js");
  m.text = "";
  m.attachment = imageMessage("image").attachment;
  todo.title = "设备断线后无法重连";
  todo.sourceClarification = {context:"您刚才反馈设备断线后无法重连。",purpose:"为确认应检查哪一款设备的重连实现，想核对当前设备型号。"};
  w.s.replies = [];
  queueSourceClarification(w, todo, w.s.runs.find(r => r.id === todo.runId)!);
  assert.match(w.s.replies[0]!.text, /设备断线后无法重连/);
  assert.ok(w.s.replies[0]!.text.indexOf("您刚才反馈") < w.s.replies[0]!.text.indexOf("为确认"));
  assert.ok(w.s.replies[0]!.text.indexOf("为确认") < w.s.replies[0]!.text.indexOf("请确认设备型号"));
  assert.doesNotMatch(w.s.replies[0]!.text, /您提供的事项|amr-test-work|澄清 [a-f0-9]{8}/);
});

test("clarification quality: the independent review blocks environment questions about supplemental screenshots", async t => {
  const { w, todo, host, sends } = await clarificationFixture(t);
  let reviewed = 0;
  host.verifyReply = async (_a, prompt) => {
    reviewed++;
    const input = JSON.parse(prompt);
    assert.equal(input.proposal.purpose, "clarification");
    assert.equal(input.todo.id, todo.id);
    return { confidence: 1, supported: true, lowRisk: true, alreadyAnswered: false, waitRequested: false,
      recipientClear: true, clarificationOnly: true, clarificationAppropriate: false,
      reason: "截图只是箱型列表补充，确认其环境不影响当前绑定问题的处理" };
  };
  await w.flushSourceClarifications();
  assert.equal(reviewed, 1);
  assert.equal(sends.length, 0);
});

test("clarification quality: another question waits for the counterpart to answer the previous message", async t => {
  const { w, todo, host, sends } = await clarificationFixture(t);
  const { queueSourceClarification } = await import("../src/source-clarification.js");
  host.verifyReply = async () => ({ confidence: 1, supported: true, lowRisk: true, alreadyAnswered: false,
    waitRequested: false, recipientClear: true, clarificationOnly: true, clarificationAppropriate: true, reason: "当前必要问题" });
  await w.flushSourceClarifications();
  assert.equal(sends.length, 1);
  todo.questions = ["请问当前版本？"];
  todo.sourceQuestions = [...todo.questions];
  todo.questionItems = [{ id: "new-version", text: todo.questions[0]!, sourceText: "为定位设备重连失败，请问当前版本？" }];
  queueSourceClarification(w, todo, w.s.runs.find(r => r.id === todo.runId)!);
  await w.flushSourceClarifications();
  assert.equal(sends.length, 1, "对方未回复前不连续追加问题");
});

for (const state of ["sent", "sending", "unknown"] as const) test(`clarification quality: one contact is not questioned in both group and private chats: ${state}`, async t => {
  const { w, todo, sends } = await clarificationFixture(t);
  const { queueSourceClarification } = await import("../src/source-clarification.js");
  await w.flushSourceClarifications();
  assert.equal(sends.length,1);
  w.s.replies[0]!.state=state;
  const other={...message("private-source","private"),time:Date.now()+1};
  w.s.messages.push(other);w.s.chats.push({...w.s.chats[0]!,id:"private",name:"私聊",kind:"direct"});
  const second={...structuredClone(todo),id:"same-contact-other-topic",chatId:other.chatId,
    messageIds:[other.id],requestMessageIds:[other.id],questions:["能确认另一个版本吗？"],sourceQuestions:["能确认另一个版本吗？"]};
  w.s.todos.push(second);
  queueSourceClarification(w,second,w.s.runs.find(r=>r.id===todo.runId)!);
  assert.equal(w.s.replies.length,1,"同一联系人不在另一会话追加主动澄清");
  await w.flushSourceClarifications();assert.equal(sends.length,1);
});

test("clarification quality: a real answer permits the next necessary question in the same conversation",async t=>{
  const {w,todo,sends}=await clarificationFixture(t);
  const {queueSourceClarification}=await import("../src/source-clarification.js");
  await w.flushSourceClarifications();
  const answer={...message("model-answer"),seq:2,time:w.s.replies[0]!.sentAt!+1,text:"设备型号 A"};
  w.s.messages.push(answer);todo.messageIds.push(answer.id);
  todo.questions=["为核对设备 A 的版本兼容性，请问当前固件版本？"];
  todo.sourceQuestions=[...todo.questions];todo.questionItems=undefined;
  queueSourceClarification(w,todo,w.s.runs.find(r=>r.id===todo.runId)!);
  await w.flushSourceClarifications();
  assert.equal(sends.length,2);
  assert.match(w.s.replies.at(-1)!.text,/固件版本/);
});

for(const changes of ["question-count","review-reject","missing-review","cross-chat"] as const)
test(`clarification quality: the direct automatic path enforces the same policy: ${changes}`,async t=>{
  const {w,p,host}=await fixture(t);
  const source=message("direct-clarification");w.s.messages.push(source);
  host.verifyReply=async()=>({confidence:1,supported:true,lowRisk:true,alreadyAnswered:false,waitRequested:false,
    recipientClear:true,clarificationOnly:true,...(changes!=="missing-review"?{clarificationAppropriate:changes!=="review-reject"}:{}),reason:"澄清必要性复核"});
  if(changes==="cross-chat")w.s.replies.push({id:"prior-private",runId:"prior",chatId:"private",at:[source.senderId],
    text:"之前的必要问题",state:"sent",sentAt:Date.now()-1000,
    automatic:{purpose:"clarification",owner:"owner",controllerId:p.id,sourceIds:["prior-source"],snapshot:"prior",text:"之前的必要问题",confidence:1,verifiedAt:Date.now()-1000}});
  const {prepareAutomaticReply}=await import("../src/automatic-reply.js");
  const prepared=await prepareAutomaticReply(w,{purpose:"clarification",messageIds:[source.id],
    text:changes==="question-count"?"哪个产品？哪个版本？哪个环境？":"您反馈设备重连失败。为定位对应实现，请问当前型号？",confidence:1,
    claims:[{text:"原消息反馈设备重连失败",sourceIds:[source.id]}]},[source],[source],w.controllerSignal);
  assert.equal(prepared.reply,undefined);
});

test("clarification quality: source review is cached and stale or edited content cannot be sent",async t=>{
  const {w,host,todo,m,sends}=await clarificationFixture(t);
  const {reviewSourceClarification}=await import("../src/source-clarification.js");
  const r=w.s.replies[0]!;let calls=0;
  host.verifyReply=async()=>{calls++;return {confidence:1,supported:true,lowRisk:true,alreadyAnswered:false,waitRequested:false,
    recipientClear:true,clarificationOnly:true,clarificationAppropriate:true,reason:"核对通过"};};
  assert.equal(await reviewSourceClarification(w,r),true);
  assert.equal(await reviewSourceClarification(w,r),true);assert.equal(calls,1);
  await assert.rejects(w.send(r.id,r.text+"另外还有一个问题？"),/独立复核/);
  m.text="新补充已经回答了型号";
  await assert.rejects(w.send(r.id,r.text),/独立复核/);
  todo.autoAdvance=false;await w.flushSourceClarifications();assert.equal(sends.length,0);
});

test("clarification quality: slow review releases the monitor and shares one check per contact",async t=>{
  const {w,host,sends}=await clarificationFixture(t);
  const gate=deferred(),entered=deferred();let calls=0;
  host.verifyReply=async()=>{calls++;entered.resolve();await gate.promise;return {confidence:1,supported:true,lowRisk:true,
    alreadyAnswered:false,waitRequested:false,recipientClear:true,clarificationOnly:true,clarificationAppropriate:true,reason:"必要问题"};};
  const first=w.flushSourceClarifications();
  await entered.promise;
  const second=w.flushSourceClarifications();
  await Promise.all([first,second]);
  assert.equal(calls,1);assert.equal(sends.length,0);
  gate.resolve();await w.flushSourceClarifications();assert.equal(sends.length,1);
});

test("clarification quality: a rejected draft wakes one lifecycle correction without polling the same model input",async t=>{
  const {w,p,todo,host}=await clarificationFixture(t);
  const {finishLifecycle}=await import("../src/controller-lifecycle.js");
  const {reviewSourceClarification}=await import("../src/source-clarification.js");
  const finish=()=>{const event=nextLifecycleEvent(p)!;assert.ok(event);finishLifecycle(w.s,p,todo,event,Date.now()+86400000);};
  reconcileLifecycle(w.s,p,()=>false);finish();
  let calls=0;host.verifyReply=async()=>{calls++;return {confidence:1,supported:true,lowRisk:true,alreadyAnswered:false,
    waitRequested:false,recipientClear:true,clarificationOnly:true,clarificationAppropriate:false,reason:"环境信息不影响当前处理，收敛为已反馈的实际阻塞点"};};
  await reviewSourceClarification(w,w.s.replies[0]!);
  reconcileLifecycle(w.s,p,()=>false);finish();
  todo.review={summary:"复核输出",nextStep:"调整原问题",checkedAt:Date.now(),nextCheckAt:Date.now()+86400000,needsAttention:false,eventId:"review-output"};
  await reviewSourceClarification(w,w.s.replies[0]!);
  reconcileLifecycle(w.s,p,()=>false);
  assert.equal(calls,1);assert.equal(nextLifecycleEvent(p),undefined);
});

test("clarification quality: fact review loads its own protocol without recommendation-only output rules",async t=>{
  const {root,local}=await fixture(t);
  const host=new DshHost({on(){}},root,resolve('.'));
  const seen:string[]=[];
  (host as any).modelJson=async(_a:unknown,content:{text?:string}[])=>{
    seen.push(content.map(c=>c.text??"").join("\n"));
    return {confidence:1,supported:true,lowRisk:true,alreadyAnswered:false,waitRequested:false,recipientClear:true,
      clarificationOnly:true,clarificationAppropriate:true,reason:"合成核验"};
  };
  for(const purpose of ["source-clarification","latest-recommendation"])
    await host.verifyReply(local.assistant,JSON.stringify({purpose,proposal:{purpose:"clarification",text:"必要问题"}}),[],new AbortController().signal);
  assert.match(seen[0]!,/clarificationAppropriate|recipientId/);
  assert.doesNotMatch(seen[0]!,/近期建议使用以下覆盖规则|sourceClarifications 单独记录/);
  assert.match(seen[1]!,/近期建议使用以下覆盖规则/);
  host.dispose();
});

test("clarification quality: a stale draft cannot starve the corrected question for the same contact",async t=>{
  const {w,todo,sends}=await clarificationFixture(t);
  const {queueSourceClarification}=await import("../src/source-clarification.js");
  todo.questions=["您反馈设备升级后才无法重连。为比较升级差异，请问当前固件版本？"];
  todo.sourceQuestions=[...todo.questions];todo.questionItems=undefined;
  queueSourceClarification(w,todo,w.s.runs.find(r=>r.id===todo.runId)!);
  assert.equal(w.s.replies.length,2);
  await w.flushSourceClarifications();
  assert.equal(sends.length,1);
  assert.equal(w.s.replies.at(-1)!.state,"sent");
});

test("clarification quality: rejected drafts for one contact do not invalidate each other's review cache",async t=>{
  const {w,todo,host}=await clarificationFixture(t);
  const {queueSourceClarification}=await import("../src/source-clarification.js");
  const second={...structuredClone(todo),id:"other-open-work",questions:["截图属于哪个环境？"],sourceQuestions:["截图属于哪个环境？"],questionItems:undefined};
  w.s.todos.push(second);
  queueSourceClarification(w,second,w.s.runs.find(r=>r.id===todo.runId)!);
  let calls=0;host.verifyReply=async()=>{calls++;return {confidence:1,supported:true,lowRisk:true,alreadyAnswered:false,
    waitRequested:false,recipientClear:true,clarificationOnly:true,clarificationAppropriate:false,reason:"补充截图不需要确认环境"};};
  await w.flushSourceClarifications();await w.flushSourceClarifications();
  assert.equal(calls,2,"同一证据下每份草稿只复核一次");
});

test("lifecycle clarification retains already investigated source questions for delivery", async t => {
  const { w, todo, m, sends } = await clarificationFixture(t);
  const { applyFollowup } = await import("../src/controller-followup.js");
  applyFollowup(w, todo, { kind: "clarify", messageIds: [m.id], questions: [...todo.questions!] }, [m]);
  await w.flushSourceClarifications();
  assert.equal(sends.length, 1, "复核相同问题后，原发起人的事实澄清没有发送");
  assert.deepEqual(todo.sourceQuestions, ["请确认设备型号？"]);
  assert.doesNotMatch(w.s.replies[0]!.text, /测试范围/);
});

test("an accepted lifecycle review refreshes the unsent source clarification after fresh evidence", async t => {
  const { w, p, todo, host, sends } = await clarificationFixture(t);
  const fresh = { ...message("source-still-needs-model"), seq: 2, text: "这台设备仍然复现，具体型号需要再确认", time: Date.now() };
  w.s.messages.push(fresh);
  host.control = async () => ({ ...empty(), lifecycleReview: { todoId: todo.id, summary: "新反馈未回答设备型号", nextStep: "向来源确认设备型号", needsAttention: false,
    followup: { kind: "clarify", messageIds: [fresh.id], questions: [...todo.questions!] } } });
  reconcileLifecycle(w.s, p, () => false);
  const event = nextLifecycleEvent(p)!;
  await w.controller.run(undefined, undefined, undefined, event);
  await w.flushSourceClarifications();
  assert.equal(w.s.replies.length, 1);
  assert.equal(sends.length, 1);
});

for (const failure of ["provider", "oversized"] as const) test(`a memory query records a concrete gap without accepting provider diagnostics: ${failure}`, async t => {
  const { w, host } = await fixture(t);
  const source = message("knowledge-outage"); w.s.messages.push(source);
  w.memory.call = async () => { if (failure === "provider") throw Error("Bearer private-provider-secret"); return { content: "x".repeat(100000) }; };
  host.control = async (_assistant, json) => {
    const input = JSON.parse(json);
    const attempt = input.retrieval.responses.find((r: any) => r.request.kind === "memory");
    if (!attempt) return { ...empty(), contextRequests: [{ kind: "memory", service: "wiki", tool: "wiki_search", arguments: { query: "重连" } }] } as any;
    assert.equal(input.memoryEvidence.length, 0);
    assert.match(attempt.issue, /知识缺口|预算/); assert.doesNotMatch(JSON.stringify(input), /private-provider-secret/);
    return { ...empty(), items: [{ ...draft(source), needsClarification: true, questions: ["知识服务恢复后核对设备重连约定"] }] };
  };
  await w.controller.run();
  assert.equal(w.s.todos[0]?.needsClarification, true);
});

test("background controller reads memory MCP evidence before deciding a message", async t => {
  const { w, host } = await fixture(t);
  const source = { ...message("knowledge-question"), text: "绑定接口需要传哪些字段？" }; w.s.messages.push(source);
  let sends = 0;
  w.cli.call = async () => { sends++; return { errcode: 0 }; };
  host.verifyReply = async (_assistant, json) => {
    assert.match(JSON.stringify(JSON.parse(json).evidence), /只接收载具类型/);
    return { confidence: 1, supported: true, lowRisk: true, alreadyAnswered: false, waitRequested: false, recipientClear: true, reason: "已读知识说明支持字段口径，不声称现场状态" };
  };
  const calls: string[] = [];
  w.memory.call = async (path, tool) => {
    calls.push(path + ":" + tool);
    return tool === "wiki_search" ? { items: [{ path: "MCS/business/binding.md" }] } : { content: "绑定接口只接收载具类型，实例状态需读取现场。" };
  };
  host.control = async (_assistant, json) => {
    const input = JSON.parse(json);
    const rows = input.memoryEvidence ?? [];
    if (!rows.length) return { ...empty(), contextRequests: [{ kind: "memory", service: "wiki", tool: "wiki_search", arguments: { query: "绑定接口" } }] } as any;
    if (rows.length === 1) return { ...empty(), contextRequests: [{ kind: "memory", service: "wiki", tool: "wiki_read", arguments: { path: rows[0].result.items[0].path } }] } as any;
    assert.match(rows[1].result.content, /只接收载具类型/);
    assert.equal(rows[1].tool, "wiki_read");
    return { ...empty(), automaticReply: { messageIds: [source.id], text: "绑定接口只接收载具类型；现场状态需另行核对。", confidence: 1,
      claims: [{ text: "接口只接收载具类型", sourceIds: [rows[1].id] }] } };
  };
  await w.controller.run();
  assert.deepEqual(calls, ["/mcp:wiki_search", "/mcp:wiki_read"]);
  assert.ok(w.s.triaged.includes(source.id));
  assert.equal(sends, 1);
});

test("default investigation clarifies once and resumes implementation without per-item delegation", async t=>{
  const {w,todo,sends,starts,host}=await clarificationFixture(t);
  assert.equal(todo.autoAdvance,undefined);assert.equal(starts.length,1);assert.equal(sends.length,0);
  assert.equal(w.s.replies[0]!.state,"draft");
  assert.match(w.s.replies[0]!.text,/设备型号/);assert.doesNotMatch(w.s.replies[0]!.text,/测试范围|reconnect.ts/);
  await w.controller.advance();await w.monitor();assert.equal(sends.length,1);assert.equal(starts.length,1);
  await w.setTodoAutoProgress([todo.id],true);await w.monitor();
  assert.equal(sends.length,1);assert.equal(w.s.replies[0]!.state,"sent");
  const args=sends[0]!;assert.equal(args[args.indexOf("--chat-no")+1],"group");assert.equal(args[args.indexOf("--at")+1],"alice");
  await w.monitor();await w.monitor();assert.equal(sends.length,1);
  host.control=async(_a,prompt)=>{const reply=JSON.parse(prompt).newMessages[0];return {...empty(),items:[{...draft(reply),todoId:todo.id,detail:"设备 A，按原范围测试",acceptance:["重连测试通过"],questions:[],projectMatches:[{projectId:todo.projectId!,score:.97,reason:"原项目",messageIds:[reply.id]}]}]};};
  w.s.messages.push({...message("answer-from-source"),text:"设备 A，按原范围",mentions:[],time:Date.now()+10});
  askFor(host, () => [{kind:"todo",id:todo.id},{kind:"project",id:todo.projectId!}]);
  w.controller.project!.controller!.lastFinishedAt=0;await w.controller.run();
  assert.equal(starts.length,2);assert.equal(w.s.todos.length,1);
  host.observe=async()=>({state:"done",result:"AMR_RESULT\n"+JSON.stringify({status:"ready",summary:"已澄清",questions:[],sourceQuestions:[],nextStep:"测试重连",evidence:["来源回复与代码"],checks:[]})});
  await w.monitor();await w.controller.advance();assert.equal(starts.length,3);assert.equal(todo.progression?.phase,"executing");
});

for(const failure of ["timeout","bad-receipt"]){
  test(`source clarification ${failure} stays unknown across reload and never resends`,async t=>{
    const {w,todo,cli,root}=await clarificationFixture(t);
    let calls=0;cli.call=async()=>{calls++;if(failure==="timeout")throw Error("timeout");return {errcode:5};};
    await w.setTodoAutoProgress([todo.id],true);await w.monitor();assert.equal(calls,1);assert.equal(w.s.replies[0]!.state,"unknown");
    const reloaded=new Store(root);await reloaded.load();w.store.state=reloaded.state;
    await w.monitor();await w.monitor();assert.equal(calls,1);
  });
}

test("pause, blocked source, identity changes and invalidated questions prevent queued clarification sends",async t=>{
  const {w,todo,sends,host}=await clarificationFixture(t);
  await w.setTodoAutoProgress([todo.id],true);await w.setTodoAutoProgress([todo.id],false);await w.monitor();assert.equal(sends.length,0);
  await w.setTodoAutoProgress([todo.id],true);
  w.s.paused=true;await w.monitor();assert.equal(sends.length,0);w.s.paused=false;
  w.s.blockedChatIds=["group"];await w.monitor();assert.equal(sends.length,0);w.s.blockedChatIds=[];
  w.s.account!.username="changed";await w.monitor();assert.equal(sends.length,0);w.s.account!.username="owner";
  const projects=host.projects;host.projects=async()=>[];await w.monitor();assert.equal(sends.length,0);host.projects=projects;
  todo.detail="事项已更新";await w.monitor();assert.equal(sends.length,0);
});

test("new investigation refreshes unattempted clarification without duplicating attempted questions",async t=>{
  const {w,todo,sends}=await clarificationFixture(t);
  const draft=w.s.replies[0]!, firstRun=draft.runId;
  todo.detail="补充了环境信息，仍缺设备型号";
  await w.controller.advance();await w.monitor();
  assert.equal(w.s.replies.length,1);assert.notEqual(draft.runId,firstRun);
  await w.setTodoAutoProgress([todo.id],true);await w.monitor();assert.equal(sends.length,1);
  todo.detail="再次补充环境信息，调查仍返回相同问题";
  await w.controller.advance();await w.monitor();
  assert.equal(w.s.replies.length,1);assert.equal(sends.length,1);assert.equal(draft.state,"sent");
});

test("batch delegation is atomic, respects capacity, and pausing running work blocks the next step",async t=>{
  const {w,host,p,local,starts}=await fixture(t);p.controller!.historyImportedAt=0;p.controller!.maxWorkers=1;
  host.control=async(_a,prompt)=>{const m=JSON.parse(prompt).newMessages[0];return {...empty(),items:[{...draft(m,"one"),recommendedProjectId:local.id},{...draft(m,"two"),recommendedProjectId:local.id}]};};
  await w.controller.run("请处理两项工作");
  const [one,two]=w.s.todos;
  await assert.rejects(w.setTodoAutoProgress([one!.id,"missing"],true));assert.equal(one!.autoAdvance,undefined);
  await w.setTodoAutoProgress([one!.id,two!.id],true);assert.equal(starts.length,0,"low-confidence recommendation is not a target authorization");
  await w.associateControllerTodo(one!.id,local.id);assert.equal(starts.length,1);
  await w.associateControllerTodo(two!.id,local.id);assert.equal(starts.length,1);assert.equal(two!.state,"pending");
  await w.setTodoAutoProgress([one!.id,two!.id],false);
  host.observe=async()=>({state:"done",result:'AMR_RESULT\n'+JSON.stringify({status:"ready",summary:"完成调查",questions:[],nextStep:"执行测试",evidence:["README.md"],checks:[]})});
  await w.monitor();await w.controller.advance();assert.equal(starts.length,1);
});

test("handoff and pause remain responsive while unrelated extraction is awaiting the model", async t => {
  const {w,host,p,local,starts}=await fixture(t);p.controller!.historyImportedAt=0;
  host.control=async(_a,prompt)=>{const m=JSON.parse(prompt).newMessages[0];return {...empty(),items:[draft(m,"one"),draft(m,"two")]};};
  await w.controller.run("创建两项待办");
  const ids=w.s.todos.map(todo=>todo.id), entered=deferred(), release=deferred();
  host.control=async()=>{entered.resolve();await release.promise;return empty();};
  const extraction=w.controller.run("另一个尚未完成的整理请求");await entered.promise;
  const handoff=w.setTodoAutoProgress(ids,true);
  let timer:ReturnType<typeof setTimeout> | undefined;
  try {
    const acknowledged=await Promise.race([handoff.then(()=>true),new Promise<boolean>(resolve=>{timer=setTimeout(()=>resolve(false),1000);})]);
    assert.equal(acknowledged,true,"交办保存后不得占住界面等待无关模型请求");
    await w.associateControllerTodo(ids[0]!,local.id);
    assert.equal(starts.length,1,"手动关联也不等待后台提取");
    await w.setTodoAutoProgress(ids,false);
    assert.ok(w.s.todos.every(todo=>todo.autoAdvance===false));
    const saved=JSON.parse(await readFile(join(w.store.root,"state.json"),"utf8"));
    assert.ok(saved.todos.every((todo:any)=>todo.autoAdvance===false));
  } finally {
    if(timer) clearTimeout(timer);
    release.resolve();await Promise.allSettled([extraction,handoff]);
  }
  await w.controller.advance();assert.equal(starts.length,1,"先前排队或后续扫描不能撤销暂停");
});

test("a newly changed action requires renewed delegation instead of inheriting old permission",async t=>{
  const {w,todo,starts}=await clarificationFixture(t);
  await w.setTodoAutoProgress([todo.id],true);
  todo.action="change";
  todo.progression!.phase="ready";
  // Re-investigation is allowed, but the old test grant cannot authorize modification.
  await w.controller.advance();
  const run=w.s.runs[0]!;
  w.host.observe=async()=>({state:"done",result:'AMR_RESULT\n'+JSON.stringify({status:"ready",summary:"需要修改",questions:[],nextStep:"修改代码",evidence:["代码定位"],checks:[]})});
  await w.monitor();const count=starts.length;await w.controller.advance();assert.equal(starts.length,count);
  assert.equal(todo.followupAction,"test");assert.equal(run.progression?.phase,"investigate");
});

test("historical style learning runs without inbox work and survives restart without replaying old requests", async t => {
  const { w, p, host, root, starts } = await fixture(t);
  contextState(p).sessions = [{ id: "old-session", startedAt: 1 }];
  host.controllerHistory = async () => [
    { id: "old:a", role: "user", input: true, text: "帮忙看下这个问题", time: 1 },
    { id: "old:b", role: "user", input: true, text: "先确认一下型号", time: 2 },
    { id: "old:c", role: "user", input: true, text: "麻烦补充复现步骤", time: 3 },
    { id: "auto", role: "assistant", text: "已替你处理", time: 4 },
  ];
  let calls = 0;
  host.control = async (_a, prompt) => {
    calls++;
    const input = JSON.parse(prompt);
    assert.deepEqual(input.newMessages, []);
    assert.equal(input.styleSamples.length, 3);
    return { ...empty(), communicationStyles: [{ dimension: "tone", basis: "observed", fact: "简洁、平和地请对方补充信息", messageIds: input.styleSamples.map((m: Message) => m.id) }] };
  };
  await w.controller.run();
  assert.equal(w.s.todos.length, 0); assert.equal(starts.length, 0);
  assert.deepEqual(w.s.messages, []); assert.deepEqual(w.s.triaged, []);
  assert.equal(communicationStyle(p.controller!.memories).length, 1);
  const reloaded = new Store(root); await reloaded.load();
  const saved = reloaded.state.projects.find(x => x.id === p.id)!;
  assert.equal(communicationStyle(saved.controller!.memories).length, 1);
  assert.equal(contextState(saved).styleProcessed!.length, 3);
  p.controller!.lastFinishedAt = 0; await w.controller.run();
  assert.equal(calls, 1);
});

test("style evidence cannot authorize a todo and invalid output commits no memory or sample cursor", async t => {
  const { w, p, host } = await fixture(t);
  const m = { ...message("own-history"), own: true, senderId: "owner", text: "直接说重点", mentions: [] };
  w.s.messages.push(m); w.s.triaged.push(m.id);
  host.control = async () => ({ ...empty(), items: [draft(m)], communicationStyles: [{ dimension: "brevity", basis: "explicit", fact: "简短", messageIds: [m.id] }] });
  await assert.rejects(w.controller.run(), /来源|引用|消息/);
  assert.equal(w.s.todos.length, 0); assert.equal(p.controller!.memories.length, 0);
  assert.equal(contextState(p).styleProcessed, undefined);
});

test("style extraction rechecks blocking and only marks samples actually fitted in the budget", async t => {
  const { w, p, host } = await fixture(t);
  const m = { ...message("style-visible"), own: true, senderId: "owner", text: "请简短回复", mentions: [] };
  const huge = { ...m, id: "style-oversize", text: "无关长文".repeat(100000) };
  w.s.messages.push(m, huge); w.s.triaged.push(m.id, huge.id);
  host.control = async (_a, prompt) => {
    const input = JSON.parse(prompt);
    assert.deepEqual(input.styleSamples.map((m: Message) => m.id), ["style-visible"]);
    assert.equal(input.omitted.styleSamples, 1);
    w.s.blockedChatIds = ["group"];
    return { ...empty(), communicationStyles: [] };
  };
  await assert.rejects(w.controller.run(), /屏蔽/);
  assert.equal(contextState(p).styleProcessed, undefined);
  w.s.blockedChatIds = []; p.controller!.lastFinishedAt = 0;
  host.control = async () => ({ ...empty(), communicationStyles: [] });
  await w.controller.run();
  assert.equal(contextState(p).styleProcessed!.length, 1);
});

test("learned style reaches worker questions, preserving source recipient and delegation gates", async t => {
  const { w, p, host, local, starts, cli } = await fixture(t);
  host.verifyReply=async()=>({confidence:1,supported:true,lowRisk:true,alreadyAnswered:false,waitRequested:false,
    recipientClear:true,clarificationOnly:true,clarificationAppropriate:true,reason:"合成场景中的必要问题"});
  const own = { ...message("style-preference"), senderId: "owner", own: true };
  p.controller!.memories = updateCommunicationStyle([], [{ dimension: "tone", basis: "explicit", fact: "直接、平和，少用客套开场", messageIds: [own.id] }], [own], []);
  p.controller!.preferences = "每次集中问清楚";
  const m = message("styled-clarification"); w.s.messages.push(m);
  host.control = async () => ({ ...empty(), items: [{ ...draft(m), acceptance: ["重连测试通过"], projectMatches: [{ projectId: local.id, score: .97, reason: "重连职责", messageIds: [m.id] }] }] });
  const sends: string[][] = [];
  cli.call = async args => { if (args[1] === "send") sends.push(args); return { errcode: 0 }; };
  askFor(host, () => [{kind:"project",id:local.id}]);
  await w.controller.run();
  assert.match(starts[0]!.prompt, /直接、平和，少用客套开场/);
  assert.match(starts[0]!.prompt, /每次集中问清楚/);
  const question = "重连这个问题，麻烦确认下设备型号和复现步骤？";
  host.observe = async () => ({ state: "done", result: "AMR_RESULT\n" + JSON.stringify({ status: "needs_info", summary: "缺少设备信息", sourceClarification:{context:"您反馈："+m.text,purpose:"为定位对应的重连实现，需要确认当前设备信息。"}, questions: [question], sourceQuestions: [question], nextStep: "等待回复", evidence: ["src/test.ts:1"], checks: [] }) });
  await w.monitor();
  assert.equal(sends.length, 1);
  assert.ok(w.s.replies[0]!.text.endsWith(question));
  assert.doesNotMatch(w.s.replies[0]!.text,/【工作台助理】|关于您反馈/);
  assert.ok(w.s.replies[0]!.text.includes(m.text));
  assert.doesNotMatch(w.s.replies[0]!.text, /已完成初步调查|直接回复本会话/);
  await w.setTodoAutoProgress([w.s.todos[0]!.id], true); await w.monitor();
  assert.equal(sends.length, 1);
  const args = sends[0]!;
  assert.equal(args[args.indexOf("--at") + 1], "alice");
  assert.equal(args[args.indexOf("--chat-no") + 1], "group");
  await w.monitor(); assert.equal(sends.length, 1);
});

test('each queued message has an independent archived round and never replays the global checkpoint', async t => {
  const { w, p, host } = await fixture(t);
  p.chatSessionId = 'previous'; w.controller.sessions.bind('previous');
  host.controllerBudget = async () => inputBudget(500000);
  const rows = new Map<string, any[]>([['previous', [{ id: 'previous:1', role: 'assistant', text: '上轮目标', time: 1 }]]]);
  const processed:string[] = [], created:string[]=[];
  let summaries=0;
  host.controllerHistory = async id => rows.get(id) ?? [];
  host.summarizeController = async () => { summaries++;return '原对话已归档'; };
  host.createControllerSession = async (_a,id) => {created.push(id);rows.set(id,[]);return id;};
  host.controllerRecord = async (id,text,key) => {const entries=rows.get(id)!;if(!entries.some(e=>e.key===key))entries.push({id:id+':'+entries.length,key,text,role:'user',time:Date.now()});};
  host.controllerNotice = async () => {assert.fail('background results need no second model response');};
  host.control = async (_a,json) => {
    const input=JSON.parse(json);assert.equal(input.newMessages.length,1);assert.equal(input.checkpoint,undefined);
    assert.ok(input.history.every((m: Message) => m.seq > input.newMessages[0].seq));assert.deepEqual(input.conversation,[]);
    processed.push(input.newMessages[0].id);return {...empty(),handoff:'本条无待办变更'};
  };
  w.s.messages=Array.from({length:3},(_,i)=>({...message('single-'+i),seq:i+1}));
  await w.controller.drain();await (w.controller as any).maintenance;
  assert.equal(new Set(processed).size,3);assert.equal(summaries,1,'completed rounds reuse the model handoff');
  assert.equal(created.length,4);assert.equal(contextState(p).completedRound,undefined);
  assert.equal(contextState(p).sessions.filter(s=>s.archivedAt).length,4);
  for(const id of processed) assert.equal((await w.controller.sessions.archive.get<any>('rounds',id))!.sourceId,id);
});

test('failed batch handoff leaves messages pending and resumes its target after restart', async t => {
  const { w, p, host } = await fixture(t);
  p.chatSessionId = 'previous'; w.controller.sessions.bind('previous');
  host.controllerHistory = async id => id === 'previous' ? [{ id: 'previous:1', role: 'user', text: '原始目标', time: 1 }] : [];
  let failSummary = true, failCreate = true, controls = 0;
  const targets = new Set<string>();
  host.summarizeController = async () => { if (failSummary) throw Error('summary unavailable'); return '目标未完成'; };
  host.createControllerSession = async (_a, id) => { targets.add(id); if (failCreate) throw Error('create unavailable'); return id; };
  host.control = async () => { controls++; return empty(); };
  w.s.messages = Array.from({ length: 40 }, (_, i) => message('retry-batch-' + i));
  await assert.rejects(w.controller.run(), /summary unavailable/);
  assert.equal(controls, 1); assert.equal(w.s.triaged.length, 0); assert.equal(p.chatSessionId, 'previous');
  assert.match(contextState(p).maintenanceError!, /summary unavailable/);
  await w.controller.run(); // Failure must observe the normal scan interval.
  assert.equal(controls, 1); assert.equal(w.s.triaged.length, 0);
  failSummary = false; p.controller!.lastFinishedAt = 0; contextState(p).messageRetries = {}; contextState(p).maintenanceRetryAt=0;
  await assert.rejects(w.controller.run(), /create unavailable/);
  assert.equal(controls, 2); assert.equal(w.s.triaged.length, 0);
  await w.store.load(); failCreate = false;
  w.controller.project!.controller!.lastFinishedAt = 0; contextState(w.controller.project!).messageRetries = {}; contextState(w.controller.project!).maintenanceRetryAt=0;
  await w.controller.run();
  assert.equal(controls, 3); assert.equal(w.s.triaged.length, 1); assert.equal(targets.size, 1);
  await (w.controller as any).maintenance;
});

test('batch handoff waits outside the input queue and coalesces timer ticks', async t => {
  const { w, p, host } = await fixture(t);
  p.chatSessionId = 'previous'; w.controller.sessions.bind('previous');
  const started = deferred(), release = deferred();
  host.controllerHistory = async id => id === 'previous' ? [{ id: 'previous:1', role: 'assistant', text: '旧进展', time: 1 }] : [];
  let creates = 0;
  host.summarizeController = async () => { started.resolve(); await release.promise; return '旧进展交接'; };
  host.createControllerSession = async (_a, id) => { creates++; return id; };
  w.s.messages = Array.from({ length: 40 }, (_, i) => message('waiting-batch-' + i));
  const pending = w.controller.run();
  try {
    await started.promise;
    await w.controller.run();
    assert.equal(w.s.triaged.length, 0);
    await Promise.race([w.controller.run('补充用户说明'), new Promise((_, reject) => setTimeout(() => reject(Error('input blocked behind batch summary')), 1000))]);
    assert.ok(w.s.messages.some(m => m.text === '补充用户说明' && w.s.triaged.includes(m.id)));
    assert.equal(w.s.triaged.length, 1);
  } finally { release.resolve(); await pending; await (w.controller as any).maintenance; }
  assert.equal(creates, 1);
});

test('a fresh empty session admits a partial batch without another handoff', async t => {
  const { w, p, host } = await fixture(t);
  p.chatSessionId = 'empty'; w.controller.sessions.bind('empty');
  host.controllerHistory = async () => [];
  host.summarizeController = async () => { assert.fail('empty session has no summary'); };
  host.createControllerSession = async () => { assert.fail('empty session must be reused'); };
  w.s.messages = [message('single-new-message')];
  await w.controller.run(); await (w.controller as any).maintenance;
  assert.deepEqual(w.s.triaged, ['single-new-message']);
  assert.equal(p.chatSessionId, 'empty');
});

test('batch handoff refuses unsupported hosts and cancellation without consuming messages', async t => {
  const { w, p, host } = await fixture(t);
  p.chatSessionId = 'previous'; w.controller.sessions.bind('previous');
  w.s.messages = [message('unconsumed')];
  host.control = async () => empty();
  await assert.rejects(w.controller.run(), /不支持主控批次交接/);
  p.controller!.lastFinishedAt = 0; contextState(p).messageRetries = {}; contextState(p).maintenanceRetryAt=0;
  host.controllerHistory = async id => id === 'previous' ? [{ id: 'previous:1', role: 'user', text: '旧对话', time: 1 }] : [];
  host.createControllerSession = async () => { assert.fail('cancelled handoff must not create'); };
  host.summarizeController = async () => { w.stop(); return '已归档'; };
  await assert.rejects(w.controller.run(), /abort/i);
  assert.equal(p.chatSessionId, 'previous'); assert.deepEqual(w.s.triaged, []);
});

test('single-message evidence is requested explicitly and only its anchor is acknowledged', async t => {
  const {w,p,host,local}=await fixture(t);
  host.control=async(_a,json)=>({...empty(),items:[draft(JSON.parse(json).newMessages[0])]});
  await w.controller.run('重连测试事项');
  const todo=w.s.todos[0]!;
  const now=Date.now();
  const anchor={...message('focus'),seq:100,time:now+2,text:'设备 D42 仍有问题，参照前面的回复'};
  const nearby={...message('nearby'),seq:99,mentions:[],text:'D42 固件 2.0，重连超时'};
  const noise={...message('unrelated'),seq:900,time:now+1,text:'完全无关的采购计划'};
  w.s.messages.push(anchor,noise);
  w.history=async(id,seq,window)=>{assert.equal(id,'group');assert.equal(seq,100);assert.deepEqual(window,{before:3,after:2});return [nearby,noise];};
  const shapes:number[]=[];
  host.control=async(_a,json)=>{
    const input=JSON.parse(json);shapes.push(input.retrieval.responses.length);
    assert.equal(input.newMessages.length,1);assert.ok(!json.includes('完全无关的采购计划'));
    if(!input.retrieval.responses.length){
      assert.deepEqual(input.history,[]);assert.deepEqual(input.existingTodos,[]);assert.deepEqual(input.projects.map((row:any)=>row.id),[local.id]);assert.equal(input.projects[0].description,undefined);assert.equal(input.checkpoint,undefined);
      return {...empty(),contextRequests:[{kind:'around',messageId:anchor.id,before:3,after:2},{kind:'search',scope:'todos',query:'reconnect'},{kind:'search',scope:'projects',query:'本地测试'}]};
    }
    if(!input.existingTodos.length) return {...empty(),contextRequests:[{kind:'todo',id:todo.id},{kind:'project',id:local.id}]};
    assert.deepEqual(input.retrieval.responses[2].projectIds, [local.id]);
    assert.equal(input.history[0].id,nearby.id);assert.ok(input.projects[0].description);assert.equal(input.existingTodos[0].id,todo.id);
    return {...empty(),handoff:'D42 固件 2.0，重连问题未解决，待测试',items:[{...draft(anchor),todoId:todo.id,messageIds:[anchor.id,nearby.id],detail:'D42 固件 2.0 重连待测试'}]};
  };
  await w.controller.run();
  assert.deepEqual(shapes,[0,3,5]);assert.equal(w.s.todos.length,1);assert.match(todo.detail,/D42/);
  assert.ok(w.s.triaged.includes(anchor.id));assert.ok(!w.s.triaged.includes(noise.id));assert.ok(!w.s.triaged.includes(nearby.id));
  const round=await w.controller.sessions.archive.get<any>('rounds',anchor.id);
  assert.equal(Object.keys(round.result.coverage).length,8);assert.equal(round.input.newMessages.length,1);
  assert.ok(!JSON.stringify(round).includes(noise.text));
});

test('coverage must account for all eight aspects with genuine evidence before commit', async t => {
  const {w,p,host}=await fixture(t);w.s.messages=[message('coverage-anchor')];
  const bad=[
    {...empty(),coverage:undefined},
    {...empty(),coverage:{...empty().coverage!,history:{status:'checked' as const,reason:'已查历史',sourceIds:['invented-source']}}},
    {...empty(),coverage:{...empty().coverage!,conflicts:{status:'needs_clarification' as const,reason:'两个版本矛盾',sourceIds:[]}}},
  ];
  for(const result of bad){host.control=async()=>result;contextState(p).messageRetries={};await assert.rejects(w.controller.run());assert.deepEqual(w.s.triaged,[]);}
  host.control=async()=>({...empty(),coverage:{...empty().coverage!,preferences:{status:'checked',reason:'已核对本轮明确偏好',sourceIds:['preferences']}}});
  contextState(p).messageRetries={};await w.controller.run();assert.deepEqual(w.s.triaged,['coverage-anchor']);
});

test('invalid evidence citations get one bounded correction without committing rejected output', async t => {
  const {w,host}=await fixture(t);const anchor=message('correct-coverage');w.s.messages=[anchor];let calls=0;
  host.control=async(_a,json)=>{
    calls++;const input=JSON.parse(json);
    assert.ok(Array.isArray(input.messagePolicies[0].updateTodoIds));
    if(calls===1)return {...empty(),items:[draft(anchor,'rejected')],coverage:{...empty().coverage!,history:{status:'checked',reason:'错误引用',sourceIds:['invented']}}};
    assert.match(input.validationFeedback[0],/history.*invented/);
    assert.equal(w.s.todos.length,0);assert.deepEqual(w.s.triaged,[]);
    return {...empty(),coverage:{...empty().coverage!,conversation:{status:'checked',reason:'已核对入口',sourceIds:[anchor.id]}}};
  };
  await w.controller.run();assert.equal(calls,2);assert.equal(w.s.todos.length,0);assert.deepEqual(w.s.triaged,[anchor.id]);
});

test('bounded retrieval cannot mutate state, repeat queries or read unknown message anchors', async t => {
  const {w,p,host}=await fixture(t);w.s.messages=[message('bounded')];let reads=0,calls=0;
  w.history=async()=>{reads++;return [];};
  host.control=async()=>({...empty(),contextRequests:[{kind:'around',messageId:'forged',before:1,after:0}]});
  await assert.rejects(w.controller.run(),/已读取/);assert.equal(reads,0);
  contextState(p).messageRetries={};
  host.control=async()=>({...empty(),contextRequests:[{kind:'search',scope:'messages',query:'无结果'}]});
  await assert.rejects(w.controller.run(),/重复取证/);
  contextState(p).messageRetries={};
  host.control=async()=>{calls++;return {...empty(),contextRequests:[{kind:'search',scope:'todos',query:'第'+calls+'项'}]};};
  await assert.rejects(w.controller.run(),/次数已达上限/);assert.equal(calls,5);assert.deepEqual(w.s.triaged,[]);assert.equal(w.s.todos.length,0);
});

test('draining yields single messages, skips a failed source and gives old backlog a turn', async t => {
  const {w,p,host}=await fixture(t);const now=Date.now();
  w.s.messages=Array.from({length:6},(_,i)=>({...message('fair-'+i),time:now+i,seq:i+1}));
  const seen:string[]=[];
  host.control=async(_a,json)=>{const input=JSON.parse(json);assert.equal(input.newMessages.length,1);const id=input.newMessages[0].id;seen.push(id);if(id==='fair-5')throw Error('isolated failure');return empty();};
  await w.controller.drain();
  assert.deepEqual(seen.slice(0,4),['fair-5','fair-4','fair-3','fair-0']);assert.equal(seen.length,6);
  assert.equal(w.s.triaged.length,5);assert.ok(contextState(p).messageRetries!['fair-5']!.nextAttemptAt>Date.now());
  await w.controller.drain();assert.equal(seen.length,6);
});

test('a todo changed after evidence retrieval is not overwritten by a stale result', async t => {
  const {w,p,host}=await fixture(t);
  host.control=async(_a,json)=>({...empty(),items:[draft(JSON.parse(json).newMessages[0])]});await w.controller.run('建立待办');
  const todo=w.s.todos[0]!,anchor=message('stale-anchor');w.s.messages.push(anchor);
  host.control=async(_a,json)=>{
    const input=JSON.parse(json);
    if(!input.existingTodos.length)return {...empty(),contextRequests:[{kind:'todo',id:todo.id}]};
    todo.detail='用户刚刚更新的结论';
    return {...empty(),items:[{...draft(anchor),todoId:todo.id,detail:'旧结论'}]};
  };
  await assert.rejects(w.controller.run(),/状态已变化/);assert.equal(todo.detail,'用户刚刚更新的结论');assert.ok(!w.s.triaged.includes(anchor.id));
});

test('consecutive private speech is one input with an explicit disposition for every message', async t => {
  const {w,host}=await fixture(t);w.s.chats[0]!.kind='direct';const now=Date.now();
  w.s.messages=[{...message('speech-1'),time:now-8000,seq:1,text:'设备 D42 有故障'}, {...message('speech-2'),time:now-4000,seq:2,text:'请测试重连；另外请整理版本说明'}];
  host.control=async(_a,json)=>{const input=JSON.parse(json);assert.deepEqual(input.newMessages.map((m:Message)=>m.id),['speech-1','speech-2']);
    return {...empty(),items:[{...draft(input.newMessages[0]),messageIds:['speech-1','speech-2']},draft(input.newMessages[1],'release-notes')],messageDecisions:input.newMessages.map((m:Message)=>({messageId:m.id,status:'handled',reason:'已归入本轮待办'}))};};
  await w.controller.run();assert.equal(w.s.todos.length,2);assert.deepEqual(w.s.triaged,['speech-1','speech-2']);
});

test('private speech boundaries honor quiet time, owner replies, sender changes, pause and size', async t => {
  const {messageTurn}=await import('../src/message-context.js');const {w}=await fixture(t);w.s.chats[0]!.kind='direct';const now=Date.now();
  const row=(id:string,seq:number,time:number,own=false,senderId='alice')=>({...message(id),seq,time,own,senderId});
  w.s.messages=[row('a',1,now-8000),row('b',2,now-1000)];
  let eligible=new Set(w.s.messages.map(m=>m.id));
  assert.deepEqual(messageTurn(w.s,w.s.messages[0]!,eligible,countTokens,now),[]);
  assert.equal(messageTurn(w.s,w.s.messages[1]!,eligible,countTokens,now+3000).length,2);
  w.s.messages.push(row('owner',3,now,true,'owner'),row('c',4,now+1),row('other',5,now+2,false,'bob'));
  eligible=new Set(w.s.messages.map(m=>m.id));
  assert.deepEqual(messageTurn(w.s,w.s.messages[0]!,eligible,countTokens,now).map(m=>m.id),['a','b']);
  assert.deepEqual(messageTurn(w.s,w.s.messages[3]!,eligible,countTokens,now+4000).map(m=>m.id),['c']);
  w.s.messages=[row('early',1,now-60000),row('late',2,now-4000)];eligible=new Set(w.s.messages.map(m=>m.id));
  assert.deepEqual(messageTurn(w.s,w.s.messages[1]!,eligible,countTokens,now).map(m=>m.id),['late']);
  w.s.messages=Array.from({length:10},(_,i)=>row('long-'+i,i+1,now-5000+i));eligible=new Set(w.s.messages.map(m=>m.id));
  assert.equal(messageTurn(w.s,w.s.messages[9]!,eligible,countTokens,now).length,8);
});

test('plain direct exchanges cross speakers with a three-minute bound and keep rich and ineligible boundaries', async t => {
  const { messageTurn } = await import('../src/message-context.js');
  const {w} = await fixture(t);
  w.s.chats[0]!.kind = 'direct';
  const start = Date.now() - 500000;
  const rows = ['alice','owner','alice','owner','alice','bob','owner','bob','bob'].map((senderId,i) => ({
    ...message('row-'+i), seq:i+1, senderId, own:senderId==='owner', imType:'text', time:start+60000*i,
  }));
  w.s.messages = rows;
  const ids = new Set(rows.map(m => m.id));
  const turn = (i:number) => messageTurn(w.s,rows[i]!,ids,countTokens,start+600000).map(m=>m.id);
  assert.deepEqual(turn(0), ['row-0','row-1','row-2','row-3']);
  ids.delete('row-1');
  assert.deepEqual(turn(0), ['row-0']);
  assert.deepEqual(turn(2), ['row-2','row-3','row-4']);
  rows[3]!.imType='quote_message';
  assert.deepEqual(turn(2), ['row-2']);
  rows[3]!.imType='image';
  assert.deepEqual(turn(2), ['row-2']);
  rows[3]!.imType='text';rows[2]!.time-=31000;
  assert.deepEqual(turn(2), ['row-2']);
});

test('first private text decision sees the preceding exchange and local todo preview and commits once', async t => {
  const {w,host,p}=await fixture(t);
  w.s.chats[0]!.kind='direct';
  const before={...message('earlier'),imType:'text',seq:1,time:Date.now()-50000,text:'文件已收到，谢谢'};
  const ack={...message('ack'),imType:'text',seq:2,time:Date.now()-12000,own:true,senderId:'owner',text:'不客气'};
  const smile={...message('smile'),imType:'text',seq:3,time:Date.now()-5000,text:'哈哈'};
  w.s.messages=[before,ack,smile];w.s.triaged=[before.id];
  w.s.todos.push({...draft(before),title:'另一个待办',id:'nearby-todo',controllerId:p.id,projectId:p.id,chatId:before.chatId,senderId:'alice',senderName:'Alice',createdAt:before.time,target:p.target,state:'pending'});
  let calls=0;
  host.control=async(_a,json)=>{
    calls++;
    const input=JSON.parse(json);
    assert.deepEqual(input.history.map((m:Message)=>m.id),['earlier']);
    assert.ok(input.todoCandidates.some((t:Todo)=>t.id==='nearby-todo'));
    assert.equal(input.existingTodos.length,0);
    return {...empty(),messageDecisions:[ack,smile].map(m=>({messageId:m.id,status:'no_action',noAction:{kind:'informational' as const},reason:'前文已确认收悉，没有新诉求'}))};
  };
  await w.controller.run();
  assert.equal(calls,1);
  assert.deepEqual(w.s.triaged,['earlier','ack','smile']);
  assert.equal(w.s.todos.length,1);
});

test('a changed pending question prevents a stale first-round acknowledgement', async t => {
  const {w,p,host} = await fixture(t);
  w.s.chats[0]!.kind = 'direct';
  const row = {...message('ack'), imType:'text', text:'可以', time:Date.now()-12000};
  const todo:Todo = {...draft(row),id:'preview',controllerId:p.id,projectId:p.id,chatId:row.chatId,senderId:'alice',senderName:'Alice',
    createdAt:row.time-1000,target:p.target,state:'pending',questions:['文件已收到吗？']};
  w.s.todos.push(todo);
  w.s.messages = [row];
  host.control = async (_a,json) => {
    assert.deepEqual(JSON.parse(json).todoCandidates.find((c:Todo)=>c.id===todo.id).questions,['文件已收到吗？']);
    todo.questions = ['是否批准重启？'];
    return {...empty(),messageDecisions:[{messageId:row.id,status:'no_action',noAction:{kind:'informational'},reason:'已确认收悉'}]};
  };
  await assert.rejects(w.controller.run(),/待办摘要已变化/);
  assert.deepEqual(w.s.triaged,[]);
});

test('a private approval request cannot use an unobserved completion or unread card to disappear', async t => {
  for (const kind of ['missing', 'resolved', 'tracked', 'complete'] as const) {
    const {w,host} = await fixture(t);
    w.s.chats[0]!.kind = 'direct';
    const request = {...message('request'),imType:'text',seq:1,time:Date.now()-12000,text:'请开通接口权限'};
    const response = {...message('response'),imType:'text',seq:2,time:Date.now()-9000,senderId:'owner',own:true,
      text:kind==='complete'?'权限已开通':'已经转给审批人'};
    w.s.messages = [request,response];
    host.control = async () => ({...empty(),messageDecisions:[request,response].map(m=>({
      messageId:m.id,status:'no_action',reason:'已核对交付情况',
      noAction:kind==='missing'?undefined:kind==='tracked'?{kind:'tracked',todoId:'unread'}:
        {kind:'resolved',messageId:response.id,quote:'权限已开通'},
    }))});
    if (kind==='complete') {
      await w.controller.run();
      assert.deepEqual(w.s.triaged,[request.id,response.id]);
    } else {
      await assert.rejects(w.controller.run(),/无需动作结论|结果原话|完整待办/);
      assert.deepEqual(w.s.triaged,[]);
    }
  }
});

test('mixed private speakers preserve independent goals and the requester named by each item', async t => {
  const {w,host}=await fixture(t);w.s.chats[0]!.kind='direct';
  const one={...message('owner-request'),own:true,senderId:'owner',text:'请开放仓库权限',imType:'text',seq:1,time:Date.now()-30000};
  const two={...message('peer-request'),text:'另外请整理测试报告',imType:'text',seq:2,time:Date.now()-12000};
  w.s.messages=[one,two];
  host.control=async(_a,json)=>{
    assert.deepEqual(JSON.parse(json).newMessages.map((m:Message)=>m.id),[one.id,two.id]);
    return {...empty(),items:[draft(one,'permissions'),{...draft(two,'report'),messageIds:[two.id,one.id]}],
      messageDecisions:[one,two].map(m=>({messageId:m.id,status:'handled',reason:'独立请求已按发起人建项'}))};
  };
  await w.controller.run();
  assert.deepEqual(w.s.todos.map(t=>[t.topic,t.senderId]),[['permissions','owner'],['report','alice']]);
  assert.deepEqual(w.s.triaged,[one.id,two.id]);
});

test('independent private requests with the same display title keep both topics and sources', async t => {
  const {w,host} = await fixture(t);
  w.s.chats[0]!.kind = 'direct';
  const rows = ['仓库访问权限','会议室预订权限'].map((text,i) => ({
    ...message('request-'+i), text, imType:'text', seq:i+1, time:Date.now()-20000+i*1000,
  }));
  w.s.messages = rows;
  host.control = async () => ({...empty(),items:rows.map(m => ({...draft(m,m.text),title:'核对权限'})),
    messageDecisions:rows.map(m=>({messageId:m.id,status:'handled',reason:'已分别建项'}))});
  await w.controller.run();
  assert.deepEqual(w.s.todos.map(t=>[t.topic,t.messageIds]),rows.map(m=>[m.text,[m.id]]));
  const {matchingTodo} = await import('../src/controller-retrieval.js');
  assert.equal(matchingTodo(w.s.todos,{...draft(rows[1]!,rows[1]!.text),title:'核对权限'},rows[1])?.id,w.s.todos[1]!.id);
});

for (const distinct of [true,false]) test(`same-title decisions from a single entry use the actual task identity: distinct=${distinct}`, async t => {
  const {w,host} = await fixture(t);
  w.s.chats[0]!.kind = 'direct';
  const source = {...message('two-requests'),imType:'text',time:Date.now()-12000,text:'核对仓库访问权限，另外核对会议室预订权限'};
  w.s.messages = [source];
  const topics = distinct ? ['repository','room'] : ['repository','repository'];
  host.control = async () => ({...empty(),items:topics.map(topic=>({...draft(source,topic),title:'核对权限'}))});
  if (distinct) {
    await w.controller.run();
    assert.deepEqual(w.s.todos.map(t=>[t.topic,t.messageIds]),topics.map(topic=>[topic,[source.id]]));
    assert.deepEqual(w.s.triaged,[source.id]);
  } else {
    await assert.rejects(w.controller.run(),/多项结论指向同一待办/);
    assert.deepEqual(w.s.todos,[]);
    assert.deepEqual(w.s.triaged,[]);
  }
});

for (const correct of [true,false]) test(`one private card must have one independently verifiable outcome: correct=${correct}`, async t => {
  const {w,host} = await fixture(t);
  w.s.chats[0]!.kind = 'direct';
  const rows = ['把看板地址发我','很多任务没有触发，查一下'].map((text,i)=>({
    ...message('goal-'+i),imType:'text',seq:i+1,text,time:Date.now()-20000+i*1000,
  }));
  w.s.messages = rows;
  const both = rows.map(m=>m.id);
  const two = rows.map((m,i)=>({...draft(m,i?'triggers':'dashboard'),title:m.text}));
  const mixed = {...two[0]!,title:'提供看板并排查任务触发',messageIds:both};
  const examined:string[] = [];
  host.reviewTodoIdentity = async (_a,raw) => {
    const {currentTodo,proposedItem,messages,entryMessageIds}=JSON.parse(raw);
    assert.equal(currentTodo,undefined);
    assert.deepEqual(entryMessageIds,both);
    assert.deepEqual(messages.map((m:Message)=>m.id),proposedItem.messageIds);
    examined.push(proposedItem.title);
    return {sameTodo:proposedItem.messageIds.length===1,reason:'发地址和排查未触发可以分别验收'};
  };
  host.control = async (_a,raw) => ({...empty(),
    items:correct && JSON.parse(raw).validationFeedback.length ? two : [mixed],
    messageDecisions:rows.map(m=>({messageId:m.id,status:'handled',reason:'按具体交付跟进'}))});
  if (correct) {
    await w.controller.run();
    assert.deepEqual(w.s.todos.map(t=>[t.topic,t.messageIds]),[['dashboard',[both[0]]],['triggers',[both[1]]]]);
    assert.deepEqual(w.s.triaged,both);
    assert.deepEqual(examined,[mixed.title,...two.map(t=>t.title)]);
  } else {
    await assert.rejects(w.controller.run(),/拟建待办包含不同交付/);
    assert.deepEqual(w.s.todos,[]);
    assert.deepEqual(w.s.triaged,[]);
    assert.deepEqual(examined,[mixed.title]);
  }
});

for (const sameRun of [true,false]) test(`a private update to a previous run checks the specific batch before writing: same=${sameRun}`, async t => {
  const {w,p,host} = await fixture(t);
  w.s.chats[0]!.kind = 'direct';
  const now = Date.now();
  const original = {...message('morning'), imType:'text', seq:1, time:now-3600000, text:'核对上午发起的 400 条与 267 条记录'};
  w.s.messages = [original];
  host.control = async () => ({...empty(), items:[draft(original,'counts')]});
  await w.controller.run();
  const old = structuredClone(w.s.todos[0]!);
  const entry = {...message('new-count'), imType:'text', seq:2, time:now-12000,
    text:sameRun?'更正上午那批数，实际为 500 条':'下午新一批 500 条开始了'};
  w.s.messages.push(entry);
  p.controller!.lastFinishedAt = 0;
  let checks = 0;
  host.reviewTodoIdentity = async (_assistant, json) => {
    checks++;
    const input = JSON.parse(json);
    assert.deepEqual(input.entryMessageIds,[entry.id]);
    assert.deepEqual(new Set(input.messages.map((m:Message)=>m.id)),new Set([original.id,entry.id]));
    return {sameTodo:sameRun,reason:sameRun?'原文明确更正同一批次':'新一次运行不是上午计数的更正'};
  };
  host.control = async () => ({...empty(),items:[{...draft(entry,'counts'),todoId:old.id,title:'上午发起 500 条与 267 条记录'}]});
  askFor(host,()=>[{kind:'todo',id:old.id}]);
  if (sameRun) {
    await w.controller.run();
    assert.equal(w.s.todos.length,1);
    assert.deepEqual(w.s.todos[0]!.messageIds,[original.id,entry.id]);
    assert.ok(w.s.triaged.includes(entry.id));
  } else {
    await assert.rejects(w.controller.run(),/独立事项关联复核拒绝/);
    assert.deepEqual(JSON.parse(JSON.stringify(w.s.todos[0])),old);
    assert.ok(!w.s.triaged.includes(entry.id));
  }
  assert.equal(checks,1);
});

test('updating a private card cannot attach another waiting entry as historical evidence', async t => {
  const {w,host} = await fixture(t);
  w.s.chats[0]!.kind = 'direct';
  const now = Date.now();
  const original = {...message('original-run'),imType:'text',seq:1,time:now-3600000,text:'核对上午那批的数量'};
  w.s.messages = [original];
  host.control = async () => ({...empty(),items:[draft(original,'run')]});
  await w.controller.run();
  const old = structuredClone(w.s.todos[0]!);
  const entry = {...message('fresh-run'),imType:'text',seq:2,time:now-300000,text:'又发起了一批'};
  const later = {...message('other-question'),imType:'text',seq:3,time:now-10000,text:'脚本能否拆开？'};
  w.s.messages.push(entry,later);
  const qualified = {...draft(entry,'run'),todoId:old.id,messageIds:[entry.id,later.id]};
  host.control = async (_a,prompt) => JSON.parse(prompt).existingTodos.length ? {...empty(),items:[qualified]} :
    {answer:'读取原事项',items:[],memories:[],contextRequests:[{kind:'todo',id:old.id}]};
  host.reviewTodoIdentity=async()=>assert.fail('a separate waiting entry must not reach identity review as a new card source');
  await assert.rejects((w.controller as any).turn(w.controllerSignal,undefined,undefined,undefined,[entry],(commit:()=>Promise<void>)=>commit()),/其他待整理消息只作为背景/);
  assert.deepEqual(JSON.parse(JSON.stringify(w.s.todos[0])),old);
  assert.deepEqual(w.s.triaged,[original.id]);
});

test('retrying a mixed text batch can finish the independent entries individually', async t => {
  const {w,p,host}=await fixture(t); w.s.chats[0]!.kind='direct';
  const rows=[{...message('requires-evidence'),imType:'text',seq:1,time:Date.now()-40000},
    {...message('thanks'),imType:'text',senderId:'owner',own:true,seq:2,time:Date.now()-30000}];
  w.s.messages=rows;
  host.control=async()=>{throw Error('回合暂时失败');};
  await assert.rejects(w.controller.run(),/暂时失败/);
  for(const row of rows) contextState(p).messageRetries![row.id]!.nextAttemptAt=0;
  host.control=async(_a,json)=>{
    const input=JSON.parse(json);assert.equal(input.newMessages.length,1);
    if(input.newMessages[0].id==='requires-evidence') throw Error('证据尚未就绪');
    return {...empty(),messageDecisions:[{messageId:'thanks',status:'no_action',noAction:{kind:'informational'},reason:'已收到'}]};
  };
  await w.controller.drain();
  assert.deepEqual(w.s.triaged,['thanks']);
  assert.ok(contextState(p).messageRetries!['requires-evidence']);
});

test('a rich message cannot pull a retrying plain text source back into its batch', async t => {
  const {w,p,host} = await fixture(t);
  w.s.chats[0]!.kind = 'direct';
  const retry = {...message('retry-text'),imType:'text',seq:1,time:Date.now()-18000};
  w.s.messages = [retry];
  host.control = async () => {throw Error('暂时失败');};
  await assert.rejects(w.controller.run(),/暂时失败/);
  contextState(p).messageRetries![retry.id]!.nextAttemptAt = 0;
  const rich = {...message('new-quote'),imType:'quote_message',seq:2,time:Date.now()-10000};
  w.s.messages.push(rich);
  host.control = async (_a,json) => {
    assert.deepEqual(JSON.parse(json).newMessages.map((m:Message)=>m.id),[rich.id]);
    return empty();
  };
  await w.controller.run();
  assert.deepEqual(w.s.triaged,[rich.id]);
});

test('private speech cannot silently acknowledge an omitted constituent message', async t => {
  const {w,host}=await fixture(t);w.s.chats[0]!.kind='direct';
  w.s.messages=[{...message('part-a'),time:Date.now()-5000,seq:1},{...message('part-b'),time:Date.now()-4000,seq:2}];
  host.control=async()=>empty();await assert.rejects(w.controller.run(),/逐条说明/);assert.deepEqual(w.s.triaged,[]);
});

function addLifecycleTodo(w: Workbench, p: WorkProject, id: string) {
  const source = {...message('source-'+id),time:Date.now()-60000};
  w.s.messages.push(source);w.s.triaged.push(source.id);
  const todo = {...draft(source), id, chatId:source.chatId,senderId:source.senderId,senderName:source.senderName,
    controllerId:p.id,projectId:p.id,target:structuredClone(p.target),state:'pending' as const,createdAt:source.time};
  w.s.todos.push(todo);return w.s.todos.at(-1)!;
}
const lifecycleResult = (input: any): ControllerResult => ({...empty(),handoff:'复核已完成，阶段与授权保持原样',lifecycleReview:{todoId:input.event.todoId,summary:'已核对当前事项和运行状态',nextStep:'等待用户补充设备信息',needsAttention:true}});

for (const questionsOnly of [true, false]) test(`controller clarifies source facts without a matched project or worker: questionsOnly=${questionsOnly}`, async t => {
  const { w, p, host, cli, starts } = await fixture(t);
  const todo = addLifecycleTodo(w, p, "unmatched-facts");
  const question = "请问截图来自哪个产品、当前使用哪个版本？";
  let sends = 0;
  cli.call = async args => { if (args[0] === "im" && args[1] === "send") sends++; return { errcode: 0 }; };
  host.verifyReply = async () => ({ confidence: 1, supported: true, lowRisk: true, alreadyAnswered: false,
    waitRequested: false, recipientClear: true, clarificationOnly: questionsOnly, clarificationAppropriate:true, reason: "仅向原发起人核对当前请求所需事实，不涉及授权或业务取舍" });
  host.control = async () => ({ ...empty(), lifecycleReview: { todoId: todo.id, summary: "需由原发起人确认截图来源", nextStep: "向原发起人核对产品及版本", needsAttention: false,
    followup: { kind: "clarify", messageIds: todo.messageIds, questions: [question] } },
    automaticReply: { purpose: "clarification", messageIds: todo.messageIds, text: question, confidence: 1,
      claims: [{ text: "原请求未提供产品及版本", sourceIds: todo.messageIds }] } } as any);
  reconcileLifecycle(w.s, p, () => false);
  await w.controller.run(undefined, undefined, undefined, nextLifecycleEvent(p)!);
  if (questionsOnly) assert.ok(w.s.replies[0]?.automatic, JSON.stringify(todo.review));
  await w.flushAutomaticReplies();
  assert.equal(sends, questionsOnly ? 1 : 0);
  assert.equal(starts.length, 0);
  assert.equal(todo.projectId, p.id);
  assert.deepEqual(todo.questions, [question]);
});

for (const scenario of ["cross-stage", "unknown", "old", "unrelated-unknown"] as const) test(`source fact clarification preserves delivery boundaries: ${scenario}`, async t => {
  const { w, p, host, cli } = await fixture(t);
  const todo = addLifecycleTodo(w, p, "clarify-boundary");
  const source = w.s.messages[0]!;
  if (scenario === "old") source.time = Date.now() - 8 * 86400000;
  let sends = 0;
  cli.call = async () => { sends++; if (scenario === "unknown") throw Error("uncertain delivery"); return { errcode: 0 }; };
  host.verifyReply = async () => ({ confidence: 1, supported: true, lowRisk: true, alreadyAnswered: false,
    waitRequested: false, recipientClear: true, clarificationOnly: true, clarificationAppropriate:true, reason: "仅核对原请求的版本" });
  const proposal = { purpose: "clarification", messageIds: [source.id], text: "请问使用哪个产品版本？", confidence: 1,
    claims: [{ text: "版本待确认", sourceIds: [source.id] }] };
  const { prepareAutomaticReply, recordPreparedReply } = await import("../src/automatic-reply.js");
  const context = { existingTodos: [todo], workHistory: [], projectActivities: {}, followupTodoId: todo.id };
  if (scenario === "unrelated-unknown") w.s.replies.push({ id: "other-question", runId: "other-question", chatId: "other-chat", at: ["bob"],
    text: "其他会话的事实问题", state: "unknown", automatic: { purpose: "clarification", owner: "owner", controllerId: p.id,
      sourceIds: ["other-source"], snapshot: "other", text: "其他会话的事实问题", verifiedAt: Date.now(), confidence: 1 } });
  const first = await prepareAutomaticReply(w, proposal, [source], [source], w.controllerSignal, ["cross-stage", "unrelated-unknown"].includes(scenario) ? undefined : context);
  assert.ok(first.reply); recordPreparedReply(w, first.reply);
  await w.flushAutomaticReplies();
  if (scenario === "old") {
    assert.equal(sends, 0); assert.ok(w.s.replies[0]!.recommendation); return;
  }
  assert.equal(sends, 1);
  if (scenario === "unknown") {
    assert.equal(w.s.replies[0]!.state, "unknown");
    const fresh = { ...message("new-source-after-unknown"), seq: 2 }; w.s.messages.push(fresh); todo.messageIds.push(fresh.id);
    proposal.messageIds = [fresh.id]; proposal.claims[0]!.sourceIds = [fresh.id];
  }
  const again = await prepareAutomaticReply(w, proposal, w.s.messages, w.s.messages, w.controllerSignal, context);
  assert.equal(again.suppressed, true);
  assert.equal(sends, 1);
});

test("rejected lifecycle follow-up leaves the previous review and routing intact on disk",async t=>{
  const {w,p,host,root}=await fixture(t);
  const todo=addLifecycleTodo(w,p,"rejected-followup");
  const outsider={...message("outside-participant"),senderId:"outsider",seq:2};w.s.messages.push(outsider);
  todo.review={summary:"已核实的旧结论",nextStep:"原步骤",needsAttention:false,checkedAt:1,nextCheckAt:2,eventId:"previous"};
  const before=structuredClone(todo);
  host.control=async(_a,json)=>{
    const result=lifecycleResult(JSON.parse(json));
    result.lifecycleReview!.followup={kind:"clarify",messageIds:[outsider.id],questions:["无效问题"]};
    return result;
  };
  reconcileLifecycle(w.s,p,()=>false);
  await assert.rejects(w.controller.run(undefined,undefined,undefined,nextLifecycleEvent(p)!),/原事项参与者/);
  assert.deepEqual(todo,before);
  const copy=new Store(root);await copy.load();assert.deepEqual(copy.state.todos[0],before);
});

for (const failArchive of [false, true]) test(`review publishes fresh history with its accepted next step; archive fails=${failArchive}`, async t => {
  const {w, p, host, root} = await fixture(t);
  const todo = addLifecycleTodo(w, p, "fresh-history");
  const earlier = todo.messageIds[0]!, fresh = {...message("new-remote-evidence"), seq:2};
  todo.progression = {phase:"review", inputKey:"before"};
  todo.review = {summary:"旧复核", nextStep:"旧步骤", needsAttention:false, checkedAt:1, nextCheckAt:2, eventId:"old"};
  const before = structuredClone(todo);
  w.history = async () => [fresh];
  host.control = async (_assistant, json) => {
    const input = JSON.parse(json);
    if (!input.history.some((m: Message) => m.id === fresh.id))
      return {...empty(), contextRequests:[{kind:"around", messageId:earlier, before:0, after:3}]};
    return {...empty(), lifecycleReview:{todoId:todo.id, summary:"已收到补充", nextStep:"等待新设备复测",
      needsAttention:false, followup:{kind:"wait", messageIds:[fresh.id]}}};
  };
  if (failArchive) {
    await mkdir(join(p.assistant.path, "context"), {recursive:true});
    await writeFile(join(p.assistant.path, "context", "rounds"), "fixture prevents archive write");
  }
  const event = reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  const work = w.controller.run(undefined,undefined,undefined,event);
  if (failArchive) {
    await assert.rejects(work,/EEXIST|ENOTDIR/);
    assert.deepEqual(todo,before);
  } else {
    await work;
    assert.equal(todo.progression.nextStep,"等待新设备复测");
    assert.equal(todo.review.nextStep,todo.progression.nextStep);
    assert.equal(todo.review.nextCheckAt-todo.review.checkedAt,24*3600000);
    assert.deepEqual(todo.messageIds,[earlier,fresh.id]);
  }
  const disk = new Store(root); await disk.load();
  assert.equal(disk.state.messages.filter(m => m.id === fresh.id).length,failArchive ? 0 : 1);
  assert.deepEqual(disk.state.todos[0],JSON.parse(JSON.stringify(todo)));
});

for (const concurrentlyEdited of [false, true]) test(`implicit topic matches require a fresh read before update; concurrent edit=${concurrentlyEdited}`,async t=>{
  const {w,p,host}=await fixture(t);
  const todo=addLifecycleTodo(w,p,"implicit-topic");
  todo.answers=[{id:"owner-answer",text:"仅验证设备A",questions:["范围"],at:Date.now()}];
  const incoming={...message("implicit-new"),seq:2};w.s.messages.push(incoming);
  let calls=0;
  host.control=async (_assistant,json) => {
    const input=JSON.parse(json);calls++;
    const item={...draft(incoming),detail:"尚未核对旧澄清"};
    if(calls===2){
      assert.equal(input.existingTodos[0].answers[0].text,"仅验证设备A");
      item.detail="按已澄清范围验证设备A";
      if(concurrentlyEdited) todo.detail="用户在复核中修改了范围";
    }
    return {...empty(),items:[item]};
  };
  if(concurrentlyEdited){
    await assert.rejects(w.controller.run(),/待办状态已变化/);
    assert.equal(todo.detail,"用户在复核中修改了范围");assert.ok(!w.s.triaged.includes(incoming.id));
  } else {
    await w.controller.run();
    assert.equal(todo.detail,"按已澄清范围验证设备A");assert.equal(w.s.todos.length,1);
  }
  assert.equal(calls,2);
});

test("retrieval owns the single format correction even with the real DSH adapter",async t=>{
  const {w,host,root,p}=await fixture(t); const m=message("invalid-native-json"); w.s.messages.push(m);
  let calls=0;
  const dsh=new DshHost({on(){},tokenMeter,llm:{resolveModelInfo:async()=>({context:{contextWindow:131072}}),
    stream:async function*(){calls++;yield {type:"text-delta",text:JSON.stringify({...empty(),ownerAttention:null})};yield {type:"finish",reason:{kind:"stop"}};}
  }},root,resolve("."));
  host.control=dsh.control.bind(dsh);
  await assert.rejects(w.controller.run(),/ownerAttention/);
  assert.equal(calls,2); assert.equal(w.s.triaged.length,0);assert.equal(contextState(p).messageRetries?.[m.id]?.attempts,1);
});

async function closureFixture(t: any) {
  const f = await fixture(t), { w, p, host } = f;
  const todo = addLifecycleTodo(w, p, "copy-fixed");
  const resolution = { ...message("copy-resolution"), senderId: "owner", own: true, seq: 2, time: Date.now() - 8 * 86400000, text: "复制功能已经好了" };
  w.s.messages[0]!.time = resolution.time - 3600000;
  todo.createdAt = Date.now() - 86400000; // Imported after the original conversation.
  w.s.messages.push(resolution); w.s.triaged.push(resolution.id); w.s.lastSync = Date.now();
  host.control = async (_a, json) => {
    const input = JSON.parse(json);
    assert.ok(input.history.some((m: Message) => m.id === resolution.id), "old group replies are evidence for an existing todo");
    return { ...lifecycleResult(input), todoTransitions: [{ todoId: todo.id, kind: "close", reason: "本人已回复修复，8 天无同一问题后续", messageIds: [resolution.id], resolutionMessageId: resolution.id }] };
  };
  const review = () => { reconcileLifecycle(w.s, p, () => false); return w.controller.run(undefined, undefined, undefined, nextLifecycleEvent(p)!); };
  return { ...f, todo, resolution, review };
}

test("controller closes resolved quiet work with evidence, persists it and stops reviews without worker execution", async t => {
  const {w,p,todo,resolution,review,starts} = await closureFixture(t);
  await review(); assert.equal(todo.state,"closed"); assert.equal(starts.length,0);
  assert.equal(todo.closure?.resolutionMessageId,resolution.id); assert.equal(todo.transitions?.length,1);
  reconcileLifecycle(w.s,p,()=>false,Date.now()+30*86400000);assert.equal(nextLifecycleEvent(p),undefined);
  const copy=new Store(w.store.root);await copy.load();assert.equal(copy.state.todos[0]!.state,"closed");
  assert.equal(copy.state.todos[0]!.closure?.reason,todo.closure?.reason);
});

test("automatic close rejects silence alone, promises from another person, recent replies, stale sync, unread tails and execution uncertainty", async t => {
  for (const scenario of ["missing","other","recent","sync","tail","image","unknown","paused","gap"] as const) await t.test(scenario,async t=>{
    const {w,host,todo,resolution,review}=await closureFixture(t);
    if(scenario==="missing") { const control=host.control!;host.control=async(...args)=>{const r=await control(...args);r.todoTransitions![0]!.resolutionMessageId="absent";return r;}; }
    if(scenario==="other")resolution.senderId="alice";
    if(scenario==="recent")resolution.time=Date.now()-86400000;
    if(scenario==="sync")w.s.lastSync=Date.now()-3600000;
    if(scenario==="tail")w.s.messages.push(...Array.from({length:20},(_,i)=>({...message("tail-"+i),seq:i+3,time:resolution.time+i+1})));
    if(scenario==="image") { const m={...imageMessage("unread-tail"),seq:3,time:resolution.time+1};w.s.messages.push(m); }
    if(scenario==="unknown")w.s.runs.push({id:"uncertain",todoIds:[todo.id],state:"unknown",target:todo.target,requestId:"old",createdAt:Date.now()});
    if(scenario==="paused")todo.autoAdvance=false;
    if(scenario==="gap") { const control=host.control!;host.control=async(...args)=>{const r=await control(...args);r.coverage!.conflicts={status:"needs_clarification",reason:"有未解决的冲突",sourceIds:[]};return r;}; }
    if(scenario==="paused") {reconcileLifecycle(w.s,w.controller.project!,()=>false);assert.equal(nextLifecycleEvent(w.controller.project!),undefined);}
    else await assert.rejects(review());
    assert.equal(todo.state,"pending");assert.equal(todo.closure,undefined);
  });
});

test("new feedback during a close decision invalidates the result",async t=>{
  const {w,host,todo,review}=await closureFixture(t);const control=host.control!;
  host.control=async(...args)=>{const result=await control(...args);w.s.messages.push({...message("recurrence"),seq:30,text:"还是不能复制"});return result;};
  await assert.rejects(review(),/过期|变化/);assert.equal(todo.state,"pending");
});

test("closed work reopens in place from new unmentioned group feedback and never from historical backfill",async t=>{
  const {w,host,todo,review,starts}=await closureFixture(t);await review();
  const {isClarificationReply}=await import("../src/message-context.js");
  const recurrence={...message("copy-recurred"),seq:3,time:Date.now(),mentions:[],text:"复制功能又不行了"};
  todo.closure!.at=Date.now()-1000;
  w.s.messages.push(recurrence);assert.equal(isClarificationReply(w.s,recurrence),true);
  host.control=async()=>({...empty(),handoff:"原事项重开后重新核查",todoTransitions:[{todoId:todo.id,kind:"reopen",reason:"同一问题再次出现",messageIds:[recurrence.id]}]});
  askFor(host,()=>[{kind:"todo",id:todo.id}]);
  await w.controller.run();assert.equal(todo.state,"pending");assert.equal(w.s.todos.length,1);assert.equal(todo.transitions?.length,2);assert.equal(starts.length,0);
  await projectRoute(w,"todos/transition",false,{id:todo.id,kind:"close"});
  const {validateTodoTransitions}=await import("../src/controller-closure.js");
  assert.throws(()=>validateTodoTransitions(w,{...empty(),todoTransitions:[{todoId:todo.id,kind:"reopen",reason:"旧消息",messageIds:[recurrence.id]}]},[recurrence],new Set([todo.id])),/新反馈/);
});

test("manual close and reopen retain scope, pause and history; active runs and terminal states reject atomically",async t=>{
  const {w,todo}=await closureFixture(t);todo.autoAdvance=false;todo.acceptance=["复制成功"];
  todo.progression={phase:"ready",inputKey:"old"};const action=todo.action;
  await projectRoute(w,"todos/transition",false,{id:todo.id,kind:"close"});assert.equal(todo.state,"closed");
  await projectRoute(w,"todos/transition",false,{id:todo.id,kind:"reopen"});assert.equal(todo.state,"pending");
  assert.equal(todo.autoAdvance,false);assert.equal(todo.action,action);assert.deepEqual(todo.acceptance,["复制成功"]);assert.equal(todo.progression,undefined);
  for(const state of ["done","dismissed","running"] as const){todo.state=state;await assert.rejects(projectRoute(w,"todos/transition",false,{id:todo.id,kind:"close"}));assert.equal(todo.state,state);}
});

test("close cannot overtake an in-flight PR publication",async t=>{
  const {w,todo}=await closureFixture(t);
  todo.runId="publishing-run";todo.progression={phase:"verified",inputKey:"old"};
  w.s.runs.push({id:todo.runId,state:"done",todoIds:[todo.id],target:todo.target,requestId:"publish",createdAt:Date.now(),
    delivery:{path:"/example",branch:"codex/work-test",targetBranch:"develop",remote:"example",state:"publishing",checks:[]}});
  await assert.rejects(projectRoute(w,"todos/transition",false,{id:todo.id,kind:"close"}),/执行待核对/);
  assert.equal(todo.state,"pending");assert.equal(todo.transitions,undefined);
});

test("native controller input reopens the loaded original todo and validates multiple decisions before changing any",async t=>{
  const {w,p,host,todo,review}=await closureFixture(t);await review();todo.closure!.at=Date.now()-1000;
  const second=addLifecycleTodo(w,p,"unrelated-open");
  host.control=async(_a,json)=>{const input=JSON.parse(json);return {...empty(),todoTransitions:[
    {todoId:todo.id,kind:"reopen",reason:"本人要求继续核对",messageIds:[input.newMessages[0].id]},
    {todoId:second.id,kind:"reopen",reason:"不能重开未关闭事项",messageIds:[input.newMessages[0].id]},
  ]};};
  await assert.rejects(w.controller.run("重开复制事项"),/事项状态/);assert.equal(todo.state,"closed");
  host.control=async(_a,json)=>({...empty(),todoTransitions:[{todoId:todo.id,kind:"reopen",reason:"本人要求继续核对",messageIds:[JSON.parse(json).newMessages[0].id]}]});
  await w.controller.run("重开复制事项，继续核对");assert.equal(todo.state,"pending");assert.equal(todo.transitions?.length,2);assert.equal(w.s.todos.length,2);
});

test('lifecycle events independently run during sustained new message backlog and survive failures', async t => {
  const {w,p,host}=await fixture(t);const todo=addLifecycleTodo(w,p,'fair-event');
  w.s.messages.push(...Array.from({length:20},(_,i)=>({...message('new-event-'+i),seq:i+10,time:Date.now()+i})));
  const seen:string[]=[];
  host.control=async(_a,json)=>{const input=JSON.parse(json);seen.push(input.mode);if(input.mode==='message-turn')throw Error('message model unavailable');return lifecycleResult(input);};
  await w.controller.drain();
  assert.deepEqual(new Set(seen.slice(0,2)),new Set(['message-turn','lifecycle-event']));
  assert.ok(todo.review);assert.equal(todo.state,'pending');assert.equal(todo.autoAdvance,undefined);
  assert.equal(lifecycleState(p).completed.length,1);assert.equal(w.s.triaged.length,1);
  const record=await w.controller.sessions.archive.get<any>('rounds',todo.review!.eventId);
  assert.equal(record.input.newMessages.length,0);assert.equal(record.input.existingTodos.length,1);assert.equal(Object.keys(record.result.coverage).length,8);
  await w.store.save();const copy=new Store(w.store.root);await copy.load();
  const restored=copy.state.projects.find(x=>x.controller)!;
  reconcileLifecycle(copy.state,restored,()=>false);
  assert.equal(nextLifecycleEvent(restored),undefined,'restart does not replay committed review');
});

test('lifecycle due checks coalesce, preserve retry state and exclude paused or historical completed work', async t => {
  const {w,p}=await fixture(t);const todo=addLifecycleTodo(w,p,'waiting-event');
  todo.needsClarification=true;
  reconcileLifecycle(w.s,p,()=>false,1000);const event=nextLifecycleEvent(p,1000)!;
  event.attempts=2;event.nextAttemptAt=5000;
  reconcileLifecycle(w.s,p,()=>false,2000);assert.equal(lifecycleState(p).pending[todo.id]!.attempts,2);
  assert.equal(nextLifecycleEvent(p,2000),undefined);
  todo.detail='用户补充了型号';reconcileLifecycle(w.s,p,()=>false,2100);
  assert.notEqual(lifecycleState(p).pending[todo.id]!.id,event.id);assert.equal(lifecycleState(p).pending[todo.id]!.attempts,0);
  delete lifecycleState(p).pending[todo.id];
  const due=lifecycleState(p).snapshots[todo.id]!.nextCheckAt;
  reconcileLifecycle(w.s,p,()=>false,due-1);assert.equal(nextLifecycleEvent(p,due-1),undefined);
  reconcileLifecycle(w.s,p,()=>false,due);assert.equal(nextLifecycleEvent(p,due)!.kind,'review_due');
  todo.autoAdvance=false;reconcileLifecycle(w.s,p,()=>false,due+1);assert.equal(nextLifecycleEvent(p,due+1),undefined);
  const done=addLifecycleTodo(w,p,'old-completed');done.state='done';reconcileLifecycle(w.s,p,()=>false,due+2);
  assert.equal(lifecycleState(p).pending[done.id],undefined);
});

test('event reviews reject stale data and cannot create work or grant execution', async t => {
  const {w,p,host}=await fixture(t);const todo=addLifecycleTodo(w,p,'stale-event');
  reconcileLifecycle(w.s,p,()=>false);const event=nextLifecycleEvent(p)!;
  host.control=async(_a,json)=>{todo.autoAdvance=false;return lifecycleResult(JSON.parse(json));};
  await assert.rejects(w.controller.run(undefined,undefined,undefined,event),/过期|变化/);
  assert.equal(todo.review,undefined);assert.equal(lifecycleState(p).completed.length,0);
  reconcileLifecycle(w.s,p,()=>false);todo.autoAdvance=undefined;reconcileLifecycle(w.s,p,()=>false);const next=nextLifecycleEvent(p)!;
  host.control=async(_a,json)=>({...lifecycleResult(JSON.parse(json)),items:[draft(w.s.messages[0]!)]});
  await assert.rejects(w.controller.run(undefined,undefined,undefined,next),/事项复核只能/);
  assert.equal(w.s.todos.length,1);assert.equal(todo.state,'pending');assert.equal(todo.autoAdvance,undefined);
});

test('independent supervision advances a ready delegated item while a message model is stalled', async t => {
  const {w,p,host,local,starts}=await fixture(t);const todo=addLifecycleTodo(w,p,'advance-event');
  const {todoInputKey}=await import('../src/controller-progression.js');
  const {createHash}=await import('node:crypto');
  await (await import('../src/controller-progression.js')).refreshProjectProfiles(w);
  todo.projectId=local.id;todo.confirmedProject={id:local.id,action:todo.action};todo.autoAdvance=true;todo.followupAction=todo.action;todo.acceptance=['重连测试通过'];
  todo.progression={phase:'ready',inputKey:createHash('sha256').update(JSON.stringify([todoInputKey(todo),local.id,local.profile?.fingerprint])).digest('hex')};
  const gate=deferred(),entered=deferred();t.after(()=>gate.resolve());host.control=async()=>{entered.resolve();await gate.promise;return empty();};
  w.s.messages.push(message('stalled-model'));const running=w.controller.run();await entered.promise;
  await w.controller.supervise();assert.equal(starts.length,1);assert.equal(todo.progression!.phase,'executing');
  gate.resolve();await running;assert.equal(starts.length,1,'no duplicate dispatch after model resumes');
});

test('receipt observation isolates failures and reconciles unknown results without rerunning workers', async t => {
  const {w,p,host,local,starts}=await fixture(t);const a=addLifecycleTodo(w,p,'receipt-a'),b=addLifecycleTodo(w,p,'receipt-b');
  await w.dispatchController(a.id,local.id);await w.dispatchController(b.id,local.id);
  const ra=w.s.runs.find(r=>r.todoIds.includes(a.id))!,rb=w.s.runs.find(r=>r.todoIds.includes(b.id))!;
  host.observe=async id=>{if(id===ra.sessionId)throw Error('one observation offline');return {state:'done',result:'verified result'};};
  await w.observeRuns();assert.equal(rb.state,'done');assert.equal(b.state,'done');assert.equal(ra.state,'running');
  ra.state='unknown';host.observe=async()=>({state:'running'});
  await w.observeRuns();assert.equal(ra.state,'running');assert.equal(a.state,'running');
  ra.state='unknown';host.observe=async()=>({state:'done',result:'late authoritative receipt'});
  await w.observeRuns();assert.equal(ra.state,'done');assert.equal(starts.length,2);
  reconcileLifecycle(w.s,p,()=>false);assert.equal(lifecycleState(p).pending[a.id],undefined,'initial completed import is not replayed');
});

test('a due event is independently archived and rotates its native session without acknowledging source messages again', async t => {
  const {w,p,host}=await fixture(t);const todo=addLifecycleTodo(w,p,'archive-event');
  const history=new Map<string,any[]>();const recorded:string[]=[];let summaries=0;
  p.chatSessionId='event-native';contextState(p).sessions=[{id:'event-native',startedAt:Date.now()}];history.set('event-native',[]);
  host.controllerHistory=async id=>history.get(id)??[];
  host.createControllerSession=async(_a,id)=>{history.set(id!,[]);return id!;};
  host.controllerRecord=async(id,text,key)=>{if(!recorded.includes(key!)){recorded.push(key!);history.get(id)!.push({id:id+':1',role:'assistant',text,time:Date.now()});}};
  host.summarizeController=async()=>{summaries++;return 'unneeded';};
  host.control=async(_a,json)=>lifecycleResult(JSON.parse(json));
  reconcileLifecycle(w.s,p,()=>false);await w.controller.run(undefined,undefined,undefined,nextLifecycleEvent(p)!);
  await (w.controller as any).maintenance;
  assert.notEqual(p.chatSessionId,'event-native');assert.equal(contextState(p).sessions[0]!.archivedAt!==undefined,true);
  assert.equal(recorded.length,1);assert.equal(summaries,0);assert.deepEqual(w.s.triaged,[w.s.messages[0]!.id]);
  const id=todo.review!.eventId;assert.ok(lifecycleState(p).completed.includes(id));
  await w.controller.drain();assert.equal(recorded.length,1);
});

test('a slow receipt read cannot block other receipts and repeated ticks reuse the in-flight observation', async t => {
  const {w,p,host,local}=await fixture(t);const a=addLifecycleTodo(w,p,'slow-a'),b=addLifecycleTodo(w,p,'fast-b');
  await w.dispatchController(a.id,local.id);await w.dispatchController(b.id,local.id);
  const ra=w.s.runs.find(r=>r.todoIds.includes(a.id))!,rb=w.s.runs.find(r=>r.todoIds.includes(b.id))!;
  const gate=deferred();let calls=0;
  host.observe=async id=>{if(id===ra.sessionId){calls++;await gate.promise;return {state:'running'};}return {state:'done',result:'receipt'};};
  try {
    await w.observeRuns();assert.equal(rb.state,'done');
    await w.observeRuns();assert.equal(calls,1);
  } finally {gate.resolve();await w.observeRuns();}
});


test("investigation handoff delivers original images with a readable brief instead of controller internals", async t => {
  const { w, host, p, local, root } = await fixture(t);
  const m = imageMessage("handoff-image");
  m.attachment!.reading = { state: "read", detail: "红框中 binGroupCode 为空", attemptedAt: Date.now() };
  w.s.messages.push(m);
  const todo = { ...draft(m), id: "handoff-todo", controllerId: p.id, projectId: p.id,
    target: local.target, state: "pending" as const, createdAt: Date.now(), chatId: m.chatId,
    senderId: m.senderId, senderName: m.senderName, acceptance: ["定位空值原因"],
    projectMatches: [{projectId:local.id,score:.96,reason:"internal-routing-marker",messageIds:[m.id]}],
    review: {summary:"internal-review-marker",nextStep:"retry",needsAttention:false,checkedAt:1,nextCheckAt:2,eventId:"internal-event"} };
  w.s.todos.push(todo);
  let submitted: any;
  const ctx = {on:()=>{}, workingDirectory:{set:async()=>root}, agents:{get:()=>({model:{select(){}},ctx:{tools:{restrict:()=>{},guard:()=>{}}}})},
    attachments:{saveImages:async (images:any[])=>images.map(image=>{assert.deepEqual(image.data,png);return {attachmentId:"sha256:fixture",mediaType:image.mediaType};})},
    llm:{resolveCallConfig:async()=>({provider:"test",model:"test-model"}),resolveModelInfo:async()=>({inputModalities:["text","image"]})},
    sessionController:{create:async()=>({sessionId:"handoff-session"}),agents:{},prompt:async (request:any)=>{submitted=request;}}};
  const dsh = new DshHost(ctx,root,resolve("."));
  host.start = dsh.start.bind(dsh);
  w.files.download = async () => {};
  w.files.preview = async () => ({bytes:png,mime:"image/png"});
  await w.controller.advance();
  assert.ok(submitted, "must create an investigation");
  assert.equal(submitted.content.filter((b:any)=>b.type==="image").length,1,"original image must reach worker, not only its summary");
  const text = submitted.content.filter((b:any)=>b.type==="text").map((b:any)=>b.text).join("\n");
  assert.match(text,/## 问题与目标/);
  assert.doesNotMatch(text,/AMR_RESULT|sourceQuestions|questionItems/);
  const reportRequestId = async () => JSON.parse(await readFile(join(root, "investigation-context", "handoff-session.json"), "utf8")).reportRequestId;
  assert.equal(await reportRequestId(), submitted.requestId);
  assert.match(text,/红框中 binGroupCode 为空/);
  assert.match(text,/handoff-image/);
  assert.doesNotMatch(text,/internal-routing-marker|internal-review-marker|"inputKey"|"projectMatches"/);
  Object.assign(todo,{autoAdvance:true,followupAction:"test"});
  host.observe=async()=>({state:"done",result:"AMR_RESULT\n"+JSON.stringify({status:"ready",summary:"原图与代码核对完成",questions:[],nextStep:"执行验证",evidence:["src/example.ts:1"],checks:[]})});
  await w.monitor();
  submitted=undefined;
  await w.controller.advance();
  assert.ok(submitted,"execution must also receive a prepared handoff");
  assert.equal(submitted.content.filter((b:any)=>b.type==="image").length,1);
  assert.match(submitted.content[0].text,/原图与代码核对完成/);
  assert.doesNotMatch(submitted.content[0].text,/AMR_RESULT|sourceQuestions|questionItems/);
  assert.equal(await reportRequestId(), submitted.requestId);
});


test("investigation handoff refuses incomplete image evidence and respects cancellation", async t => {
  const { workerHandoff } = await import("../src/worker-handoff.js");
  const { w, local, p } = await fixture(t);
  const m=imageMessage("handoff-failure");w.s.messages.push(m);
  const todo={...draft(m),id:"handoff",controllerId:p.id,projectId:p.id,target:local.target,state:"pending" as const,createdAt:Date.now(),chatId:m.chatId,senderId:m.senderId,senderName:m.senderName};
  w.files.download=async()=>{throw Error("下载失败");};
  await assert.rejects(workerHandoff(w,todo,local),/下载失败/);
  w.files.download=async()=>{};
  w.files.preview=async()=>{throw Error("损坏的图片");};
  await assert.rejects(workerHandoff(w,todo,local),/损坏的图片/);
  w.files.download=async()=>{w.s.paused=true;};
  await assert.rejects(workerHandoff(w,todo,local),/取消/);
  w.s.paused=false;
  w.files.download=async()=>{w.s.account=undefined;};
  await assert.rejects(workerHandoff(w,todo,local),/取消/);
  w.s.account={username:"owner",network:"blue"};w.files.download=async()=>{};
  w.files.preview=async()=>({bytes:png,mime:"image/png"});
  const images=Array.from({length:9},(_,i)=>imageMessage("limit-"+i));w.s.messages.push(...images);
  await assert.rejects(workerHandoff(w,{...todo,messageIds:images.map(m=>m.id)},local),/读取额度/);
  await assert.rejects(workerHandoff(w,{...todo,messageIds:["missing-source"]},local),/来源消息.*缺失/);
  const text=message("text-only-handoff");w.s.messages.push(text);
  const handoff=await workerHandoff(w,{...todo,messageIds:[text.id]},local);
  assert.deepEqual(handoff.images,[]);assert.match(handoff.prompt,/请测试设备重连/);
});

test("worker image admission fails before session creation for unsupported models or corrupt attachments", async t => {
  const {root,local}=await fixture(t);
  let imagesSupported=false,created=0;
  const ctx={on:()=>{},llm:{resolveModelInfo:async()=>({inputModalities:imagesSupported?["image"]:["text"]})},
    attachments:{saveImages:async()=>{throw Error("图片解码失败");}},sessionController:{create:async()=>{created++;throw Error("must not create");}}};
  const host=new DshHost(ctx,root,resolve("."));
  const start=(images:any[])=>host.start(local.target,local.assistant,"brief","request",async()=>{},false,true,"standard",images);
  const image={bytes:png,mime:"image/png",name:"fixture.png",sourceId:"image-source"};
  await assert.rejects(start([image]),/目标项目模型未声明读图能力/);
  imagesSupported=true;
  await assert.rejects(start([image]),/图片解码失败/);
  await assert.rejects(start(Array(9).fill(image)),/读取额度/);
  await assert.rejects(start([{...image,bytes:Buffer.alloc(10*1024*1024+1)}]),/读取额度/);
  assert.equal(created,0);
});

test("automatic answers use assistant label, independently verified originals, and never duplicate sends", async t=>{
  const {w,host,cli}=await fixture(t);
  const m=imageMessage("http-image");m.attachment!.reading={state:"read",detail:"400 HTTP request sent to HTTPS port",attemptedAt:Date.now()};w.s.messages.push(m);
  const sends:string[][]=[];cli.call=async args=>{sends.push(args);return {errcode:0};};
  w.files.preview=async()=>({bytes:png,mime:"image/png"});
  let verified=0;
  host.verifyReply=async(_a,input,images)=>{verified++;assert.equal(images.length,1);assert.deepEqual(images[0]!.bytes,png);assert.match(input,/http-image/);return {confidence:.999,supported:true,lowRisk:true,alreadyAnswered:false,waitRequested:false,recipientClear:true,reason:"原图明确提示协议不匹配"};};
  host.control=async()=>({...empty(),automaticReply:{messageIds:[m.id],text:"请使用 HTTPS，当前报错是访问协议不匹配。",confidence:.999,claims:[{text:"协议不匹配",sourceIds:[m.id]}]}});
  await w.controller.run();
  assert.equal(verified,1);assert.equal(sends.length,1);assert.equal(w.s.todos.length,0);
  assert.match(sends[0]![sends[0]!.indexOf("--content")+1]!,/^【工作台助理】\n/);
  await w.monitor();await w.monitor();assert.equal(sends.length,1);assert.equal(w.s.replies[0]!.state,"sent");
});

for(const mode of ["low","answered","wait","unsafe","race","disabled","timeout"] as const)test(`automatic reply ${mode} never sends unsupported or stale content`,async t=>{
  const {w,host,cli}=await fixture(t);const m=message("reply-"+mode);w.s.messages.push(m);
  let sends=0;cli.call=async()=>{sends++;if(mode==="timeout")throw Error("timeout");return {errcode:0};};
  host.verifyReply=async()=>{if(mode==="disabled")w.controller.project!.controller!.autoProgress="off";if(mode==="race")w.s.messages.push({...message("new-human-answer"),own:true,text:"已解决"});return {confidence:mode==="low"?.9:1,supported:true,lowRisk:mode!=="unsafe",alreadyAnswered:mode==="answered",waitRequested:mode==="wait",recipientClear:true,reason:"复核结果"};};
  host.control=async()=>({...empty(),automaticReply:{messageIds:[m.id],text:"请检查协议",confidence:1,claims:[{text:"协议",sourceIds:[m.id]}]}});
  if(mode==="race"||mode==="disabled")await assert.rejects(w.controller.run(),/变化/);else await w.controller.run();
  assert.equal(sends,mode==="timeout"?1:0);
  if(mode==="low"){assert.equal(w.s.todos.length,0);assert.equal(w.s.replies[0]?.state,"draft");assert.ok(w.s.replies[0]?.recommendation);}
  if(mode==="unsafe")assert.equal(w.s.todos.length,1,"unsupported content becomes evidence work");
  if(mode==="answered"||mode==="wait")assert.equal(w.s.todos.length,0);
  if(mode==="timeout"){assert.equal(w.s.replies[0]!.state,"unknown");await w.monitor();assert.equal(sends,1);}
});

test("running investigation absorbs single-depth null reply and rejects its stale report",async t=>{
  const {w,host,p,local,starts}=await fixture(t);const m=message("single-depth-image");w.s.messages.push(m);
  host.control=async()=>({...empty(),items:[{...draft(m),projectMatches:[{projectId:local.id,score:.99,reason:"职责匹配",messageIds:[m.id]}],acceptance:["单深位为 null"]}]});
  askFor(host,()=>[{kind:"project",id:local.id}]);await w.controller.run();const todo=w.s.todos[0]!;assert.equal(todo.state,"running");
  const reply={...message("single-depth-answer"),text:"单深位 binGroupCode 需要 JSON null",time:Date.now()+1000};w.s.messages.push(reply);
  host.control=async()=>({...empty(),items:[{...draft(reply),todoId:todo.id,detail:reply.text,questions:[],acceptance:["单深位为 null"]}]});askFor(host,()=>[{kind:"todo",id:todo.id}]);p.controller!.lastFinishedAt=0;
  await w.controller.run();assert.equal(w.s.todos.length,1);assert.equal(todo.state,"running");assert.ok(todo.messageIds.includes(reply.id));
  host.observe=async()=>({state:"done",result:"AMR_RESULT\n"+JSON.stringify({status:"needs_info",summary:"旧调查",questions:["单深还是双深？"],sourceQuestions:["单深还是双深？"],nextStep:"等待",evidence:["代码"],checks:[]})});
  await w.monitor();assert.equal(todo.state,"pending");assert.deepEqual(todo.questions,[]);assert.equal(w.s.replies.length,0);
  await w.controller.advance();assert.equal(starts.length,2);assert.match(starts[1]!.prompt,/JSON null/);
});

test("stable question IDs permit polite wording and malformed legacy reports get one repair",async t=>{
  const {w,host,local}=await fixture(t);const m=message("repair-source");w.s.messages.push(m);
  host.control=async()=>({...empty(),items:[{...draft(m),projectMatches:[{projectId:local.id,score:1,reason:"职责",messageIds:[m.id]}]}]});askFor(host,()=>[{kind:"project",id:local.id}]);await w.controller.run();
  const todo=w.s.todos[0]!,report={status:"needs_info",summary:"需补充",questions:["设备型号？"],sourceQuestions:["麻烦确认设备型号？"],nextStep:"等待",evidence:["代码"],checks:[]};
  host.observe=async()=>({state:"done",result:"AMR_RESULT\n"+JSON.stringify(report)});await w.monitor();assert.equal(todo.progression?.errorKind,"report");
  let repairs=0;host.repairReport=async()=>{repairs++;return "AMR_RESULT\n"+JSON.stringify({...report,sourceQuestions:["设备型号？"],questionItems:[{id:"device-model",text:"设备型号？",sourceText:"麻烦确认设备型号？"}]});};
  const {repairProgressionReport}=await import("../src/controller-followup.js");
  await repairProgressionReport(w,todo,w.controllerSignal);await repairProgressionReport(w,todo,w.controllerSignal);
  assert.equal(repairs,1);assert.equal(todo.progression?.phase,"waiting");assert.equal(todo.questionItems?.[0]?.id,"device-model");assert.match(w.s.replies[0]!.text,/麻烦确认设备型号/);
});

test("Work extracts a plain Codex reply once and keeps the original investigation evidence", async t => {
  const {w, host, local} = await fixture(t);
  local.harness = "codex";
  const m = message("plain-codex");
  w.s.messages.push(m);
  host.control = async () => ({...empty(),items:[{...draft(m),action:"change",acceptance:["测试通过"],projectMatches:[{projectId:local.id,score:1,reason:"职责",messageIds:[m.id]}]}]});
  askFor(host,()=>[{kind:"project",id:local.id}]);
  await w.controller.run();
  const raw = "调查完成，在 src/input.ts 找到原因。";
  host.observe = async () => ({state:"done",result:raw});
  let calls = 0;
  host.extractReport = async (_assistant, text, acceptance) => {
    assert.equal(text, raw);
    assert.deepEqual(acceptance, ["测试通过"]);
    calls++;
    return "AMR_RESULT\n" + JSON.stringify({status:"ready",summary:"调查完成",questions:[],nextStep:"修复",evidence:["src/input.ts"],checks:[]});
  };
  await w.observeRuns(); await w.observeRuns();
  const todo = w.s.todos[0]!, run = w.s.runs.find(r=>r.id===todo.runId)!;
  assert.equal(calls, 1); assert.equal(run.result, raw); assert.equal(todo.progression?.phase, "ready");
  assert.deepEqual(todo.progression.evidence, ["src/input.ts"]);
});

test("default high-match implementation delivers an MR for review and keeps the todo open",async t=>{
  const {w,host,local}=await fixture(t);const m=message("automatic-code");w.s.messages.push(m);
  host.control=async()=>({...empty(),items:[{...draft(m),action:"change",acceptance:["单深位为 null"],projectMatches:[{projectId:local.id,score:1,reason:"职责",messageIds:[m.id]}]}]});askFor(host,()=>[{kind:"project",id:local.id}]);await w.controller.run();const todo=w.s.todos[0]!;
  host.observe=async()=>({state:"done",result:"AMR_RESULT\n"+JSON.stringify({status:"ready",summary:"定位完成",questions:[],nextStep:"修改",evidence:["src/input.ts"],checks:[]})});
  await w.monitor();await w.controller.advance();assert.equal(todo.progression?.phase,"executing");assert.match(w.s.runs[0]!.delivery!.branch,/^codex\/work-/);
  host.observe=async()=>({state:"done",result:"AMR_RESULT\n"+JSON.stringify({status:"completed",summary:"完成",questions:[],nextStep:"提交",evidence:["test passed"],checks:[{criterion:"单深位为 null",passed:true,evidence:"tests pass"}]})});
  await w.observeRuns();assert.equal(todo.state,"pending");await w.completeDeliveries();assert.equal(todo.state,"tracking");assert.match(todo.pullRequest!.url,/merge_requests/);assert.equal(todo.pullRequest!.targetBranch,"develop");
  assert.match(todo.progression!.nextStep!,/MR 待审查/);
});

test("lifecycle consumes replies received before source questions are sent and continues the same todo",async t=>{
  const {w,host,p,local}=await fixture(t);const m=message("late-source");w.s.messages.push(m);
  host.control=async()=>({...empty(),items:[{...draft(m),projectMatches:[{projectId:local.id,score:1,reason:"职责",messageIds:[m.id]}]}]});askFor(host,()=>[{kind:"project",id:local.id}]);await w.controller.run();const todo=w.s.todos[0]!;
  const reply={...message("late-null"),text:"单深位，两个字段都应该为 JSON null",time:Date.now(),seq:2};w.s.messages.push(reply);
  host.observe=async()=>({state:"done",result:"AMR_RESULT\n"+JSON.stringify({status:"needs_info",summary:"需确认",questions:["单深还是双深？"],sourceQuestions:["单深还是双深？"],nextStep:"等待",evidence:["代码"],checks:[]})});
  await w.monitor();assert.ok(w.s.replies.every(r=>r.state==="draft"));
  reconcileLifecycle(w.s,p,t=>w.isTodoBlocked(t));const event=nextLifecycleEvent(p)!;
  host.control=async(_a,prompt)=>{const input=JSON.parse(prompt);assert.ok(input.history.some((m:Message)=>m.id===reply.id));return {...empty(),lifecycleReview:{todoId:todo.id,summary:"问题已回答",nextStep:"定位生成逻辑",needsAttention:false,followup:{kind:"investigate",messageIds:[reply.id],detail:reply.text,questions:[]}}};};
  await w.controller.run(undefined,undefined,undefined,event);
  assert.equal(todo.detail,reply.text);assert.deepEqual(todo.questions,[]);assert.equal(todo.state,"pending");assert.equal(w.s.todos.length,1);
});

test("worker delivery guard persists and refuses Git publishing or writes outside its work copy",async t=>{
  const {root,local}=await fixture(t);const handlers=new Map<string,any>();let guard:any;let allowed:string[]=[];
  const agent={model:{select(){},current:()=>({provider:"test",model:"test"})},id:"delivery-worker",session:{},ctx:{tools:{restrict:({allow}:any)=>{allowed=allow;},guard:(fn:any)=>{guard=fn;}}}};
  const ctx={workingDirectory:{set:async()=>root,ensure:async()=>root},on:(name:string,fn:any)=>handlers.set(name,fn),agents:{get:()=>agent},tokenMeter:{...tokenMeter,measure:()=>({totalTokens:10})},
    llm:{resolveCallConfig:async()=>({provider:"test",model:"test"}),resolveModelInfo:async()=>({context:{contextWindow:100000}})},
    sessionController:{create:async()=>({sessionId:agent.id}),prompt:async()=>{},agents:{}}};
  const evidence=resolve(root,"../private-evidence.json");
  const host=new DshHost(ctx,root,resolve("."));await host.start(local.target,local.assistant,"work","request",async()=>{},false,false,"standard",[],{path:root,branch:"codex/work-fixture",evidenceFiles:[evidence]});
  assert.ok(allowed.includes("bash"));assert.match(guard({name:"bash",arguments:{command:"git push origin main"}}),/禁止/);assert.match(guard({name:"write",arguments:{path:"../outside.ts"}}),/工作副本/);
  assert.equal(guard({name:"bash",arguments:{command:"pnpm test"}}),undefined);
  assert.equal(guard({name:"read",arguments:{path:evidence}}),undefined);
  assert.equal(guard({name:"read",arguments:{file_path:evidence}}),undefined);
  assert.match(guard({name:"write",arguments:{path:evidence}}),/工作副本/);
  assert.match(guard({name:"read",arguments:{path:evidence+".other"}}),/工作副本/);
  new DshHost(ctx,root,resolve("."));guard=undefined;
  await handlers.get("agent/pre-step")({agent,signal:new AbortController().signal},async()=>({kind:"enter",messages:[]}));
  assert.match(guard({name:"bash",arguments:{command:"glab mr merge"}}),/禁止/);
  assert.equal(guard({name:"read",arguments:{path:evidence}}),undefined);
  assert.match(guard({name:"write",arguments:{path:evidence}}),/工作副本/);
});


for(const mode of ["evidence","unread","disabled","removed","failure"] as const)test(`code publication ${mode} stops and preserves current requirements`,async t=>{
  const {w,host,local,p}=await fixture(t);const m=message("publication-"+mode);w.s.messages.push(m);
  host.control=async()=>({...empty(),items:[{...draft(m),action:"change",acceptance:["单深位为 null"],projectMatches:[{projectId:local.id,score:1,reason:"职责",messageIds:[m.id]}]}]});askFor(host,()=>[{kind:"project",id:local.id}]);await w.controller.run();const todo=w.s.todos[0]!;
  host.observe=async()=>({state:"done",result:"AMR_RESULT\n"+JSON.stringify({status:"ready",summary:"定位完成",questions:[],nextStep:"修改",evidence:["src/input.ts"],checks:[]})});
  await w.monitor();await w.controller.advance();
  host.observe=async()=>({state:"done",result:"AMR_RESULT\n"+JSON.stringify({status:"completed",summary:"完成",questions:[],nextStep:"提交",evidence:["test passed"],checks:[{criterion:"单深位为 null",passed:true,evidence:"tests pass"}]})});
  await w.observeRuns();
  let published=false;
  const publish=w.delivery.publish;
  w.delivery.publish=async(d,t,persist)=>{
    if(mode==="evidence"){todo.detail="增加双深位回归";todo.state="pending";todo.progression!.evidencePending=true;}
    if(mode==="unread")w.s.messages.push({...message("unread-before-pr"),seq:2,time:Date.now()+1000,text:"还需要保留双深位行为"});
    if(mode==="disabled")p.controller!.enabled=false;
    if(mode==="removed")w.s.projects=w.s.projects.filter(project=>project.id!==local.id);
    if(mode==="failure")throw new Error("validation failed");
    await persist();published=true;return publish(d,t,persist);
  };
  await w.completeDeliveries();assert.equal(published,false);assert.equal(todo.pullRequest,undefined);
  assert.equal(todo.state,["evidence","unread"].includes(mode)?"pending":"failed");
  if(mode==="evidence"){assert.equal(todo.detail,"增加双深位回归");assert.equal(todo.progression?.errorKind,undefined);}
});

test("source clarification does not repeat a question when an already asked set shrinks",async t=>{
  const {w,todo}=await clarificationFixture(t);
  const reply=w.s.replies[0]!;reply.state="sent";
  reply.clarification!.questions.push("固件版本？");reply.clarification!.questionIds!.push("firmware");
  todo.questions=["请问固件版本是什么？"];todo.sourceQuestions=["请问固件版本是什么？"];
  todo.questionItems=[{id:"firmware",text:"请问固件版本是什么？",sourceText:"麻烦提供固件版本"}];
  const {queueSourceClarification}=await import("../src/source-clarification.js");
  queueSourceClarification(w,todo,w.s.runs.find(r=>r.id===todo.runId)!);
  assert.equal(w.s.replies.length,1);
});

test("mature recipient confirmation gets a focused review before an older unrelated event and reads the entire later chat", async t => {
  const { w, p, host } = await fixture(t);
  const now = Date.now(), then = now - 9 * 86400000;
  const other = addLifecycleTodo(w,p,"ordinary");
  const todo = addLifecycleTodo(w,p,"package");
  const source = w.s.messages.find(m=>m.id===todo.messageIds[0])!;
  Object.assign(source,{time:then,seq:20,text:"安装包在哪里？"});
  const owner = {...source,id:"owner-delivery",seq:21,time:then+1000,own:true,senderId:"owner",text:"云盘试试呢"};
  const ack = {...source,id:"received",seq:22,time:then+2000,text:"6 可以了"};
  todo.messageIds.push(owner.id,ack.id);
  w.s.messages.push(owner,ack,...Array.from({length:40},(_,i)=>({...source,id:"later-"+i,seq:23+i,time:then+(4+i)*60000,text:"新话题 "+i})));
  w.s.lastSync=now;
  host.control=async()=>{throw Error("full review connection reset");};
  host.reviewClosure=async(_assistant, input)=>{
    assert.equal(JSON.parse(input).messages.at(-1)[0],62);
    return {decision:"close",reason:"本人已交付，原发起人确认可以了，后续为其他话题",resolutionSeq:21,confirmationSeq:22};
  };
  reconcileLifecycle(w.s,p,()=>false);
  const state=lifecycleState(p);
  state.pending[other.id]!.createdAt=then-1000; state.pending[other.id]!.nextAttemptAt=then-1000;
  const event=nextLifecycleEvent(p)!; assert.equal(event.todoId,todo.id);
  await w.controller.run(undefined,undefined,undefined,event);
  assert.equal(todo.state,"closed"); assert.deepEqual(todo.closure?.messageIds,[owner.id,ack.id]);
  assert.equal(other.state,"pending");
});

test("priority retries share turns with untried candidates and ordinary work", async t => {
  const {p}=await fixture(t), state=lifecycleState(p), now=Date.now();
  for (const [id,priority,attempts] of [["retry",3,8],["fresh",2,0],["normal",0,0]] as const) {
    state.pending[id]={id,todoId:id,kind:"review_due",createdAt:now,version:id,closurePriority:priority,attempts,closureAttempts:attempts,nextAttemptAt:now};
  }
  assert.equal(nextLifecycleEvent(p,now)?.todoId,"fresh");
  state.priorityTurns=3; assert.equal(nextLifecycleEvent(p,now)?.todoId,"normal");
  state.priorityTurns=0; state.pending.fresh!.nextAttemptAt=now+1000;
  assert.equal(nextLifecycleEvent(p,now)?.todoId,"retry");
});

test("closure review corrects invalid confirmations once and rejects evidence that changes during the call", async t => {
  for (const concurrent of [false,true]) {
    const { w,p,host,todo,resolution,review }=await closureFixture(t);
    const ack={...message("ack"),seq:3,time:resolution.time+1000,senderId:"unrelated",text:"可以了"};
    w.s.messages.push(ack);
    let attempts=0;
    host.reviewClosure=async(_a,prompt)=>{
      attempts++;
      if(attempts===2) assert.match(JSON.parse(prompt).validationFeedback,/原发起人/);
      if (concurrent) w.s.messages.push({...ack,id:"recurrence",seq:4,senderId:todo.senderId,text:"又坏了"});
      return {decision:"close",reason:"回执",resolutionSeq:2,confirmationSeq:3};
    };
    host.control=async(_a,json)=>lifecycleResult(JSON.parse(json));
    if (concurrent) await assert.rejects(review(),/变化|过期/);
    else await review();
    assert.equal(todo.state,"pending"); assert.equal(attempts,concurrent?1:2);
    assert.equal(lifecycleState(p).completed.length,concurrent?0:1);
  }
});

test("a priority hint does not close a disputed task or suppress its ordinary review", async t => {
  const {w,p,host,todo,review}=await closureFixture(t);
  todo.progression={phase:"review",inputKey:"new-result",evidence:["调查回执：仍有复现"]};
  w.s.runs.push({id:"failed-check",state:"failed",todoIds:[todo.id],target:todo.target,createdAt:Date.now(),requestId:"req",error:"仍有复现"});
  host.reviewClosure=async(_a,prompt)=>{
    const input=JSON.parse(prompt);
    assert.deepEqual(input.todo.progression.evidence,["调查回执：仍有复现"]);
    assert.equal(input.workHistory[0].error,"仍有复现");
    return {decision:"continue",reason:"后续报告同一问题复现"};
  };
  host.control=async(_a,json)=>lifecycleResult(JSON.parse(json));
  await review();
  assert.equal(todo.state,"pending"); assert.equal(w.s.todos[0]!.review?.needsAttention,true);
  assert.equal(lifecycleState(p).completed.length,1);
});

test("the focused review reads later screenshots and keeps a task open on unreadable evidence", async t => {
  for (const readable of [true,false]) {
    const {w,host,todo,resolution,review}=await closureFixture(t);
    const screenshot={...imageMessage("later-image"), seq:120, time:resolution.time+1000};
    w.s.messages.push(screenshot);
    w.files.download=async()=>{};
    w.files.preview=async()=>({bytes:png,mime:"image/png"});
    host.readImage=async()=>readable ? {state:"read",detail:"新话题的截图"} : {state:"recognition_failed",detail:"内容无法辨认"};
    let calls=0;
    host.reviewClosure=async(_a,input)=>{
      calls++; assert.match(input,/新话题的截图/);
      return {decision:"close",reason:"解决后只有其他话题",resolutionSeq:2};
    };
    host.control=async(_a,prompt)=>lifecycleResult(JSON.parse(prompt));
    await review();
    assert.equal(calls,readable ? 1 : 0);
    assert.equal(todo.state,readable ? "closed" : "pending");
    assert.equal(screenshot.attachment?.reading?.state,readable ? "read" : "recognition_failed");
  }
});

test("adding a local project summarizes during a busy inbox and reviews existing work without dispatch", async t => {
  const {w, host, root, p, starts} = await fixture(t);
  const m = message("catalog-source");
  w.s.messages.push(m);
  const todo: import("../src/types.js").Todo = {...draft(m), id: "backlog", controllerId: p.id, projectId: p.id,
    chatId: m.chatId, senderId: m.senderId, senderName: m.senderName, target: p.target, state: "pending", createdAt: Date.now()-100};
  w.s.todos.push(todo, {...todo, id:"paused", autoAdvance:false}, {...todo, id:"done", state:"done"}, {...todo, id:"closed", state:"closed"});
  await writeFile(join(root,"README.md"),"设备接入测试，负责验证断线重连");
  const projectId = randomUUID();
  const target = {kind:"local" as const, workspaceId:"added", path:root, name:"新增设备项目"};
  host.projects = async () => [{id:"added", path:root, name:target.name}];
  const started = deferred(), release = deferred();
  let describes = 0, reviews = 0;
  host.describeProject = async () => {
    describes++; started.resolve(); await release.promise;
    return {summary:"设备接入", responsibilities:["断线重连"], keywords:["设备"]};
  };
  host.assessProjectCatalog = async (_assistant, data) => {
    reviews++;
    assert.deepEqual(data.todos.map((row:any) => row.todoId), [todo.id]);
    assert.ok(data.projects.some((row:any) => row.description.includes("断线重连")));
    return {reviews:[{todoId:todo.id, matches:[{projectId, score:.96, reason:"重连测试属于此项目", messageIds:[m.id]}]}]};
  };
  const created = await w.createProject({id:projectId, target, chatIds:[], provider:"test", model:"test-model"});
  await started.promise;
  const work = w.controller.refreshCatalog();
  release.resolve();
  await work;
  assert.deepEqual(created.profile?.understanding?.responsibilities, ["断线重连"]);
  assert.equal(todo.catalogReview?.matches[0]?.score, .96);
  assert.equal(todo.recommendedProjectId, projectId);
  assert.equal(todo.projectId, p.id);
  assert.equal(todo.projectMatches, undefined);
  assert.equal(starts.length, 0);
  await w.controller.refreshCatalog();
  assert.equal(describes, 1); assert.equal(reviews, 1);
  assert.ok(w.s.todos.slice(1).every(t => !t.catalogReview));
  p.controller!.autoProgress = "off";
  await w.setTodoAutoProgress([todo.id], true);
  assert.deepEqual(todo.projectMatches, todo.catalogReview?.matches);
  delete todo.projectMatches;
  delete todo.autoAdvance;

  todo.title = "新的测试要求";
  host.assessProjectCatalog = async () => ({reviews:[{todoId:todo.id, matches:[{projectId, score:1, reason:"错误引用", messageIds:["foreign"]}]}]});
  await w.controller.refreshCatalog();
  assert.equal(todo.catalogRetry?.attempts, 1);
  assert.equal(todo.catalogReview?.matches[0]?.score, .96);
  delete todo.catalogRetry;
  host.assessProjectCatalog = async () => {
    todo.autoAdvance = false;
    return {reviews:[{todoId:todo.id, matches:[]}]};
  };
  await w.controller.refreshCatalog();
  assert.equal(todo.catalogReview?.matches[0]?.score, .96);
});

test("unrouted requests arriving after a project profile can receive one evidence-based recommendation without dispatch", async t => {
  const {w, p, host, root, starts} = await fixture(t);
  const target = {kind:"local" as const, workspaceId:"catalog", path:root, name:"载具接口"};
  await writeFile(join(root,"README.md"),"项目负责载具绑定接口与字段约定");
  host.projects = async () => [{id:target.workspaceId, path:root, name:target.name}];
  host.describeProject = async () => ({summary:"载具接口", responsibilities:["载具绑定"], keywords:["字段"]});
  const project = await w.createProject({id:randomUUID(), target, chatIds:[], provider:"test", model:"test-model"});
  await w.controller.refreshCatalog();
  assert.ok(project.profile?.understanding);
  const fresh = addLifecycleTodo(w,p,"unassigned"), selected = addLifecycleTodo(w,p,"already-routed");
  fresh.createdAt = selected.createdAt = project.profile!.updatedAt + 1;
  selected.recommendedProjectId = project.id;
  let assessments = 0;
  host.assessProjectCatalog = async (_assistant, input) => {
    assessments++;
    assert.deepEqual(input.todos.map(row => row.todoId), [fresh.id]);
    return {reviews:[{todoId:fresh.id, matches:[{projectId:project.id, score:.97, reason:"来源与项目职责相符", messageIds:fresh.messageIds}]}]};
  };
  await w.controller.refreshCatalog();
  await w.controller.refreshCatalog();
  assert.equal(assessments,1);
  assert.equal(fresh.recommendedProjectId,project.id);
  assert.equal(fresh.projectId,p.id); assert.equal(fresh.projectMatches,undefined);
  assert.equal(selected.catalogReview,undefined); assert.equal(starts.length,0);
});

test("catalog scores expand only references within the original batch and todo", async t => {
  const { root, p } = await fixture(t);
  const dsh = new DshHost({on:()=>{}} as any, root, resolve("."));
  const input = {projects:[{projectId:randomUUID(),name:"测试",description:"重连",sources:["README.md"]}],
    todos:[{todoId:"persistent-todo",title:"验证重连",detail:"设备断线",action:"test",sources:[{id:"persistent-message",text:"断线后测试重连"}]}]};
  let source = 0;
  (dsh as any).modelJson = async (_assistant:unknown, content:{text:string}[]) => {
    assert.ok(!content[0]!.text.includes("persistent-"));
    return {reviews:[{todo:0,matches:[{project:0,score:.95,reason:"职责要求断线重连",sources:[source]}]}]};
  };
  const score = await dsh.assessProjectCatalog(p.assistant, input, new AbortController().signal);
  assert.equal(score.reviews[0]?.todoId, "persistent-todo");
  assert.deepEqual(score.reviews[0]?.matches[0]?.messageIds, ["persistent-message"]);
  source = 1;
  await assert.rejects(dsh.assessProjectCatalog(p.assistant,input,new AbortController().signal), /未读取/);
});

test("repository evidence wakes a failed investigation before its due date and resumes the same todo once", async t => {
  const {w, p, host, local, starts} = await fixture(t);
  const todo = addLifecycleTodo(w,p,"cross-host");
  todo.state = "failed"; todo.projectId = local.id; todo.target = local.target;
  todo.confirmedProject = {id: local.id, action: todo.action};
  todo.progression = {phase: "review", inputKey: "old", errorKind: "report"};
  todo.runId = "old-investigation";
  w.s.runs.push({id: todo.runId, projectId: local.id, target: local.target, todoIds: [todo.id], state: "done", createdAt: 1,
    progression: {phase: "investigate", inputKey: "old", reason: "已匹配", score: 1}, requestId: "original"});
  const {finishLifecycle, lifecycleVersion} = await import("../src/controller-lifecycle.js");
  reconcileLifecycle(w.s,p,()=>false);
  const original = nextLifecycleEvent(p)!;
  finishLifecycle(w.s,p,todo,original,Date.now()+86400000);
  const commit = {id:"origin:0123456789abcdef", summary:"Excel 草稿重导修复"};
  local.activity = {checkedAt:Date.now(), sources:{remote:[commit],deployments:[]}, unavailable:[]};
  reconcileLifecycle(w.s,p,()=>false);
  const updated = nextLifecycleEvent(p)!;
  assert.notEqual(updated.id,original.id);
  assert.equal(updated.investigationPriority,true);
  local.activity.checkedAt++;
  assert.equal(lifecycleVersion(w.s,todo).version,updated.version);
  host.control = async (_a,prompt) => {
    const input=JSON.parse(prompt);
    assert.deepEqual(input.projectActivities[local.id].sources.remote,[commit]);
    return {...lifecycleResult(input),lifecycleReview:{todoId:todo.id,summary:"已提交修复，尚缺验收",nextStep:"只读核对重导流程",needsAttention:false,
      followup:{kind:"investigate",messageIds:[],projectEvidenceIds:[commit.id]}}};
  };
  await w.controller.run(undefined,undefined,undefined,updated);
  assert.equal(todo.state,"pending");
  assert.deepEqual(todo.projectFindings?.evidence,[commit]);
  await w.controller.advance(); await w.controller.advance();
  assert.equal(starts.length,1);
  assert.equal(w.s.runs.length,2);
  assert.equal(w.s.runs[0]!.progression?.phase,"investigate");
  assert.match(starts[0]!.prompt,/origin:0123456789abcdef/);
  // A repeated citation after another malformed report cannot restart the same work.
  const latest=w.s.runs[0]!; latest.state="done"; todo.state="failed"; todo.progression!.phase="review";
  const {applyFollowup}=await import("../src/controller-followup.js");
  applyFollowup(w,todo,{kind:"investigate",messageIds:[],projectEvidenceIds:[commit.id]},[]);
  assert.equal(todo.state,"failed");
  assert.throws(()=>applyFollowup(w,todo,{kind:"investigate",messageIds:[],projectEvidenceIds:["other-project"]},[]),/不可用/);
  assert.equal(w.s.todos.length,1);
  const {canResumeInvestigation}=await import("../src/todo-tracking.js");
  latest.state="unknown";
  assert.equal(canResumeInvestigation(todo,w.s.runs),false);
  await w.setTodoAutoProgress([todo.id],true); assert.equal(todo.state,"failed"); assert.equal(starts.length,1);
  latest.state="done"; latest.progression!.phase="execute";
  await w.setTodoAutoProgress([todo.id],true); assert.equal(todo.state,"failed"); assert.equal(starts.length,1);
  latest.progression!.phase="investigate";
  await w.setTodoAutoProgress([todo.id],true);
  assert.equal(starts.length,2); assert.equal(w.s.runs[0]!.progression?.phase,"investigate");
});

test("an existing ready investigation with open questions recovers to waiting and preserves the original receipt", async t=>{
  const {w,p,local}=await fixture(t);
  const todo=addLifecycleTodo(w,p,"legacy-excel");
  todo.projectId=local.id;todo.state="failed";todo.runId="legacy";
  todo.progression={phase:"review",inputKey:"legacy",nextStep:"仍有未解决的问题"};
  const report={status:"ready",summary:"已读草稿导入",nextStep:"等待需求确认",evidence:["draft.ts"],questions:["覆盖重导是否放弃草稿？"],checks:[]};
  const result="AMR_RESULT\n"+JSON.stringify(report);
  w.s.runs.push({id:"legacy",requestId:"legacy",createdAt:1,target:local.target,projectId:local.id,todoIds:[todo.id],state:"done",result,
    progression:{phase:"investigate",inputKey:"legacy",reason:"匹配",score:1},reportRepair:{state:"failed"}});
  const {repairProgressionReport}=await import("../src/controller-followup.js");
  await repairProgressionReport(w,todo,w.controllerSignal);
  assert.equal(todo.state,"pending"); assert.equal(todo.progression.phase,"waiting"); assert.deepEqual(todo.questions,report.questions);
  assert.equal(w.s.runs[0]!.result,result);
});

test("a saved clarification wakes an unchanged waiting project and includes the actual questions in its read-only handoff",async t=>{
  const {w,p,local,starts}=await fixture(t);
  const todo=addLifecycleTodo(w,p,"confirmed-answer");
  todo.projectId=local.id;todo.confirmedProject={id:local.id,action:todo.action};todo.target=local.target;
  todo.questions=["提交前只保存草稿？","删除草稿是否放弃差异？"];
  const {todoInputKey}=await import("../src/controller-progression.js");
  todo.progression={phase:"waiting",inputKey:"waiting",waitKey:todoInputKey(todo)};
  const {projectRoute}=await import("../src/project-http.js");
  await projectRoute(w,"controller/clarify",false,{id:todo.id,questions:todo.questions,answer:"两个都同意",requestId:randomUUID()});
  await w.controller.advance(); await w.controller.advance();
  assert.equal(starts.length,1);assert.equal(w.s.runs[0]?.progression?.phase,"investigate");
  assert.match(starts[0]!.prompt,/历史待确认事项/);assert.match(starts[0]!.prompt,/提交前只保存草稿/);assert.match(starts[0]!.prompt,/删除草稿是否放弃差异/);
  assert.match(starts[0]!.prompt,/用户回答：两个都同意/);
  assert.equal(todo.autoAdvance,undefined);
});

test("answering a rejected execution starts one read-only investigation and preserves the rejected receipt",async t=>{
  const {w,p,local,starts,host}=await fixture(t);
  const todo=addLifecycleTodo(w,p,"rejected-execution-answer");
  todo.state="failed";todo.action="change";todo.requestAction="investigate";
  todo.projectId=local.id;todo.target=local.target;todo.confirmedProject={id:local.id,action:todo.action};
  todo.runId="rejected-execution";todo.questions=["是否继续核对修复方案？"];
  todo.progression={phase:"review",inputKey:"rejected",errorKind:"execution",evidencePending:true};
  const rejected={id:todo.runId,projectId:local.id,todoIds:[todo.id],target:local.target,state:"failed" as const,
    createdAt:1,requestId:"rejected",error:"宿主未接收请求",progression:{phase:"execute" as const,inputKey:"rejected",score:1,reason:"matched"}};
  w.s.runs.push(rejected);
  const start=host.start;
  host.start=async(...args)=>{assert.equal(args[6],true,"recovery uses read-only tools");return start(...args);};
  const {projectRoute}=await import("../src/project-http.js");
  await projectRoute(w,"controller/clarify",false,{id:todo.id,questions:todo.questions,answer:"继续核对，在任务分支提供修复方案",requestId:randomUUID()});
  await w.controller.advance();await w.controller.advance();
  assert.equal(starts.length,1);assert.equal(w.s.runs[0]?.progression?.phase,"investigate");
  assert.equal(w.s.runs[0]?.delivery,undefined);assert.equal(rejected.state,"failed");
  assert.match(starts[0]!.prompt,/继续核对，在任务分支提供修复方案/);
  assert.equal(todo.action,"change");assert.equal(todo.requestAction,"investigate");
});

test("a lifecycle model returning coverage as an array receives the exact schema correction within the same event", async t=>{
  const {w,p,host}=await fixture(t);
  const todo=addLifecycleTodo(w,p,"review-shape");
  reconcileLifecycle(w.s,p,()=>false);
  let calls=0;
  host.control=async(_a,prompt,_signal,instructions)=>{
    calls++;const input=JSON.parse(prompt);
    assert.match(instructions!,/coverage 是以上八个固定键的对象/);
    if (calls===1) return {...lifecycleResult(input),coverage:[]} as unknown as ControllerResult;
    assert.match(input.validationFeedback[0],/coverage.*object/);
    return lifecycleResult(input);
  };
  await w.controller.run(undefined,undefined,undefined,nextLifecycleEvent(p)!);
  assert.equal(calls,2);assert.ok(todo.review?.checkedAt);
});

test("approved assessment continues on the same todo through code, tests and an unmerged request",async t=>{
  const {w,p,local,starts,host}=await fixture(t);
  const todo=addLifecycleTodo(w,p,"approved-implementation");
  todo.action="investigate"; todo.requestAction="investigate"; todo.acceptance=["评估草稿流程"];
  todo.state="done"; todo.projectId=local.id; todo.target=local.target;
  todo.answers=[{id:"owner-answer",at:1,text:"两个都同意",questions:["导入只生成草稿？","覆盖放弃差异？"]}];
  todo.progression={phase:"verified",inputKey:"assessed",autoProjectId:local.id};
  todo.runId="read-run";todo.questions=[];todo.needsClarification=false;
  w.s.runs.push({id:"read-run",requestId:"read-run",target:local.target,projectId:local.id,todoIds:[todo.id],createdAt:1,state:"done",
    progression:{phase:"investigate",inputKey:"assessed",score:1,reason:"用户批准两项设计"}});
  const {applyFollowup}=await import("../src/controller-followup.js");
  const decision={kind:"implement" as const,messageIds:todo.messageIds,approvalId:"owner-answer",implementationCriteria:["草稿可重导","提交时验证差异"]};
  reconcileLifecycle(w.s,p,()=>false);assert.equal(todo.state,"pending");
  assert.throws(()=>applyFollowup(w,todo,{...decision,approvalId:"wrong"},w.s.messages),/确认/);
  assert.throws(()=>applyFollowup(w,todo,{...decision,messageIds:[]},w.s.messages),/确认/);
  applyFollowup(w,todo,decision,w.s.messages);
  await w.controller.advance();assert.equal(starts.length,0,"wait for remote branch deduplication");
  local.activity={checkedAt:Date.now(),checkedRequestIds:[todo.id],requests:{},sources:{},unavailable:[]};
  await w.controller.advance();
  assert.equal(starts.length,1);assert.equal(todo.action,"change");assert.equal(todo.requestAction,"investigate");
  assert.equal(w.s.runs[0]?.progression?.phase,"execute");assert.equal(todo.implementation?.assessmentRunId,"read-run");
  const run=w.s.runs[0]!;
  host.observe=async()=>({state:"done",result:"AMR_RESULT\n"+JSON.stringify({status:"completed",summary:"代码测试通过",questions:[],nextStep:"审查",evidence:["tests passed"],
    checks:todo.acceptance!.map(criterion=>({criterion,passed:true,evidence:"test passed"}))})});
  await w.observeRuns();await w.completeDeliveries();
  assert.equal(todo.state,"tracking");assert.equal(todo.pullRequest?.branch,run.delivery?.branch);
  await w.controller.advance();assert.equal(starts.length,1);
});

test("lifecycle replies explain an owner's local fix with project and investigation evidence without another inbound message", async t => {
  const {w,host,cli,p,local}=await fixture(t);
  const request={...message("wiki-tuning"),text:"请确认自定义 kind 映射和字段权重，升级后告知"};w.s.messages.push(request);
  host.control=async()=>({...empty(),items:[{...draft(request,"wiki-tuning"),action:"answer"}]});
  await w.controller.run();const todo=w.s.todos[0]!;todo.projectId=local.id;
  local.activity={checkedAt:Date.now(),version:"wiki-v1",unavailable:[],sources:{local:[{id:"local:"+"a".repeat(40),summary:"实现 kind 映射与标题、描述加权；尚无部署回执"}]}};
  w.s.runs.push({id:"wiki-investigation",todoIds:[todo.id],projectId:local.id,target:local.target,state:"done",createdAt:Date.now(),requestId:"wiki-check",result:"已只读核对：flow/process/entry/domain 映射 page；字段权重 title A、description B、tags C、content D；部署尚未核实"});
  let sends=0,verified=0;
  cli.call=async()=>{sends++;return {errcode:0};};
  host.verifyReply=async(_a,prompt)=>{verified++;assert.match(prompt,/title A/);assert.match(prompt,/wiki-investigation/);assert.match(prompt,/尚无部署回执/);return {confidence:1,supported:true,lowRisk:true,alreadyAnswered:false,waitRequested:false,recipientClear:true,reason:"逐项有来源，未冒充上线"};};
  host.control=async()=>({...empty(),lifecycleReview:{todoId:todo.id,summary:"已修复，待上线复测",nextStep:"等待部署回执",needsAttention:false},automaticReply:{messageIds:[request.id],text:"已完成改动：自定义 kind 映射 page；已包含 title/description 加权。上线状态尚未核实。",confidence:1,claims:[{text:"映射及权重",sourceIds:["wiki-investigation","local:"+"a".repeat(40)]}]}});
  let event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  await w.controller.run(undefined,undefined,undefined,event);
  assert.equal(verified,1);assert.equal(sends,1);assert.equal(w.s.replies[0]!.state,"sent");assert.equal(w.s.todos.length,1);
  // A new review/event and different wording cannot repeat the same evidence update.
  todo.suggestion="等待复测";event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  await w.controller.run(undefined,undefined,undefined,event);await w.monitor();assert.equal(sends,1);
});

test("intake discovers a component's differently named repository and hands platform authority to its worker",async t=>{
  const {w,host,local,starts,root}=await fixture(t);
  local.name="TencentDB-Agent-Memory";
  if(local.target.kind!=="local")throw Error("local fixture required");
  local.target.path=root;host.projects=async()=>[{id:"local",name:local.name,path:root}];
  await writeFile(join(root,"README.md"),"team-wiki MCP 的 kind 分类、全文检索与字段权重");
  local.profile={available:true,summary:"team-wiki MCP 的 kind 分类、全文检索与字段权重",sources:["README.md"],fingerprint:"wiki",updatedAt:Date.now()};
  const m={...message("discover-wiki"),text:"请完善 team-wiki 的字段权重"};w.s.messages.push(m);
  let calls=0;
  host.control=async(_a,prompt)=>{
    const input=JSON.parse(prompt);calls++;
    assert.equal(input.authority.id,"controller-authority:v1");
    const project = input.projects.find((row:any) => row.id === local.id);
    if (calls === 1) {
      assert.match(project.preview, /team-wiki/);
      assert.equal(project.description, undefined);
      return {...empty(), coverage: {...empty().coverage!, projects: {status:"needs_clarification", reason:"缺少仓库归属", sourceIds:[]}},
        items:[{...draft(m), needsClarification:true, questions:["属于哪个仓库？"]}]};
    }
    if (!project.description) {
      assert.ok(input.retrieval.responses.some((row:any)=>row.request.kind==="search" && row.request.scope==="projects" && row.projectIds.includes(local.id)));
      return {...empty(),contextRequests:[{kind:"project",id:local.id}]};
    }
    assert.match(project.description, /team-wiki/);
    return {...empty(),items:[{...draft(m),action:"change",acceptance:["description 权重为 B"],projectMatches:[{projectId:local.id,score:1,reason:"项目职责包含 team-wiki",messageIds:[m.id]}]}]};
  };
  await w.controller.run();await w.controller.advance();
  assert.equal(w.s.todos.length,1);assert.equal(starts.length,1);
  assert.match(starts[0]!.prompt,/平台授权.*controller-authority:v1/);
  assert.match(starts[0]!.prompt,/无需向用户再索取代发授权/);
  assert.equal(w.s.todos[0]!.autoAdvance,undefined);
});

test("an unsuccessful project search can leave an ownership question open without assigning a worker", async t => {
  const {w, p, host, starts} = await fixture(t);
  const m = message("outside-catalog");
  w.s.messages.push(m);
  host.control = async (_a, json) => {
    const input = JSON.parse(json);
    if (!input.retrieval.responses.length) return {...empty(), contextRequests:[{kind:"search", scope:"projects", query:"unknown-component"}]};
    const receipt = input.retrieval.responses[0];
    assert.deepEqual(receipt.projectIds, []);
    return {...empty(), coverage:{...empty().coverage!, projects:{status:"needs_clarification", reason:"目录没有相关组件", sourceIds:[receipt.id]}},
      items:[{...draft(m), questions:["请补充此组件所属仓库"], needsClarification:true}]};
  };
  await w.controller.run();
  assert.equal(w.s.todos[0]?.projectId, p.id);
  assert.equal(w.s.todos[0]?.needsClarification, true);
  assert.equal(starts.length, 0);
});

test("reading an existing todo in a message turn loads its available linked project", async t => {
  const {w, host, local, p, root} = await fixture(t);
  if (local.target.kind !== "local") throw Error("expected local project");
  local.target.path = root;
  host.projects = async () => [{id:"local", name:local.name, path:root}];
  await writeFile(join(root, "README.md"), "用例库前后端");
  const todo = addLifecycleTodo(w, p, "linked-preview");
  todo.projectId = local.id;
  todo.target = local.target;
  todo.confirmedProject = {id:local.id, action:todo.action};
  const supplement = message("preview-details");
  w.s.messages.push(supplement);
  host.control = async (_a, prompt) => {
    const input = JSON.parse(prompt);
    if (!input.existingTodos.length) return {...empty(), contextRequests:[{kind:"todo", id:todo.id}]};
    assert.equal(input.existingTodos[0].confirmedProject.id, local.id);
    assert.deepEqual(input.projects.find((row:any) => row.id === local.id)?.sources, ["README.md"]);
    assert.match(input.projects.find((row:any) => row.id === local.id)?.description, /用例库前后端/);
    return {...empty(), items:[{...draft(supplement), todoId:todo.id}]};
  };
  await w.controller.run();
  assert.equal(w.s.todos.length, 1);
  assert.equal(todo.projectId, local.id);
});

test("only the confirmed todo association can resolve an old ownership question while keeping a business choice", async t => {
  const {w, p, local, host, starts} = await fixture(t);
  const todo = addLifecycleTodo(w, p, "ownership-question");
  todo.projectId = local.id;
  todo.target = local.target;
  const ownership = "用例库属于哪个项目？", layout = "预览区需要双栏对比吗？";
  todo.questions = [ownership, layout];
  todo.needsClarification = true;
  const review = () => w.controller.run(undefined, undefined, undefined, reconcileLifecycle(w.s, p, () => false).pending[todo.id]!);
  host.control = async (_a, json) => {
    const input = JSON.parse(json);
    const result = lifecycleResult(input);
    result.lifecycleReview!.followup = {kind:"clarify", messageIds:[], questions:[layout],
      resolvedQuestions:[{text:ownership, reason:"本人在此事项确认了项目", sourceIds:[todo.id]}]};
    return result;
  };
  await assert.rejects(review(), /问题消解/);
  assert.deepEqual(todo.questions, [ownership, layout]);
  todo.confirmedProject = {id:local.id, action:todo.action};
  await review();
  assert.deepEqual(todo.questions, [layout]);
  assert.equal(todo.needsClarification, true);
  assert.deepEqual(todo.questionResolutions?.[0]?.sourceIds, [todo.id]);
  assert.equal(starts.length, 0);
});

test("the controller resolves an unnecessary permission question from policy and resumes once without an owner answer",async t=>{
  const {w,p,local,host,starts}=await fixture(t);
  const todo=addLifecycleTodo(w,p,"policy-resolution");
  w.s.messages.find(m=>todo.messageIds.includes(m.id))!.time=Date.now();
  todo.projectId=local.id;todo.target=local.target;todo.action="answer";todo.requestAction="answer";
  todo.projectMatches=[{projectId:local.id,score:1,reason:"已读职责",messageIds:todo.messageIds}];
  todo.questions=["是否允许向原发起人代发技术口径？"];todo.needsClarification=true;todo.acceptance=["核对字段权重并交回主控答复"];
  todo.progression={phase:"waiting",inputKey:"old",autoProjectId:local.id};todo.runId="policy-read";
  w.s.runs.push({id:todo.runId,requestId:todo.runId,projectId:local.id,target:local.target,todoIds:[todo.id],state:"done",createdAt:1,progression:{phase:"investigate",inputKey:"old",score:1,reason:"调查"}});
  const resolution={text:todo.questions[0]!,reason:"平台已授予原事项经独立复核后的事实答复权限，worker 只需交回事实",sourceIds:["controller-authority:v1"]};
  host.control=async()=>({...empty(),lifecycleReview:{todoId:todo.id,summary:"不需要重复代发授权",nextStep:"接续核对事实",needsAttention:false,
    projectMatches:[{projectId:local.id,score:1,reason:"当前项目职责",messageIds:todo.messageIds}],
    followup:{kind:"investigate",messageIds:[],questions:[],resolvedQuestions:[resolution]}}});
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  await w.controller.run(undefined,undefined,undefined,event);await w.controller.advance();
  assert.equal(starts.length,1);assert.deepEqual(todo.questions,[]);assert.equal(todo.needsClarification,false);
  assert.equal(todo.answers,undefined);assert.equal(todo.action,"answer");assert.equal(todo.requestAction,"answer");
  assert.match(starts[0]!.prompt,/主控已查证的问题/);
  assert.equal(todo.questionResolutions?.[0]?.sourceIds[0],"controller-authority:v1");
  const saved=new Store(w.store.root);await saved.load();assert.equal(saved.state.todos[0]?.questionResolutions?.length,1);
  // A worker repeating the same permission question cannot cause an endless loop.
  w.s.runs[0]!.state="done";todo.state="pending";todo.questions=[resolution.text];todo.needsClarification=true;todo.progression!.phase="waiting";
  const {applyFollowup}=await import("../src/controller-followup.js");
  applyFollowup(w,todo,{kind:"investigate",messageIds:[],questions:[],resolvedQuestions:[resolution]},[]);
  await w.controller.advance();assert.equal(starts.length,1);assert.equal(todo.questionResolutions?.length,1);
});

test("question resolution rejects unread evidence and preserves business choices and uncertain executions",async t=>{
  const {w,p,local}=await fixture(t);const todo=addLifecycleTodo(w,p,"resolution-boundary");
  todo.projectId=local.id;todo.questions=["删除归档还是保留？","是否需要代发授权？"];todo.needsClarification=true;
  todo.progression={phase:"waiting",inputKey:"old"};
  const {applyFollowup}=await import("../src/controller-followup.js");
  assert.throws(()=>applyFollowup(w,todo,{kind:"investigate",messageIds:[],resolvedQuestions:[{text:todo.questions![0]!,reason:"猜测",sourceIds:["unread"]}]},[]),/有效事实/);
  assert.throws(()=>applyFollowup(w,todo,{kind:"investigate",messageIds:[],questions:[],resolvedQuestions:[{text:todo.questions![1]!,reason:"由平台发送",sourceIds:["controller-authority:v1"]}]},[]),/逐项消解/);
  applyFollowup(w,todo,{kind:"investigate",messageIds:[],resolvedQuestions:[{text:todo.questions![1]!,reason:"由平台发送",sourceIds:["controller-authority:v1"]}]},[]);
  assert.deepEqual(todo.questions,["删除归档还是保留？"]);assert.equal(todo.needsClarification,true);assert.equal(todo.progression.phase,"waiting");
  const unknown={id:"unknown-resolution",requestId:"unknown",todoIds:[todo.id],projectId:local.id,target:local.target,state:"unknown" as const,createdAt:1};w.s.runs.push(unknown);
  todo.questions=["是否需要代发授权？"];const before=todo.questionResolutions?.length;
  applyFollowup(w,todo,{kind:"investigate",messageIds:[],resolvedQuestions:[{text:todo.questions[0]!,reason:"由平台发送",sourceIds:["controller-authority:v1"]}]},[]);
  assert.equal(todo.questionResolutions?.length,before);assert.equal(todo.needsClarification,true);assert.equal(todo.progression.phase,"waiting");
});

for(const state of ["tracking","done","answered"] as const)test(`a ${state} item observes new deployment evidence and notifies the requester without another worker`,async t=>{
  const {w,p,host,cli,local,starts}=await fixture(t);const todo=addLifecycleTodo(w,p,"deployment-notice-"+state);
  todo.projectId=local.id;todo.target=local.target;todo.state=state==="answered"?"done":state;todo.action=state==="answered"?"answer":"change";
  if(state!=="answered")todo.pullRequest={url:"https://example.test/repo/-/merge_requests/1",branch:"feature",targetBranch:"develop",commit:"a".repeat(40)};
  todo.progression={phase:"verified",inputKey:"code-done"};
  local.profile={available:true,summary:"team-wiki",sources:[],fingerprint:"wiki",updatedAt:1};
  local.activity={checkedAt:1,version:"before-deploy",sources:{remoteRecords:[]},unavailable:[]};
  const initial=reconcileLifecycle(w.s,p,()=>false).pending[todo.id];
  const {finishLifecycle}=await import("../src/controller-lifecycle.js");
  if(initial)finishLifecycle(w.s,p,todo,initial,Date.now()+3600000);
  const row={id:"gitlab-record:release",summary:"production · passed · "+"b".repeat(40),deployment:{environment:"production",revision:"b".repeat(40),status:"passed",at:"2026-11-06T09:00:00Z"}};
  local.activity={checkedAt:2,version:"after-deploy",sources:{remoteRecords:[row]},unavailable:[]};
  let sends=0;cli.call=async()=>{sends++;return {errcode:0};};
  host.control=async(_a,prompt)=>{assert.match(prompt,/gitlab-record:release/);return {...empty(),lifecycleReview:{todoId:todo.id,summary:"新增生产部署回执",nextStep:"等待对方复测",needsAttention:false},
    automaticReply:{messageIds:todo.messageIds,text:"刚取得该修复版本的生产部署成功回执，请复测。",confidence:1,claims:[{text:"已部署版本",sourceIds:[row.id]}]}};};
  host.verifyReply=async()=>({confidence:1,supported:true,lowRisk:true,alreadyAnswered:false,waitRequested:false,recipientClear:true,reason:"部署记录已核实"});
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;assert.ok(event);
  assert.equal(event.investigationPriority,true);
  const control=host.control!;host.control=async(...args)=>{assert.equal(JSON.parse(args[1]).retrieval.remainingRounds,12);return control(...args);};
  await w.controller.run(undefined,undefined,undefined,event);await w.controller.advance();
  assert.equal(sends,1);assert.equal(starts.length,0);assert.equal(todo.state,state==="answered"?"done":state);
  assert.equal(w.s.replies[0]!.state,"sent");
  local.activity.checkedAt++;
  assert.equal(reconcileLifecycle(w.s,p,()=>false).pending[todo.id],undefined);
});

test("a completed worker automatically retains review priority across supervision ticks without manual focus",async t=>{
  const {w,p,host,local}=await fixture(t);const todo=addLifecycleTodo(w,p,"automatic-result-priority");
  todo.projectId=local.id;todo.state="running";todo.runId="completed-worker";
  const run={id:todo.runId,requestId:todo.runId,target:local.target,projectId:local.id,todoIds:[todo.id],state:"running" as "running"|"done",createdAt:1};w.s.runs.push(run);
  reconcileLifecycle(w.s,p,()=>false);
  run.state="done";todo.state="pending";
  const first=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  assert.equal(first.kind,"run_result");assert.equal(first.investigationPriority,true);
  const again=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  assert.equal(again.id,first.id);assert.equal(again.investigationPriority,true);
  assert.equal(contextState(p).todoPriority,undefined);
  host.control=async(_a,prompt)=>{const input=JSON.parse(prompt);assert.equal(input.retrieval.remainingRounds,12);return lifecycleResult(input);};
  await w.controller.run(undefined,undefined,undefined,again);
  assert.ok(todo.review);
});

test("message-turn project reads expose current activity for independently verified fix replies",async t=>{
  const {w,host,cli,local}=await fixture(t);const m=message("wiki-followup");w.s.messages.push(m);
  local.activity={checkedAt:Date.now(),version:"wiki-v2",unavailable:[],sources:{local:[{id:"local:"+"b".repeat(40),summary:"title A、description B 已实现；未部署"}]}};
  host.control=async(_a,prompt)=>{const input=JSON.parse(prompt);assert.match(JSON.stringify(input.projectActivities),/title A/);return {...empty(),automaticReply:{messageIds:[m.id],text:"字段加权已实现，尚未核实上线。",confidence:1,claims:[{text:"已实现加权",sourceIds:["local:"+"b".repeat(40)]}]}};};
  askFor(host,()=>[{kind:"project",id:local.id}]);let sends=0;cli.call=async()=>{sends++;return {errcode:0};};
  host.verifyReply=async(_a,prompt)=>{assert.match(prompt,/title A/);return {confidence:1,supported:true,lowRisk:true,alreadyAnswered:false,waitRequested:false,recipientClear:true,reason:"来源充分"};};
  await w.controller.run();assert.equal(sends,1);assert.equal(w.s.todos.length,0);
});

for (const mode of ["unavailable","unread","failed-run","paused","project-race","run-race","todo-race","answered","wait","timeout","closed-project","post-verify-race"] as const) test(`progress reply ${mode} preserves evidence and delivery boundaries`,async t=>{
  const {w,host,cli,p,local}=await fixture(t);
  const m={...message("progress-"+mode),time:Date.now()-2*86400000};w.s.messages.push(m);w.s.triaged.push(m.id);
  const todo={...draft(m),id:"progress-todo",controllerId:p.id,projectId:local.id,chatId:m.chatId,senderId:m.senderId,senderName:m.senderName,state:"pending" as const,createdAt:m.time,target:local.target};w.s.todos.push(todo);
  local.profile={available:true,summary:"知识库服务",sources:["README.md"],fingerprint:"wiki-profile",updatedAt:Date.now()};
  const record={id:"local:"+"c".repeat(40),summary:"kind 映射已经修复，尚未上线"};
  local.activity={checkedAt:Date.now(),version:"progress-v1",unavailable:mode==="unavailable"?["local"]:[],sources:{local:[record]}};
  const run={id:"progress-run",todoIds:[todo.id],projectId:local.id,target:local.target,state:mode==="failed-run"?"failed" as const:"done" as const,createdAt:Date.now(),requestId:"progress-check",result:"已核对 kind 映射，未核实上线"};w.s.runs.push(run);
  const proposal={messageIds:[m.id],text:"kind 映射已修复，尚未核实上线。",confidence:1,claims:[{text:"修复进展",sourceIds:mode==="unread"?["local:missing"]:mode==="failed-run"?[run.id]:[record.id,run.id]}]};
  host.control=async()=>({...empty(),lifecycleReview:{todoId:todo.id,summary:"已修改",nextStep:"待上线",needsAttention:false},automaticReply:proposal});
  let sends=0;cli.call=async()=>{sends++;if(mode==="timeout")throw Error("timeout");return {errcode:0};};
  host.verifyReply=async()=>{
    if(mode==="closed-project")host.projects=async()=>[];
    if(mode==="paused")w.s.paused=true;
    if(mode==="project-race")local.activity!.version="new-version";
    if(mode==="run-race")run.result="新证据推翻旧结论";
    if(mode==="todo-race")todo.detail="用户改变需求";
    return {confidence:1,supported:true,lowRisk:true,alreadyAnswered:mode==="answered",waitRequested:mode==="wait",recipientClear:true,reason:"独立复核"};
  };
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  if(["unavailable","unread","failed-run"].includes(mode)) {
    await w.controller.run(undefined,undefined,undefined,event);
    assert.ok(w.s.todos[0]?.review?.replyRejection);assert.equal(sends,0);assert.equal(w.s.replies.length,0);
  } else if(["paused","project-race","run-race","todo-race"].includes(mode)) {
    await assert.rejects(w.controller.run(undefined,undefined,undefined,event));assert.equal(sends,0);
  }else{
    if(mode==="post-verify-race")w.flushAutomaticReplies=async()=>{};
    await w.controller.run(undefined,undefined,undefined,event);
    if(mode==="post-verify-race") {
      const {currentAutomaticReply}=await import("../src/automatic-reply.js");
      assert.equal(currentAutomaticReply(w,w.s.replies[0]!),true);
      run.result="新证据已到达";assert.equal(currentAutomaticReply(w,w.s.replies[0]!),false);
    }
    assert.equal(sends,mode==="timeout"?1:0);
    if(mode==="timeout") {assert.equal(w.s.replies[0]!.state,"unknown");await w.monitor();assert.equal(sends,1);}
  }
});

test("a retry-ready newer failure cannot starve an unattempted request",async t=>{
  const {w,host,p}=await fixture(t);
  const latest={...message("retry-ready-newest"),time:Date.now()-4000};w.s.messages.push(latest);
  host.control=async()=>{throw Error("temporary evidence failure");};
  await assert.rejects(w.controller.run(),/temporary evidence failure/);
  contextState(p).messageRetries![latest.id]!.nextAttemptAt=0;
  const request={...message("waiting-real-request"),time:latest.time-1000};w.s.messages.push(request);
  host.control=async(_a,prompt)=>{const input=JSON.parse(prompt);assert.equal(input.newMessages[0].id,request.id,"an older unattempted request must get the next recent-input slot");return {...empty(),items:[draft(request)]};};
  await w.controller.run();
  assert.ok(w.s.todos.some(todo=>todo.messageIds.includes(request.id)));
  assert.ok(!w.s.triaged.includes(latest.id),"the failed newer input must stay queued");
  contextState(p).messageRetries![latest.id]!.nextAttemptAt=0;
  assert.equal((w.controller as any).nextMessages()[0].id,latest.id,"retries remain runnable once unattempted input is consumed");
});

test("one malformed JSON response is corrected inside the same evidence round",async t=>{
  const {w,host}=await fixture(t);const m=message("json-recovery");w.s.messages.push(m);let calls=0;
  host.control=async(_a,prompt)=>{calls++;if(calls===1)throw new SyntaxError("Unexpected end of JSON input");assert.match(JSON.parse(prompt).validationFeedback.join(" "),/JSON/);return {...empty(),items:[draft(m)]};};
  await w.controller.run();assert.equal(calls,2);assert.equal(w.s.todos.length,1);assert.ok(w.s.triaged.includes(m.id));
});

test("explicit message priority is persisted, validated and consumed through the normal intake",async t=>{
  const {w,host,p}=await fixture(t);const selected={...message("selected-owner-request"),time:Date.now()-10000};const newest=message("unrelated-newest");w.s.messages.push(selected,newest);
  // Keep this test in control of the drain while exercising the real selection/commit paths.
  w.controller.drain=async()=>{};
  await assert.rejects(projectRoute(w,"controller/message-priority",false,{ids:["unknown"]}));
  assert.equal(contextState(p).messagePriority,undefined);
  await projectRoute(w,"controller/message-priority",false,{ids:[selected.id]});
  assert.deepEqual(contextState(p).messagePriority,[selected.id]);
  assert.deepEqual(JSON.parse(await readFile(join(w.store.root,"state.json"),"utf8")).projects.find((q:any)=>q.id===p.id).controller.context.messagePriority,[selected.id]);
  host.control=async(_a,prompt)=>{assert.equal(JSON.parse(prompt).newMessages[0].id,selected.id);return {...empty(),items:[draft(selected)]};};
  await w.controller.run();assert.ok(w.s.triaged.includes(selected.id));assert.ok(!w.s.triaged.includes(newest.id));assert.deepEqual(contextState(p).messagePriority,[]);
  await assert.rejects(projectRoute(w,"controller/message-priority",false,{ids:[selected.id]}));
});

test("DSH accepts literal control characters in JSON strings without changing their values",async t=>{
  const {root,p}=await fixture(t);const answer='第一行\n第二行\t"quoted" C:\\wiki';const expected={...empty(),answer};const raw=JSON.stringify(expected).replace(/\\n/g,'\n').replace(/\\t/g,'\t');
  const host=new DshHost({tokenMeter,on(){},llm:{resolveModelInfo:async()=>({context:{contextWindow:131072}}),stream:async function*(){yield {type:'text-delta',text:raw};yield {type:'finish',reason:{kind:'stop'}};}}},root,resolve('.'));
  assert.equal((await host.control(p.assistant,'{}',new AbortController().signal)).answer,answer);
});

test("DSH never invents missing JSON fields or closing syntax",async t=>{
  const {root,p}=await fixture(t);const host=new DshHost({tokenMeter,on(){},llm:{resolveModelInfo:async()=>({context:{contextWindow:131072}}),stream:async function*(){yield {type:'text-delta',text:'{"answer":"incomplete'};yield {type:'finish',reason:{kind:'stop'}};}}},root,resolve('.'));
  await assert.rejects(host.control(p.assistant,'{}',new AbortController().signal),SyntaxError);
});

test("DSH uses completed text blocks instead of duplicated provisional deltas",async t=>{
  const {root,p}=await fixture(t);const expected={...empty(),answer:"已核对原消息"};const raw=JSON.stringify(expected);
  const host=new DshHost({tokenMeter,on(){},llm:{resolveModelInfo:async()=>({context:{contextWindow:131072}}),stream:async function*(){yield {type:'text-delta',index:1,text:raw};yield {type:'text-delta',index:1,text:raw};yield {type:'block-end',index:1,block:{type:'text',text:raw}};yield {type:'finish',reason:{kind:'stop'}};}}},root,resolve('.'));
  assert.equal((await host.control(p.assistant,'{}',new AbortController().signal)).answer,expected.answer);
});

test("DSH validates the last completed text block without falling back to earlier JSON",async t=>{
  const {root,p}=await fixture(t);const value={...empty(),answer:"原问题仍需答复"},raw=JSON.stringify(value);
  for(const [finalText,accepted] of [[raw,true],["not JSON",false],[raw+raw,false]] as const){
    const host=new DshHost({tokenMeter,on(){},llm:{resolveModelInfo:async()=>({context:{contextWindow:131072}}),stream:async function*(){yield {type:'text-delta',index:4,text:raw+" preparing final output"};yield {type:'block-end',index:4,block:{type:'text',text:raw+" preparing final output"}};yield {type:'text-delta',index:6,text:finalText};yield {type:'block-end',index:6,block:{type:'text',text:finalText}};yield {type:'finish',reason:{kind:'stop'}};}}},root,resolve('.'));
    const result=host.control(p.assistant,'{}',new AbortController().signal);
    if(accepted)assert.equal((await result).answer,value.answer);else await assert.rejects(result,SyntaxError);
  }
});

test("a plugin disabled during asynchronous initialization cannot later restart itself",async t=>{
  const {root}=await fixture(t);const {apply}=await import('../src/index.js');const entered=deferred(),resume=deferred();
  const original={init:Workbench.prototype.init,start:Workbench.prototype.start,stop:Workbench.prototype.stop};let starts=0,stops=0,registered=0;const disposers:(()=>unknown)[]=[];
  t.after(()=>Object.assign(Workbench.prototype,original));
  Workbench.prototype.init=async function(){entered.resolve();await resume.promise;};
  Workbench.prototype.start=function(){starts++;};Workbench.prototype.stop=function(){stops++;return Promise.resolve(undefined);};
  const ctx={credentials:{readRecord:async()=>undefined,modifyRecord:async()=>undefined,deleteRecord:async()=>{}},on(){},effect(fn:()=>unknown){const cleanup=fn();if(typeof cleanup==='function')disposers.push(cleanup as ()=>unknown);return cleanup;},webServer:{register(){registered++;return ()=>{};}}};
  Object.assign(ctx,{sessionProjections:{register:async()=>({})}});
  const pending=apply(ctx,{dataDir:root});await entered.promise;
  for(const stop of disposers)await stop();resume.resolve();await pending;
  assert.equal(starts,0);assert.equal(registered,0);assert.ok(stops>0);
});

test("explicitly selected intake can finish a longer bounded evidence chain",async t=>{
  const {w,host}=await fixture(t);const m=message("focused-evidence-chain");w.s.messages.push(m);w.controller.drain=async()=>{};await projectRoute(w,"controller/message-priority",false,{ids:[m.id]});let calls=0;
  host.control=async()=>{calls++;return calls<=6 ? {...empty(),contextRequests:[{kind:"search",scope:"todos",query:"相关证据"+calls}]} : {...empty(),items:[draft(m)]};};
  await w.controller.run();assert.equal(calls,7);assert.ok(w.s.triaged.includes(m.id));assert.equal(w.s.todos.length,1);
});

test("explicit todo priority validates scope and sends a reviewed progress reply before native input recovery",async t=>{
  const {w,host,cli,p,local}=await fixture(t);const todo=addLifecycleTodo(w,p,"focused-progress");todo.projectId=local.id;todo.target=local.target;
  const source=w.s.messages.find(m=>todo.messageIds.includes(m.id))!;
  w.s.runs.push({id:"focused-read",todoIds:[todo.id],projectId:local.id,target:local.target,state:"done",createdAt:Date.now(),requestId:"focused-read",result:"已核对字段权重；上线状态尚未核实"});
  const drain=w.controller.drain;w.controller.drain=async()=>{};
  await assert.rejects(projectRoute(w,"controller/todo-priority",false,{ids:["missing"]}));
  await projectRoute(w,"controller/todo-priority",false,{ids:[todo.id]});
  assert.deepEqual(contextState(p).todoPriority,[todo.id]);
  w.controller.drain=drain;
  host.ensureControllerSession=async(_a,id,save)=>{await save(id??"focused-session");return id??"focused-session";};
  host.controllerHistory=async()=>[{id:"native-blocked",role:"user",text:"未整理输入",input:true,time:Date.now()}];contextState(p).captureSince=0;
  let sends=0;cli.call=async()=>{sends++;return {errcode:0};};
  host.verifyReply=async()=>({confidence:1,supported:true,lowRisk:true,alreadyAnswered:false,waitRequested:false,recipientClear:true,reason:"完成调查有依据"});
  host.control=async(_a,json)=>{const input=JSON.parse(json);if(input.mode!=="lifecycle-event"){assert.equal(sends,1);throw Error("blocked native input");}assert.equal(input.event.todoId,todo.id);return {...lifecycleResult(input),automaticReply:{messageIds:[source.id],text:"字段权重已核对，上线状态尚未核实。",confidence:1,claims:[{text:"字段权重已核对",sourceIds:["focused-read"]}]}};};
  await assert.rejects(w.controller.initialize(),/blocked native input/);
  assert.equal(sends,1);assert.equal(w.s.replies[0]?.state,"sent");assert.deepEqual(contextState(p).todoPriority,[]);
});

test("explicit todo priority precedes inbox work and allows bounded longer evidence retrieval",async t=>{
  const {w,host,p}=await fixture(t);const todo=addLifecycleTodo(w,p,"focused-queue");w.s.messages.push(message("new-inbox"));
  const drain=w.controller.drain;w.controller.drain=async()=>{};await projectRoute(w,"controller/todo-priority",false,{ids:[todo.id]});w.controller.drain=drain;
  let calls=0;const modes:string[]=[];host.control=async(_a,json)=>{const input=JSON.parse(json);modes.push(input.mode);if(input.mode!=="lifecycle-event")return empty();calls++;return calls<=6 ? {...empty(),contextRequests:[{kind:"search",scope:"todos",query:"证据"+calls}]} : lifecycleResult(input);};
  await w.controller.drain();assert.equal(modes[0],"lifecycle-event");assert.equal(calls,7);assert.ok(todo.review?.checkedAt);assert.deepEqual(contextState(p).todoPriority,[]);
  todo.state="closed";await assert.rejects(projectRoute(w,"controller/todo-priority",false,{ids:[todo.id]}));
});

test("completed retrieval deadlines do not expire independent reply verification but controller cancellation still does",async t=>{
 for(const cancelController of [false,true]){
  const {w,host,cli,p,local}=await fixture(t);const todo=addLifecycleTodo(w,p,"deadline-"+cancelController);todo.projectId=local.id;todo.target=local.target;
  const source=w.s.messages.find(m=>todo.messageIds.includes(m.id))!;w.s.runs.push({id:"deadline-read",todoIds:[todo.id],projectId:local.id,target:local.target,state:"done",createdAt:Date.now(),requestId:"read",result:"代码已核对，尚未核实上线"});
  const drain=w.controller.drain;w.controller.drain=async()=>{};await projectRoute(w,"controller/todo-priority",false,{ids:[todo.id]});w.controller.drain=drain;
  const deadline=new AbortController(),originalTimeout=AbortSignal.timeout;AbortSignal.timeout=ms=>ms===1200000?deadline.signal:originalTimeout(ms);
  let sends=0;cli.call=async()=>{sends++;return {errcode:0};};
  host.control=async(_a,json)=>({...lifecycleResult(JSON.parse(json)),automaticReply:{messageIds:[source.id],text:"代码已核对，尚未核实上线。",confidence:1,claims:[{text:"代码已核对",sourceIds:["deadline-read"]}]}});
  host.verifyReply=async()=>{deadline.abort();if(cancelController)(w as any).abort.abort();return {confidence:1,supported:true,lowRisk:true,alreadyAnswered:false,waitRequested:false,recipientClear:true,reason:"事实充分"};};
  try {const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;if(cancelController)await assert.rejects(w.controller.run(undefined,undefined,undefined,event));else await w.controller.run(undefined,undefined,undefined,event);assert.equal(sends,cancelController?0:1);}
  finally {AbortSignal.timeout=originalTimeout;}
 }
});

test("low independent confidence retains a manual progress draft and never promotes it on a later review",async t=>{
 const {w,host,cli,p,local}=await fixture(t);const todo=addLifecycleTodo(w,p,"verifier-feedback");todo.projectId=local.id;todo.target=local.target;
 const source=w.s.messages.find(m=>todo.messageIds.includes(m.id))!;w.s.runs.push({id:"confidence-read",todoIds:[todo.id],projectId:local.id,target:local.target,state:"done",createdAt:Date.now(),requestId:"read",result:"字段权重已核对；上线尚未核实"});
 let calls=0,sends=0;cli.call=async()=>{sends++;return {errcode:0};};host.verifyReply=async()=>({confidence:calls===1?0.94:1,supported:true,lowRisk:true,alreadyAnswered:false,waitRequested:false,recipientClear:true,reason:"说明证据支持与未知范围"});
 host.control=async(_a,json)=>{calls++;const input=JSON.parse(json);return {...lifecycleResult(input),automaticReply:{messageIds:[source.id],text:"字段权重已核对，上线尚未核实。",confidence:1,claims:[{text:"字段权重已核对",sourceIds:["confidence-read"]}]}};};
 const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;await w.controller.run(undefined,undefined,undefined,event);
 assert.equal(sends,0);assert.equal(w.s.replies.length,1);assert.ok(w.s.replies[0]?.recommendation);
 lifecycleState(p).snapshots[todo.id]!.nextCheckAt=0;
 const again=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
 await w.controller.run(undefined,undefined,undefined,again);
 assert.equal(sends,0);assert.equal(w.s.replies.length,1);assert.equal(w.s.replies[0]?.automatic,undefined);
});

test("the DSH verifier never raises the model's reported confidence",async t=>{
 const {root,p}=await fixture(t);const result={confidence:0.94,supported:true,lowRisk:true,alreadyAnswered:false,waitRequested:false,recipientClear:true,reason:"仍有具体不确定"};
 const host=new DshHost({tokenMeter,on(){},llm:{resolveModelInfo:async()=>({context:{contextWindow:131072}}),stream:async function*(){yield {type:'text-delta',text:JSON.stringify(result)};yield {type:'finish',reason:{kind:'stop'}};}}},root,resolve('.'));
 assert.deepEqual(await host.verifyReply(p.assistant,'{}',[],new AbortController().signal),result);
});

for (const delivery of ["sent","unknown"] as const) test("requested deployment notice keeps a stable receipt across project changes: "+delivery,async t=>{
  const {w,p,host,cli,local,starts,root}=await fixture(t);
  const original={...message("notice-source"),text:"字段权重请核对，上线后通知我"};
  w.s.messages.push(original);
  const notice={messageId:original.id,quote:"上线后通知我"};
  host.control=async()=>({...empty(),items:[{...draft(original),deploymentNotice:notice}]});
  await w.controller.run();
  const todo=w.s.todos[0]!;
  assert.deepEqual(todo.deploymentNotice,notice);
  todo.state="done";todo.projectId=local.id;todo.target=local.target;
  delete todo.progression;
  local.profile={available:true,summary:"字段搜索",sources:[],fingerprint:"test",updatedAt:1};
  const sha="b".repeat(40);
  const commit={id:"origin:"+sha,summary:"修复字段权重"};
  const record={id:"deployment:success",summary:"production 已部署",deployment:{environment:"production",revision:sha,status:"success",at:"2026-11-08T08:01:00Z"}};
  local.activity={checkedAt:1,version:"ready",unavailable:[],sources:{remote:[commit],remoteRecords:[record]}};
  const {noticePending}=await import("../src/todo-tracking.js");
  let sends=0,verifications=0;
  cli.call=async()=>{sends++;if(delivery==="unknown")throw Error("lost acknowledgement");return {errcode:0};};
  host.verifyReply=async()=>{verifications++;return {confidence:1,supported:true,lowRisk:true,alreadyAnswered:false,waitRequested:false,recipientClear:true,reason:"对应修复已上线"};};
  host.control=async(_a,prompt)=>({...lifecycleResult(JSON.parse(prompt)),automaticReply:{messageIds:[original.id],text:"字段权重修复已部署到生产，请复测。",
    confidence:1,deploymentEvidenceId:record.id,claims:[{text:"该修复已部署",sourceIds:[commit.id,record.id]}]}});
  const runEvent=()=>w.controller.run(undefined,undefined,undefined,reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!);
  await runEvent();
  assert.equal(sends,1);assert.equal(w.s.replies[0]?.state,delivery);
  assert.equal(noticePending(w.s,todo),delivery==="unknown");
  assert.equal(todo.deploymentNotice?.replyId,w.s.replies[0]?.id);
  assert.equal(todo.state,"done");assert.equal(starts.length,0);
  const reload=new Store(root);await reload.load();assert.equal(noticePending(reload.state,reload.state.todos[0]!),delivery==="unknown");
  // Another record of the same deployment must not create a second send, even if the first receipt is unknown.
  record.id="deployment:another-receipt";local.activity.version="new";
  todo.detail+="；新证据待核对";
  await runEvent();
  assert.equal(verifications,1);assert.equal(sends,1);assert.equal(w.s.replies.length,1);
});

test("an interrupted retrieval re-reads saved selectors from disk and commits using fresh evidence",async t=>{
  const {w,host,p,local,root}=await fixture(t);
  const m=message("resume-project");w.s.messages.push(m);
  local.activity={checkedAt:1,version:"old",unavailable:[],sources:{remote:[{id:"before",summary:"旧提交"}]}};
  let calls=0;
  host.control=async()=>{if(++calls===1)return {...empty(),contextRequests:[{kind:"project",id:local.id}]};throw Error("model offline");};
  await assert.rejects(w.controller.run(),/model offline/);
  const disk=new Store(root);await disk.load();
  const plans=contextState(disk.state.projects.find(project=>project.id===p.id)!).retrievalPlans!;
  assert.equal(Object.keys(plans).length,1);assert.doesNotMatch(JSON.stringify(plans),/旧提交|before/);
  contextState(p).retrievalPlans=structuredClone(plans);
  contextState(p).messageRetries![m.id]!.nextAttemptAt=0;
  local.activity={checkedAt:2,version:"new",unavailable:[],sources:{remote:[{id:"after",summary:"新提交"}]}};
  host.control=async(_a,prompt)=>{calls++;const input=JSON.parse(prompt);
    assert.equal(input.retrieval.responses[0].request.id,local.id);
    assert.match(prompt,/新提交/);assert.doesNotMatch(prompt,/旧提交/);return {...empty(),items:[draft(m)]};};
  await w.controller.run();assert.equal(calls,3);assert.equal(w.s.todos.length,1);assert.deepEqual(contextState(p).retrievalPlans,{});
});

for(const changed of [false,true])test(`a recreated lifecycle event replays selectors only for its same business version: changed=${changed}`,async t=>{
  const {w,p,host,local}=await fixture(t),todo=addLifecycleTodo(w,p,'recreated-plan');todo.projectId=local.id;todo.target=local.target;
  local.activity={checkedAt:1,version:'available',unavailable:[],sources:{remote:[{id:'fixed-record',summary:'registered source'}]}};
  const activity=structuredClone(local.activity);let calls=0;
  host.control=async()=>{if(++calls===1)return {...empty(),contextRequests:[{kind:'search',scope:'todos',query:'recreated-lookup'}]};throw Error('model offline');};
  const first=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  await assert.rejects(w.controller.run(undefined,undefined,undefined,first),/model offline/);
  assert.equal(Object.keys(contextState(p).retrievalPlans!).length,1);
  assert.doesNotMatch(JSON.stringify(contextState(p).retrievalPlans),/registered source/);
  local.activity={...activity,version:'temporarily-unavailable',unavailable:['deployments']};reconcileLifecycle(w.s,p,()=>false,Date.now()+100);
  local.activity=activity;if(changed)todo.detail+=' changed business requirement';
  const restored=reconcileLifecycle(w.s,p,()=>false,Date.now()+200).pending[todo.id]!;assert.notEqual(restored.id,first.id);
  host.control=async(_a,json)=>{const input=JSON.parse(json);assert.equal(input.retrieval.responses.some((r:any)=>r.request.kind==='search'&&r.request.query==='recreated-lookup'),!changed);return lifecycleResult(input);};
  await w.controller.run(undefined,undefined,undefined,restored);assert.ok(todo.review);
});

test("an unfulfilled deployment notice prevents automatic closure and requires a sourced manual receipt",async t=>{
  const {w,p,todo,resolution,review,host}=await closureFixture(t);
  const original=w.s.messages.find(m=>m.id===todo.messageIds[0])!;
  original.text="上线后通知我";todo.deploymentNotice={messageId:original.id,quote:original.text};
  await assert.rejects(review(),/上线通知仍待履行/);assert.equal(todo.state,"pending");
  const {reviewedNotice,noticeDeployment}=await import("../src/deployment-notice.js");
  assert.throws(()=>reviewedNotice(todo,{deploymentNotice:{messageId:original.id,quote:"别的请求"}},[original],"owner"),/请求原文/);
  assert.throws(()=>reviewedNotice(todo,{deploymentAlreadyNotified:{messageId:original.id,quote:original.text}},[original],"owner"),/本人/);
  resolution.text="该版本已经部署到生产";todo.detail+=" 请核对人工回执";
  host.control=async(_a,json)=>{const result=lifecycleResult(JSON.parse(json));result.lifecycleReview!.deploymentAlreadyNotified={messageId:resolution.id,quote:resolution.text};return result;};
  await review();assert.equal(todo.deploymentNotice?.manualReceipt?.messageId,resolution.id);
  const row={id:"r",summary:"部署",deployment:{environment:"prod",revision:"d".repeat(40),status:"passed",at:"2026-11-06"}};
  const rollback={...row,id:"rollback",deployment:{...row.deployment,revision:"e".repeat(40),at:"2026-11-07"}};
  assert.equal(noticeDeployment({checkedAt:1,unavailable:[],sources:{deployments:[row,rollback]}},todo,row.id),undefined);
  assert.equal(noticeDeployment({checkedAt:1,unavailable:["deployments"],sources:{deployments:[row]}},todo,row.id),undefined);
  assert.equal(lifecycleState(p).pending[todo.id],undefined);
});

test("a human MR diff answers the original question, then an inclusive deployment notifies the same requester", async t=>{
  const {w,p,host,cli,local,root,starts}=await fixture(t);
  const {mkdir}=await import("node:fs/promises");
  const {execFileSync}=await import("node:child_process");
  const repo=join(root,"checkout"),bin=join(root,"bin");
  await Promise.all([mkdir(repo),mkdir(bin)]);
  execFileSync("git",["init","-q",repo]);
  execFileSync("git",["-C",repo,"remote","add","origin","git@git.example.test:team/wiki.git"]);
  const merge="a".repeat(40),release="b".repeat(40);
  const baseFile=join(root,"base.json");
  await writeNodeCli(bin,"glab",`#!/usr/bin/env node
const fs = require("node:fs");
const path = process.argv[5];
if (path.endsWith("/commits/${merge}/diff?per_page=12")) console.log(JSON.stringify([{new_path:"search.ts",diff:"-titleWeight = 1\\n+titleWeight = 3"}]));
else if (path.includes("/repository/merge_base?")) console.log(fs.readFileSync(${JSON.stringify(baseFile)},"utf8"));
else process.exit(1);
`);
  const oldPath=process.env.PATH;process.env.PATH=bin+delimiter+oldPath;t.after(()=>{process.env.PATH=oldPath;});
  assert.ok(local.target.kind==="local");local.target.path=repo;
  host.projects=async()=>[{id:"local",name:local.name,path:repo}];
  local.profile={available:true,summary:"知识库搜索",sources:[],fingerprint:"wiki",updatedAt:1};
  const todo=addLifecycleTodo(w,p,"human-wiki");
  const m=w.s.messages.find(m=>m.id===todo.messageIds[0])!;
  m.text="标题现在权重多少？生产上线后告诉我";
  todo.state="tracking";todo.projectId=local.id;todo.target=local.target;
  const candidate={id:"gitlab-merge:https://git.example.test/team/wiki/-/merge_requests/8",mergeCommit:merge,summary:"alice/wiki → develop，人工合入"};
  local.activity={version:"merge",checkedAt:1,unavailable:[],sources:{mergeCandidates:[candidate]}};
  const sent:string[]=[];
  cli.call=async args=>{sent.push(args[args.indexOf("--content")+1]!);return {errcode:0};};
  const record={id:"receipt:prod",summary:"production "+release,deployment:{environment:"production",revision:release,status:"passed",at:"2026-11-08T08:00:00Z"}};
  let deployed=false;
  host.control=async(_a,prompt)=>{
    const input=JSON.parse(prompt);
    if (!input.mergeDiffs.length) return {...empty(),contextRequests:[{kind:"mergeDiff",projectId:local.id,candidateId:candidate.id}]};
    const diff=input.mergeDiffs[0];assert.match(diff.excerpt,/titleWeight = 3/);
    const result=lifecycleResult(input);
    result.lifecycleReview!.deploymentNotice={messageId:m.id,quote:"生产上线后告诉我"};
    const text=deployed?"该修复已部署到生产。":"标题权重改为 3。";
    result.automaticReply={text,confidence:1,messageIds:[m.id],deploymentEvidenceId:deployed?record.id:undefined,
      claims:[{text,sourceIds:deployed?[diff.id,record.id]:[diff.id]}]};
    return result;
  };
  host.verifyReply=async(_a,prompt)=>{
    const input=JSON.parse(prompt);assert.match(prompt,/titleWeight = 3/);
    assert.deepEqual(input.verifiedMerges,deployed?[merge]:[]);
    return {confidence:1,supported:true,lowRisk:true,alreadyAnswered:false,waitRequested:false,recipientClear:true,reason:"对应原问题和项目证据"};
  };
  const review=()=>w.controller.run(undefined,undefined,undefined,reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!);
  await review();assert.equal(sent.length,1);assert.equal(todo.deploymentNotice?.replyId,undefined);
  deployed=true;local.activity.sources.remoteRecords=[record];local.activity.version="deploy";
  await writeFile(baseFile,JSON.stringify({id:"f".repeat(40)}));
  await assert.rejects(review(),/部署版本未包含/);assert.equal(sent.length,1);
  await writeFile(baseFile,JSON.stringify({id:merge}));
  await review();assert.equal(sent.length,2);assert.match(sent[1]!,/生产/);
  assert.equal(w.s.replies.find(r=>r.id===todo.deploymentNotice?.replyId)?.state,"sent");
  assert.equal(todo.state,"tracking");assert.equal(todo.pullRequest,undefined);assert.equal(starts.length,0);
});

test("a retry loses access to a closed project and discards its selectors before a fresh investigation",async t=>{
  const {w,p,host,local}=await fixture(t);
  const m=message("project-closed-during-retry");w.s.messages.push(m);
  host.control=async(_a,prompt)=>{if(!JSON.parse(prompt).projects.some((p:any)=>p.description))return {...empty(),contextRequests:[{kind:"project",id:local.id}]};throw Error("interrupted");};
  await assert.rejects(w.controller.run(),/interrupted/);
  host.projects=async()=>[];contextState(p).messageRetries![m.id]!.nextAttemptAt=0;
  host.control=async()=>{throw Error("stale context must not reach the model");};
  await assert.rejects(w.controller.run(),/项目不存在或已关闭/);
  assert.deepEqual(contextState(p).retrievalPlans,{});assert.equal(w.s.todos.length,0);
  contextState(p).messageRetries![m.id]!.nextAttemptAt=0;
  host.control=async(_a,prompt)=>{assert.deepEqual(JSON.parse(prompt).projectActivities,{});return empty();};
  await w.controller.run();assert.ok(w.s.triaged.includes(m.id));
});

test("deployment follow-up records an explicit withdrawal and rejects a policy document as delivery proof",async t=>{
  const {w,p,host,local}=await fixture(t);const todo=addLifecycleTodo(w,p,"withdraw-notice");
  const original=w.s.messages.find(m=>m.id===todo.messageIds[0])!;original.text="上线后通知我";
  todo.deploymentNotice={messageId:original.id,quote:original.text};
  const withdrawal={...original,id:"withdrawn",seq:original.seq+1,text:"不需要再通知我上线了"};
  w.s.messages.push(withdrawal);w.s.triaged.push(withdrawal.id);
  host.control=async(_a,prompt)=>{const result=lifecycleResult(JSON.parse(prompt));
    result.lifecycleReview!.deploymentNoticeWithdrawn={messageId:withdrawal.id,quote:withdrawal.text};return result;};
  await w.controller.run(undefined,undefined,undefined,reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!);
  const {noticePending}=await import("../src/todo-tracking.js");
  const {noticeDeployment}=await import("../src/deployment-notice.js");
  assert.equal(noticePending(w.s,todo),false);assert.equal(todo.deploymentNotice.withdrawn?.messageId,withdrawal.id);
  const policy={id:"doc-policy",summary:"部署流程",document:{role:"policy" as const,excerpt:true as const,path:"release.md",commit:"c".repeat(40)}};
  local.activity={checkedAt:1,unavailable:[],sources:{remoteRecords:[policy]}};
  assert.equal(noticeDeployment(local.activity,todo,policy.id),undefined);
});

test("closing the project removes its cached activity from both closure and lifecycle model input", async t => {
  const { host, todo, local, review } = await closureFixture(t);
  todo.projectId = local.id;
  local.activity = { checkedAt: 1, version: "cache", unavailable: [], sources: { remote: [{id:"origin:closed",summary:"closed-project-evidence"}] } };
  host.projects = async () => [];
  const modes: string[] = [];
  host.reviewClosure = async (_assistant, prompt) => {
    modes.push(JSON.parse(prompt).mode);
    assert.doesNotMatch(prompt, /closed-project-evidence/);
    return {decision:"continue",reason:"继续复核事项"};
  };
  host.control = async (_assistant, prompt) => {
    const input = JSON.parse(prompt);
    modes.push(input.mode);
    assert.deepEqual(input.projectActivities, {});
    return lifecycleResult(input);
  };
  await review();
  assert.deepEqual(modes, ["closure-review","lifecycle-event"]);
  assert.equal(todo.state, "pending");
});

test("a previously persisted progress reply suppresses the same evidence after upgrade", async t => {
  const {w, p, local, host, cli, root} = await fixture(t);
  const todo = addLifecycleTodo(w,p,"existing-progress");
  const sourceId = todo.messageIds[0]!;
  todo.projectId = local.id;
  todo.target = local.target;
  local.profile = {available:true,summary:"设备接入",sources:[],fingerprint:"device",updatedAt:1};
  const record = {id:"origin:"+"a".repeat(40),summary:"已修复超时"};
  local.activity = {checkedAt:1,version:"old",sources:{remote:[record]},unavailable:[]};
  const {createHash} = await import("node:crypto");
  const previousKey = ["owner",todo.id,todo.chatId,[sourceId],[[record.id,{projectId:local.id,...record}]]];
  const id = "answer:update:" + createHash("sha256").update(JSON.stringify(previousKey)).digest("hex");
  w.s.replies.push({id,runId:id,chatId:todo.chatId,at:[todo.senderId],text:"已修复超时",state:"unknown"});
  await w.store.save();
  const reopened = new Store(root);
  await reopened.load();
  w.s.replies = reopened.state.replies;
  host.control = async (_assistant,prompt) => ({
    ...lifecycleResult(JSON.parse(prompt)),
    automaticReply:{messageIds:[sourceId],text:"超时已经修复",confidence:1,claims:[{text:"修复记录",sourceIds:[record.id]}]},
  });
  host.verifyReply = async () => { throw Error("不应再次复核相同进展"); };
  cli.call = async () => { throw Error("不应再次发送"); };
  await w.controller.run(undefined,undefined,undefined,reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!);
  assert.deepEqual(w.s.replies.map(r=>[r.id,r.state]),[[id,"unknown"]]);
});

test("closure can use the original conversation when the project catalog is offline", async t => {
  const {host, local, todo, review, resolution} = await closureFixture(t);
  todo.projectId = local.id;
  local.activity = {checkedAt:1,unavailable:[],sources:{remote:[{id:"cached",summary:"上次采样"}]}};
  host.projects = async () => { throw Error("catalog offline"); };
  host.reviewClosure = async (_assistant, prompt) => {
    assert.equal(JSON.parse(prompt).projectActivity, undefined);
    return {decision:"close",reason:"本人已明确答复，已核对后续会话",resolutionSeq:resolution.seq};
  };
  await review();
  assert.equal(todo.state, "closed");
});

test("native SSH credential admission masks the password and retrieves the exact secret after reload", async t => {
  const {w, local, root} = await fixture(t);
  const handlers = new Map<string, any>();
  const dsh = new DshHost({
    on: (key: string, fn: any) => handlers.set(key,fn),
    tokenMeter: {measure: () => ({totalTokens: 0}), estimateMessage: () => 1},
    llm: {resolveModelInfo: async () => ({context:{contextWindow:131072}})},
    sessionController: {agents: {}},
    agentPresets: {serviceFor: () => undefined}
  },root,resolve("."));
  const {ControllerCredentials} = await import("../src/controller-credentials.js");
  const secrets = new Map<string,string>();
  const credentials = new ControllerCredentials(w, async (owner,ref) => {
    const key = owner + ref;
    return {setPassword: async value => { secrets.set(key,value); }, getPassword: async () => secrets.get(key) ?? null,
      deleteCredential: async () => secrets.delete(key)};
  });
  const second = {...local,id:randomUUID(),name:"Beta"};
  w.s.projects.push(second);
  dsh.onControllerInput((_session,text,id) => credentials.prepare(text,id));
  const step = async (session: string, text: string, rpcId?: string) => {
    dsh.bindControllerContext(session,async () => ({text:"{}",limit:5000}));
    const input = {kind:"enter",messages:[{id:randomUUID(),role:"user",source:{kind:"user",rpcId},content:[{type:"text",text}]}]};
    const agent = {
    model: {select() {}, current: () => ({provider:"test",model:"test"})},id: session,session:{},ctx:{tools:{restrict(){},guard(){}}}};
    return (await handlers.get("agent/pre-step")({agent,signal:new AbortController().signal},async () => input)).messages[0].content[0].text;
  };
  const secret = "a test@$&'42";
  const line = `请记住，生产排查 ${local.name} Beta 默认用 192.0.2.10:2201 用户名 ops 密码"${secret}" 查询日志`;
  const masked = await step("one",line);
  assert.ok(!masked.includes(secret)); assert.match(masked,/工作台回执/);
  assert.equal(await credentials.passwordFor(local),secret);
  assert.equal(await credentials.passwordFor(second),secret);
  assert.ok(!(await readFile(join(root,"state.json"),"utf8")).includes(secret));
  const {availableProjects} = await import("../src/controller-progression.js");
  const candidate = (await availableProjects(w)).find(p => p.id === local.id);
  assert.deepEqual(candidate?.sshLogin,{host:"192.0.2.10",port:2201,username:"ops"});
  assert.ok(!JSON.stringify(candidate).includes(secret));
  const old = second.sshLogin!.ref;
  await w.store.load();
  const after = w.project(local.id);
  assert.match(await step("two","/ssh-credential " + after.name),/已从DSH 原生凭据读取/);
  assert.equal(await credentials.passwordFor(after),secret);
  await step("two",`更新 ${after.name} 192.0.2.11 用户名 ops 密码 new@'42`);
  assert.equal(await credentials.passwordFor(after),"new@'42");
  assert.equal(await credentials.passwordFor(w.project(second.id)),secret);
  assert.equal(w.project(second.id).sshLogin!.ref,old);
  const internal = await step("two",line,"amr-notice:1");
  assert.ok(!internal.includes(secret)); assert.equal(await credentials.passwordFor(after),"new@'42");
  w.s.account!.username = "other";
  await assert.rejects(credentials.passwordFor(after),/不可用/);
  assert.doesNotMatch(await step("two","/ssh-credential " + after.name),/已从DSH 原生凭据读取/);
});

test("legacy SSH import requires an active owner's native memory and masks historic model evidence", async t => {
  const {w, p, local} = await fixture(t);
  const {ControllerCredentials, LoginRedactions} = await import("../src/controller-credentials.js");
  const mask = new LoginRedactions();
  w.host.protectLegacyLogin = text => mask.observe(text);
  const values = new Map<string,string>();
  const credentials = new ControllerCredentials(w,async (_owner,id) => ({
    setPassword:async value => {values.set(id,value);}, getPassword:async () => values.get(id) ?? null,deleteCredential:async () => values.delete(id)
  }));
  const secret = "旧-TEST$123!";
  const source = {...message("native:session-1:16","bot:" + p.id),senderId:"owner",
    text:`请记住，以后排查${local.name} 生产问题默认用 192.0.2.40:5222 用户名alice 密码${secret} 采集日志`};
  w.s.messages.push(source);
  p.controller!.memories.push({fact:"生产排查",status:"forgotten",messageIds:[source.id]});
  await credentials.importConfirmed();assert.equal(values.size,0);
  p.controller!.memories.at(-1)!.status = "active";
  source.senderId = "other";await credentials.importConfirmed();assert.equal(values.size,0);
  const duplicate = {...message("other-evidence"), text:"采集报告 alice/" + secret + "，已核查。"};
  const unrelated = {...message("other-text"), text:"普通业务片段 " + secret.slice(0,3)};
  w.s.messages.push(duplicate,unrelated);
  w.event("triage","现场总结", "口令：" + secret);
  source.senderId = "owner";await credentials.importConfirmed();
  assert.match(duplicate.text,/alice\/〔已隐藏〕/);
  assert.equal(unrelated.text,"普通业务片段 " + secret.slice(0,3));
  assert.equal(w.s.events.find(e=>e.title==="现场总结")!.detail,"口令：〔已隐藏〕");
  // A profile upgraded by the first release already has a masked source and an OS entry.
  p.controller!.maskedLegacySshInputs = [];
  duplicate.text = "旧识别记录 alice " + secret;
  await credentials.importConfirmed();
  assert.equal(duplicate.text,"旧识别记录 alice 〔已隐藏〕");
  assert.equal(await credentials.passwordFor(local),secret);
  assert.ok(!source.text.includes(secret));
  const model = JSON.parse(mask.document(JSON.stringify({history:[{text:secret}],memories:[{fact:"默认采集日志"}]})));
  assert.equal(model.history[0].text,"〔已隐藏〕");assert.equal(model.memories[0].fact,"默认采集日志");
  assert.ok(mask.inSession([{content:[{text:"口令为 " + secret}]}]));
});

test("the desktop plugin explicitly requires DSH's native credential service", async () => {
  const {inject} = await import("../src/index.js");
  assert.ok(inject.includes("credentials"));
});

test("SSH admission fails closed for an ambiguous target, incomplete password or locked vault", async t => {
  const { w, local } = await fixture(t);
  const { ControllerCredentials, redactLogin } = await import("../src/controller-credentials.js");
  const credentials = new ControllerCredentials(w, async () => { throw Error("locked"); });
  const base = `保存 ${local.name} 192.0.2.8 用户名 tester 密码`;
  for (const input of [base + ':"partial secret', base + ":\nnextLineSecret",base + "one 192.0.2.9"]) {
    assert.doesNotMatch(redactLogin(input),/partial|secret|nextLine/i);
    assert.match(await credentials.prepare(input,"bad"),/未保存/);
    assert.equal(local.sshLogin,undefined);
  }
  await assert.rejects(credentials.prepare(base + "valid","locked"),/未确认保存/);
  assert.equal(local.sshLogin,undefined);
});

test("a new retest update links to the passive item without issuing the proposed reply, owner notice or worker", async t => {
  const {w, host, local, p, starts} = await fixture(t);
  const todo = addLifecycleTodo(w,p,"retest");
  todo.projectId = local.id;
  todo.target = local.target;
  todo.feedbackOnly = true;
  todo.progression = {phase:"waiting", inputKey:"original", nextStep:"等来源复测"};
  const update = message("retest-update");
  w.s.messages.push(update);
  host.control = async (_a,prompt) => {
    const input = JSON.parse(prompt);
    if (!input.existingTodos.length) {
      assert.ok(input.todoCandidates.some((row:any) => row.id === todo.id && row.feedbackOnly));
      return {...empty(), contextRequests:[{kind:"todo", id:todo.id}]};
    }
    return {...empty(), items:[{...draft(update), todoId:todo.id}], ownerAttention:{summary:"来源复测需要重新核对。",counterpart:"来源用户",need:"确认复测结果。",recommendation:["核对复测记录。"],action:"请重新核对",reason:"再跑一次"},
      automaticReply:{messageIds:[update.id],text:"再跑一次",confidence:1,claims:[{text:"再跑一次",sourceIds:[update.id]}]}};
  };
  await w.controller.run();
  await w.controller.advance();
  assert.ok(todo.messageIds.includes(update.id));
  assert.ok(w.s.triaged.includes(update.id));
  assert.equal(w.s.todos.length,1);
  assert.equal(todo.progression.phase,"waiting");
  assert.equal(starts.length,0);
  assert.equal(w.s.replies.length,0);
  assert.ok(!w.s.channelNotices?.length);
});

test("todo review and independent supervision report overlapping activity and clear on completion", async t => {
  const {w, p, host} = await fixture(t);
  const todo = addLifecycleTodo(w, p, "live-review");
  const reviewEntered = deferred(), finishReview = deferred(), finishObservation = deferred();
  host.control = async (_assistant, prompt) => {
    reviewEntered.resolve();
    await finishReview.promise;
    return lifecycleResult(JSON.parse(prompt));
  };
  const event = reconcileLifecycle(w.s, p, () => false).pending[todo.id]!;
  const review = w.controller.run(undefined, undefined, undefined, event);
  await reviewEntered.promise;
  w.observeRuns = async () => finishObservation.promise;
  const supervision = w.controller.supervise();
  try {
    assert.equal(w.controller.activity?.kind, "review");
    assert.equal(w.controller.activity?.todoId, todo.id);
    assert.equal(w.controller.backgroundActivity?.supervising, true);
  } finally {
    finishReview.resolve();
    await review;
    finishObservation.resolve();
    await supervision;
  }
  assert.equal(w.controller.activity, undefined);
  assert.equal(w.controller.backgroundActivity?.supervising, false);
});

test("independent reviews publish and refill slots while a slow review and an owner conversation overlap", {timeout:10000}, async t => {
  const {w, p, host, starts} = await fixture(t);
  p.controller!.maxWorkers = 2;
  p.controller!.reviewConcurrency = 2;
  const todos = ["slow", "fast", "next", "same-chat"].map((id, i) => {
    const todo = addLifecycleTodo(w, p, id);
    todo.chatId = i === 3 ? "slow" : id;
    w.s.messages.find(m => m.id === todo.messageIds[0])!.chatId = todo.chatId;
    if (i < 3) w.s.chats.push({...w.s.chats[0]!, id, name:id});
    return todo;
  });
  const state = reconcileLifecycle(w.s,p,()=>false);
  for (const [i,todo] of todos.entries()) state.pending[todo.id]!.nextAttemptAt = i;
  const slow = deferred(), release = deferred(), third = deferred();
  const calls: string[] = [], concurrent = new Set<string>();
  const records: string[] = [];
  const history = new Map<string, any[]>();
  p.chatSessionId = "native-parallel";
  contextState(p).sessions = [{id:p.chatSessionId, startedAt:Date.now()}];
  host.controllerHistory = async id => history.get(id) ?? [];
  host.controllerRecord = async (id,text,key) => {
    records.push(key!);
    history.set(id,[...(history.get(id) ?? []),{id:id+":1",role:"assistant",text,time:Date.now()}]);
  };
  host.createControllerSession = async (_a,id) => id!;
  host.summarizeController = async () => "已归档";
  host.control = async (_assistant,prompt,_signal,_instructions,output) => {
    const input = JSON.parse(prompt);
    if (!input.event) return empty();
    const id = input.event.todoId, chat = input.existingTodos[0].chatId;
    assert.ok(!concurrent.has(chat));
    concurrent.add(chat);
    assert.ok(concurrent.size <= 2);
    calls.push(id);
    try {
      if (id === "slow") {
        output?.("slow-only");
        slow.resolve();
        await release.promise;
      } else if (id === "next") {
        assert.ok(todos[1]!.review, "fast result was published before slow finished");
        third.resolve();
      }
      return lifecycleResult(input);
    } finally { concurrent.delete(chat); }
  };
  const processing = w.controller.drain();
  try {
    await Promise.all([slow.promise, third.promise]);
    assert.equal(w.controller.activity?.output, "slow-only");
    await w.controller.run("请记录这条说明");
    assert.equal(todos[0]!.review, undefined);
    assert.equal(todos[3]!.review, undefined);
    // A paused item cannot apply its late model answer.
    todos[0]!.autoAdvance = false;
  } finally { release.resolve(); await processing; }
  await (w.controller as any).maintenance;
  assert.equal(todos[0]!.review, undefined);
  assert.equal(new Set(calls).size, 4);
  assert.equal(calls.length, 4);
  assert.equal(state.completed.length, 3);
  assert.deepEqual(records.filter(key => key.startsWith("round:")).sort(), state.completed.map(id => "round:" + id).sort());
  assert.equal(starts.length, 0);
  assert.deepEqual(w.controller.backgroundActivity?.reviewIds, []);
});

for(const paused of [false,true])test(`released review slots recheck newly ready focus before captured ordinary work: paused=${paused}`,async t=>{
  const {w,p,host}=await fixture(t);p.controller!.reviewConcurrency=1;
  const todos=['first','ordinary','later','recovered'].map(id=>{
    const todo=addLifecycleTodo(w,p,id);todo.chatId=id;w.s.messages.find(m=>m.id===todo.messageIds[0])!.chatId=id;
    w.s.chats.push({...w.s.chats[0]!,id,name:id});return todo;
  });
  const state=reconcileLifecycle(w.s,p,()=>false);todos.forEach((todo,i)=>state.pending[todo.id]!.nextAttemptAt=i===3?Date.now()+3600000:i);
  const entered=deferred(),release=deferred();const calls:string[]=[];
  host.control=async(_a,json)=>{const input=JSON.parse(json);calls.push(input.event.todoId);if(input.event.todoId==='first'){entered.resolve();await release.promise;}return lifecycleResult(input);};
  const processing=w.controller.drain();await entered.promise;
  contextState(p).todoPriority=['recovered'];state.pending.recovered!.nextAttemptAt=0;if(paused)todos[3]!.autoAdvance=false;
  release.resolve();await processing;
  assert.deepEqual(calls,paused?['first','ordinary','later']:['first','recovered','ordinary','later']);
  assert.equal(new Set(calls).size,calls.length);
});

test('a newly focused review cannot overlap another review in its source chat',async t=>{
  const {w,p,host}=await fixture(t);p.controller!.reviewConcurrency=2;
  const todos=['slow','fast','third','recovered'].map((id,i)=>{
    const todo=addLifecycleTodo(w,p,id);todo.chatId=i===3?'slow':id;w.s.messages.find(m=>m.id===todo.messageIds[0])!.chatId=todo.chatId;
    if(i<3)w.s.chats.push({...w.s.chats[0]!,id,name:id});return todo;
  });
  const state=reconcileLifecycle(w.s,p,()=>false);todos.forEach((todo,i)=>state.pending[todo.id]!.nextAttemptAt=i===3?Date.now()+3600000:i);
  const slow=deferred(),fast=deferred(),releaseSlow=deferred(),releaseFast=deferred(),third=deferred();const active=new Set<string>(),calls:string[]=[];
  host.control=async(_a,json)=>{const input=JSON.parse(json),id=input.event.todoId,chat=w.s.todos.find(t=>t.id===id)!.chatId;
    assert.ok(!active.has(chat));active.add(chat);assert.ok(active.size<=2);calls.push(id);
    try{if(id==='slow'){slow.resolve();await releaseSlow.promise;}if(id==='fast'){fast.resolve();await releaseFast.promise;}if(id==='third')third.resolve();return lifecycleResult(input);}finally{active.delete(chat);}
  };
  const processing=w.controller.drain();await Promise.all([slow.promise,fast.promise]);
  contextState(p).todoPriority=['recovered'];state.pending.recovered!.nextAttemptAt=0;releaseFast.resolve();
  try{await third.promise;assert.ok(!calls.includes('recovered'));}finally{releaseSlow.resolve();await processing;}
  assert.equal(calls.filter(id=>id==='recovered').length,1);
});

for(const mode of ['valid','conflict','invalid'] as const)test(`only a unique valid nested progress reply is lifted without changing its facts: ${mode}`,async()=>{
  const {controllerResultCandidate,controllerResultSchema}=await import('../src/controller-schema.js');
  const reply={messageIds:['m'],text:'已核对代码，尚未核实部署',confidence:.92,claims:[{text:'代码已核对',sourceIds:['run']}]};
  const nested={...empty(),lifecycleReview:{todoId:'one',summary:'已核对',nextStep:'等待现场回执',needsAttention:false,automaticReply:mode==='invalid'?{...reply,confidence:2}:reply},...(mode==='conflict'?{automaticReply:{...reply,text:'另一条答复'}}:{})};
  const before=structuredClone(nested),candidate=controllerResultCandidate(nested),parsed=controllerResultSchema.safeParse(candidate);
  assert.deepEqual(nested,before);assert.equal(parsed.success,mode==='valid');
  if(parsed.success){assert.deepEqual(parsed.data.automaticReply,reply);assert.ok(!Object.hasOwn(parsed.data.lifecycleReview!,'automaticReply'));}
});

test("pending merge decisions notify once per head and obsolete queued reminders are cancelled", async t => {
  const {w,p,local} = await fixture(t);
  p.bot = {channelId:"channel",appId:"bot",mode:"local",state:"offline",generation:"g"};
  const todo = addLifecycleTodo(w,p,"merge-notice");
  todo.projectId = local.id;
  const {applyLinkedRequest} = await import("../src/pull-request-tracking.js");
  const request = {url:"https://example.test/repo/merge_requests/1",branch:"work",targetBranch:"develop",
    commit:"a".repeat(40),state:"open" as const,deployments:[]};
  applyLinkedRequest(todo,request);
  w.queueMergeReview(todo,local);
  w.queueMergeReview(todo,local);
  assert.equal(w.s.channelNotices!.length,1);
  applyLinkedRequest(todo,{...request,commit:"b".repeat(40)});
  w.queueMergeReview(todo,local);
  await w.flushControllerNotices();
  assert.deepEqual(w.s.channelNotices!.map(n=>n.state),["cancelled","pending"]);
  todo.mergeApprovals = [{...todo.pullRequest!,projectId:local.id,id:"approval",owner:"owner",approvedAt:Date.now(),state:"queued"}];
  w.queueMergeReview(todo,local);
  await w.flushControllerNotices();
  assert.deepEqual(w.s.channelNotices!.map(n=>n.state),["cancelled","cancelled"]);
});

test("a 117-item backlog fills two review slots and drains with periodic yields", {timeout:10000}, async t => {
  const {w,p,host} = await fixture(t);
  p.controller!.maxWorkers = 3;
  p.controller!.reviewConcurrency = 2;
  for (let i = 0; i < 117; i++) {
    const todo = addLifecycleTodo(w,p,"backlog-" + i);
    todo.chatId = "chat-" + (i % 12);
    if (i < 12) w.s.chats.push({...w.s.chats[0]!, id:todo.chatId});
    w.s.messages.at(-1)!.chatId = todo.chatId;
  }
  const started = deferred(), release = deferred();
  let active = 0, peak = 0;
  host.control = async (_assistant, prompt) => {
    active++;
    peak = Math.max(active, peak);
    if (active === 2) started.resolve();
    try {
      await release.promise;
      return lifecycleResult(JSON.parse(prompt));
    } finally { active--; }
  };
  const first = w.controller.drain(), duplicate = w.controller.drain();
  try {
    await started.promise;
    assert.equal(w.controller.backgroundActivity?.reviewIds.length, 2);
    assert.equal(first, duplicate);
  } finally { release.resolve(); await first; }
  assert.equal(peak, 2);
  assert.equal(lifecycleState(p).completed.length, 117);
  assert.equal(Object.keys(lifecycleState(p).pending).length, 0);
});

test("persistent review failures yield capacity until new business evidence arrives", async t => {
  const {w,p,host} = await fixture(t);
  const todo = addLifecycleTodo(w,p,"repeated-failure");
  const event = reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  event.attempts = 33;
  host.control = async () => { throw Error("model unavailable"); };
  const started = Date.now();
  await assert.rejects(w.controller.run(undefined,undefined,undefined,event), /model unavailable/);
  assert.equal(event.attempts, 34);
  assert.ok(event.nextAttemptAt >= started + 3600000 && event.nextAttemptAt <= Date.now() + 3600000);
  assert.equal(nextLifecycleEvent(p), undefined);
  todo.detail = "已提供新的复现条件";
  reconcileLifecycle(w.s,p,()=>false);
  assert.equal(nextLifecycleEvent(p)?.attempts, 0);
  assert.notEqual(nextLifecycleEvent(p)?.id, event.id);
});

test('HikBot follow-up refers to the submitted notices in both native and extraction contexts', async t => {
  const {w, host, p, local, starts} = await fixture(t);
  const now = Date.now(), generation = 'binding';
  p.chatSessionId = 'active';
  p.bot = {channelId:'one', appId:'bot', mode:'local', state:'online', generation};
  const note = {id:'a', projectId:p.id, appId:'bot', generation, state:'queued' as const, text:'请审查 Excel 草稿', createdAt:now-2000};
  w.s.channelNotices = [];
  for (const [index, title] of ['Excel 草稿','ILR 单深位'].entries()) {
    const target = {projectId:local.id, todoId:'todo'+index, url:'https://git/project/-/merge_requests/'+(index+1), branch:'work-'+index, targetBranch:'develop', commit:String(index+1).repeat(40)};
    w.s.todos.push({...draft(message('origin'+index)), title, id:target.todoId, target:local.target, chatId:'group', senderId:'alice', senderName:'Alice', projectId:local.id, state:'tracking', createdAt:now-3000, pullRequest:target, requestTracking:{...target,state:'open',deployments:[]}});
    w.s.channelNotices.push({...note, id:'notice'+index, text:'请审查 '+title, mergeReview:target});
  }
  w.s.channelNotices.push({...note,state:'pending',text:'排队之前'}, {...note,state:'unknown',text:'未确认发送'},
    {...note,native:true,text:'仅在 DSH'}, {...note,generation:'prior',text:'旧绑定'}, {...note,projectId:local.id,text:'其他项目'},
    {...note,appId:'other',text:'其他应用'}, {...note,createdAt:now-9*86400000,text:'过期通知'});
  let provider: Parameters<NonNullable<Host['bindControllerContext']>>[1] | undefined;
  host.bindControllerContext = (_id, callback) => { provider = callback; };
  w.controller.sessions.bind('active');
  let native:any, extracted:any;
  host.controllerChat = async (_a,_id,text,_signal,_binding,hikbot) => {
    assert.equal(text,'帮我合入这两个分支到develop');
    native = JSON.parse((await provider!(text,{limit:100000,hikbot})).text);
    w.s.channelNotices!.push({...note,text:'本轮之后发送',queuedAt:Date.now()+1000});
  };
  host.control = async (_a, prompt) => {extracted = JSON.parse(prompt); return empty();};
  await w.botCommand(p,{id:'incoming',sender:'owner',session:'owner',text:'帮我合入这两个分支到develop',unsupported:false});
  for (const input of [native,extracted]) {
    assert.deepEqual(input.hikbotHistory?.map((row:any)=>[row.text,row.mergeReview?.branch,row.mergeReview?.targetBranch]),[
      ['请审查 Excel 草稿','work-0','develop'],['请审查 ILR 单深位','work-1','develop']]);
    assert.deepEqual(input.hikbotHistory.map((row:any)=>row.mergeReview.todoId),['todo0','todo1']);
  }
  assert.equal(extracted.newMessages.length,1);
  const later = (await provider!('再说一下',{limit:100000,hikbot:{generation,receivedAt:Date.now()+2000}})).text;
  const laterRows = JSON.parse(later).hikbotHistory;
  assert.ok(laterRows.some((r:any) => r.role === 'user' && r.text === '帮我合入这两个分支到develop'));
  w.s.todos[0]!.requestTracking!.commit = 'f'.repeat(40);
  const changed = JSON.parse((await provider!('上一版',{limit:100000,hikbot:{generation,receivedAt:Date.now()+2000}})).text);
  assert.equal(changed.hikbotHistory.find((r:any) => r.mergeReview?.todoId === 'todo0').mergeReview.status,'superseded');
  p.bot.generation = 'rebound';
  const rebound = JSON.parse((await provider!('继续',{limit:100000,hikbot:{generation,receivedAt:Date.now()+2000}})).text);
  assert.deepEqual(rebound.hikbotHistory,[]);
  assert.equal(starts.length,0);
  assert.equal(w.s.todos.length,2);
  assert.equal(JSON.parse((await provider!('本机新对话',{limit:100000})).text).hikbotHistory,undefined);
});

test('background messages and reviews independently retrieve and publish across a slow opposite lane', {timeout:10000}, async t => {
  for (const slowLane of ['messages','review'] as const) await t.test(slowLane, async t => {
    const {w,p,host} = await fixture(t);
    const todo = addLifecycleTodo(w,p,'independent');
    const source = message('incoming-independent');
    w.s.messages.push(source);
    const messageEntered = deferred(), reviewEntered = deferred(), release = deferred(), fastCommitted = deferred();
    host.control = async (_a,prompt) => {
      const input = JSON.parse(prompt);
      const review = !!input.event;
      (review ? reviewEntered : messageEntered).resolve();
      if ((review ? 'review' : 'messages') === slowLane) await release.promise;
      return review ? lifecycleResult(input) : empty();
    };
    const task = w.controller.drain();
    try {
      await Promise.all([messageEntered.promise,reviewEntered.promise]);
      for (let n=0;n<100;n++) {
        if (slowLane === 'messages' ? todo.review : w.s.triaged.includes(source.id)) {fastCommitted.resolve(); break;}
        await new Promise(resolve=>setTimeout(resolve,5));
      }
      await Promise.race([fastCommitted.promise,new Promise((_,reject)=>setTimeout(()=>reject(Error('fast lane waited for the slow lane')),1000))]);
      assert.ok(slowLane === 'messages' ? !w.s.triaged.includes(source.id) : !todo.review);
    } finally { release.resolve(); await task; }
    assert.ok(todo.review);
    assert.ok(w.s.triaged.includes(source.id));
  });
});

test('overlapping message and review results cannot overwrite a changed todo', {timeout:10000}, async t => {
  for (const slowLane of ['messages','review'] as const) await t.test(slowLane, async t => {
    const {w,p,host} = await fixture(t);
    const todo = addLifecycleTodo(w,p,'shared-state');
    const source = {...message('owner-update'),text:'补充设备信息，请据此更新原事项'};
    w.s.messages.push(source);
    const entered = deferred(), release = deferred();
    host.control = async (_a,prompt) => {
      const input = JSON.parse(prompt);
      const lane = input.event ? 'review' : 'messages';
      if (lane === 'messages' && !input.existingTodos.length)
        return {...empty(),contextRequests:[{kind:'todo',id:todo.id}]};
      if (lane === slowLane) {entered.resolve(); await release.promise;}
      return lane === 'review' ? lifecycleResult(input)
        : {...empty(),items:[{...draft(source),todoId:todo.id,detail:'本人确认的新设备信息'}]};
    };
    const event = reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
    const review = () => w.controller.run(undefined,undefined,undefined,event);
    const messages = () => w.controller.run();
    const slow = (slowLane === 'review' ? review() : messages()).then(()=>undefined,e=>e as Error);
    await entered.promise;
    try { await (slowLane === 'review' ? messages() : review()); }
    finally {release.resolve();}
    const error = await slow;
    assert.ok(error instanceof Error);
    assert.match(error.message,/变化|过期/);
    if (slowLane === 'review') {
      assert.equal(todo.detail,'本人确认的新设备信息');
      assert.equal(todo.review,undefined);
      assert.ok(w.s.triaged.includes(source.id));
      assert.ok(!lifecycleState(p).completed.includes(event.id));
    } else {
      assert.ok(todo.review);
      assert.notEqual(todo.detail,'本人确认的新设备信息');
      assert.ok(!w.s.triaged.includes(source.id));
      assert.ok(contextState(p).messageRetries?.[source.id]);
    }
  });
});

test('a completed message lane can admit another input while reviews remain in flight', {timeout:10000}, async t => {
  const {w,p,host} = await fixture(t);
  const todo = addLifecycleTodo(w,p,'still-reviewing');
  const reviewEntered = deferred(), releaseReview = deferred();
  host.control = async (_a,prompt) => {
    const input = JSON.parse(prompt);
    if (input.event) {reviewEntered.resolve();await releaseReview.promise;return lifecycleResult(input);}
    return empty();
  };
  w.s.messages.push(message('first-independent-input'));
  const first = w.controller.drain();
  await reviewEntered.promise;
  for(let i=0; i<100 && !w.s.triaged.includes('first-independent-input'); i++) await new Promise(r=>setTimeout(r,5));
  w.s.messages.push(message('second-independent-input'));
  const second = w.controller.drain();
  try {
    for(let i=0; i<100 && !w.s.triaged.includes('second-independent-input'); i++) await new Promise(r=>setTimeout(r,5));
    assert.ok(w.s.triaged.includes('second-independent-input'));
    assert.equal(todo.review,undefined);
  } finally {releaseReview.resolve();await Promise.all([first,second]);}
});

test('message and owner conversation activity remain distinct during overlapping model calls', {timeout:10000}, async t => {
  const {w,host} = await fixture(t);
  const entered = deferred(), release = deferred(), ownerEntered = deferred(), ownerRelease = deferred();
  host.control = async (_a,prompt,_signal,_instructions,output) => {
    const input = JSON.parse(prompt);
    if (input.mode === 'message-turn') {output?.('message-output');entered.resolve();await release.promise;}
    else {output?.('owner-output');ownerEntered.resolve();await ownerRelease.promise;}
    return empty();
  };
  w.s.messages.push(message('activity-message'));
  const background = w.controller.run();
  await entered.promise;
  const owner = w.controller.run('查看当前工作');
  await ownerEntered.promise;
  try {
    assert.equal(w.controller.activity?.kind,'conversation');
    assert.equal(w.controller.activity?.output,'owner-output');
    assert.deepEqual(w.controller.currentActivities.map(a => a.output).sort(), ['message-output','owner-output']);
    release.resolve();
    // The result waits for the active owner turn to publish, retaining its own activity.
    await new Promise(r=>setImmediate(r));
    assert.equal(w.controller.activity?.output,'owner-output');
  } finally {release.resolve();ownerRelease.resolve();await Promise.all([background,owner]);}
  assert.equal(w.controller.activity,undefined);
});

test('new settings wait for both message and review models using the previous settings', {timeout:10000}, async t => {
  const {w,p,host} = await fixture(t);
  host.models = async () => [{provider:'test',id:'test-model',name:'Old'}, {provider:'test',id:'next-model',name:'Next'}];
  addLifecycleTodo(w,p,'settings-review');
  w.s.messages.push(message('settings-message'));
  const messageEntered = deferred(), reviewEntered = deferred(), messageRelease = deferred(), reviewRelease = deferred();
  const seen: string[] = [];
  host.control = async (assistant,prompt) => {
    const input = JSON.parse(prompt);
    seen.push(assistant.model);
    if (input.mode === 'message-turn') {messageEntered.resolve();await messageRelease.promise;}
    if (input.event) {reviewEntered.resolve();await reviewRelease.promise;}
    return input.event ? lifecycleResult(input) : empty();
  };
  const tasks = w.controller.drain();
  await Promise.all([messageEntered.promise,reviewEntered.promise]);
  try {
    await w.controller.configure({...config,model:'next-model',maxWorkers:1});
    messageRelease.resolve();
    for(let n=0;n<100 && !w.s.triaged.includes('settings-message');n++) await new Promise(r=>setTimeout(r,5));
    assert.equal(p.assistant.model,'test-model');
    assert.equal(p.controller!.pendingConfiguration?.model,'next-model');
  } finally {messageRelease.resolve();reviewRelease.resolve();await tasks;}
  await w.controller.run('使用新设置继续');
  assert.deepEqual(seen,['test-model','test-model','next-model']);
  assert.equal(p.controller!.maxWorkers,1);
  assert.equal(p.controller!.pendingConfiguration,undefined);
});

test('new controller lanes default to one independently of worker capacity and retain explicit settings', async t => {
  const {w,p} = await fixture(t);
  const limits = () => [p.controller!.messageConcurrency,p.controller!.reviewConcurrency,p.controller!.replyConcurrency];
  assert.deepEqual(limits(),[1,1,1]);
  assert.equal(p.controller!.maxWorkers,3);
  await w.controller.configure({...config,messageConcurrency:2,reviewConcurrency:2,replyConcurrency:2});
  await w.controller.configure({...config,maxWorkers:6});
  assert.deepEqual(limits(),[2,2,2]);
  assert.equal(p.controller!.maxWorkers,6);
});

test('configured message and review concurrency use separate limits and survive loading', {timeout:10000}, async t => {
  const {w,p,host,root} = await fixture(t);
  await w.controller.configure({...config,messageConcurrency:2,reviewConcurrency:1,maxWorkers:3});
  for(const id of ['a','b','c']) {
    w.s.chats.push({...w.s.chats[0]!,id});
    w.s.messages.push({...message('parallel-message-'+id,id),text:'请检查设备 '+id});
    const todo = addLifecycleTodo(w,p,'parallel-review-'+id);
    todo.chatId='review-'+id;
    w.s.messages.at(-1)!.chatId=todo.chatId;
    w.s.chats.push({...w.s.chats[0]!,id:todo.chatId});
  }
  const release = deferred(), ready = deferred();
  let messages=0,reviews=0,messagePeak=0,reviewPeak=0;
  host.control = async (_a,prompt) => {
    const input=JSON.parse(prompt), review=!!input.event;
    if(review) reviewPeak=Math.max(reviewPeak,++reviews);
    else messagePeak=Math.max(messagePeak,++messages);
    if(messages===2&&reviews===1)ready.resolve();
    try {await release.promise;return review?lifecycleResult(input):empty();}
    finally {if(review)reviews--;else messages--;}
  };
  const task=w.controller.drain();
  try {
    await ready.promise;
    assert.equal(w.controller.backgroundActivity?.reviewIds.length,1);
    const activities = w.controller.currentActivities;
    assert.equal(activities.filter(a => a.kind === "messages").length, 2);
    assert.equal(activities.filter(a => a.kind === "review").length, 1);
    assert.equal(new Set(activities.filter(a => a.kind === "messages").flatMap(a => a.messages.map(m => m.chatId))).size, 2);
    const account = w.s.account; w.s.account = undefined;
    assert.deepEqual(w.controller.currentActivities, []);
    w.s.account = account;
    const projectId = p.id; p.id = "changed-project";
    assert.deepEqual(w.controller.currentActivities, []);
    p.id = projectId;
  }
  finally {release.resolve();await task;}
  assert.equal(messagePeak,2);assert.equal(reviewPeak,1);
  assert.deepEqual(w.controller.currentActivities, []);
  const stored=new Store(root);await stored.load();
  assert.equal(stored.state.projects.find(p=>p.controller)!.controller!.messageConcurrency,2);
  assert.equal(stored.state.projects.find(p=>p.controller)!.controller!.reviewConcurrency,1);
  for(const field of ['messageConcurrency','reviewConcurrency']) for(const invalid of [0,3,11,1.5])
    await assert.rejects(projectRoute(w,'controller/configure',false,{...config,[field]:invalid}));
});

test('message evidence retrieval stays pending through the old limits and expires at thirty minutes', async t => {
  const {w,p,host} = await fixture(t);
  const source=message('long-evidence');w.s.messages.push(source);
  t.mock.timers.enable({apis:['setTimeout']});
  t.mock.method(AbortSignal,'timeout',(ms:number)=>{
    const timer=new AbortController();
    setTimeout(()=>timer.abort(new DOMException('timeout','TimeoutError')),ms);
    return timer.signal;
  });
  const entered=deferred();
  host.control=async(_a,_p,signal)=>{
    entered.resolve();
    return new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  };
  let settled=false;
  const pending=assert.rejects(w.controller.run(),/取证超过 30 分钟/).then(()=>{settled=true;});
  await entered.promise;
  t.mock.timers.tick(30*60000-1);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(settled,false);
  t.mock.timers.tick(1);await pending;
  assert.ok(!w.s.triaged.includes(source.id));
  assert.match(contextState(p).messageRetries![source.id]!.error!,/30 分钟/);
});

test('ordinary, focused and closure evidence readers all receive thirty-minute deadlines', async t => {
  const {w,p,host,todo}=await closureFixture(t);
  const deadlines:number[]=[];
  t.mock.method(AbortSignal,'timeout',(ms:number)=>{deadlines.push(ms);return new AbortController().signal;});
  host.control=async(_a,json)=>{
    const input=JSON.parse(json);
    return input.event?lifecycleResult(input):empty();
  };
  const {retrieveControllerRound}=await import('../src/controller-retrieval.js');
  const source=message('deadline-input');w.s.messages.push(source);
  await retrieveControllerRound(w,p,[source],new AbortController().signal);
  contextState(p).messagePriority=[source.id];
  await retrieveControllerRound(w,p,[source],new AbortController().signal);
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  event.investigationPriority=false;
  await retrieveControllerRound(w,p,[],new AbortController().signal,event);
  event.investigationPriority=true;
  await retrieveControllerRound(w,p,[],new AbortController().signal,event);
  host.reviewClosure=async()=>({decision:'continue',reason:'继续跟踪'});
  const {readClosureReview}=await import('../src/controller-closure-review.js');
  await readClosureReview(w,p,todo,event,new AbortController().signal);
  assert.equal(deadlines.filter(ms=>ms===30*60000).length,5);
  assert.equal(deadlines.filter(ms=>ms===10*60000).length,2);
  assert.equal(deadlines.length,7);
});


test("feedback-only handoff refreshes the same item and answers verified progress without a worker", async t => {
  const {w,p,host,cli,local,starts}=await fixture(t);
  const todo=addLifecycleTodo(w,p,"handoff-progress");
  todo.feedbackOnly=true;todo.projectId=local.id;todo.target=local.target;
  todo.progression={phase:"waiting",inputKey:"original",nextStep:"等复测"};
  const update={...message("handoff-new-request"),seq:2,text:"生产排期确定后请知会我，我来复测和发通知"};
  w.s.messages.push(update);
  let sends=0,checks=0;cli.call=async()=>{sends++;return {errcode:0};};
  host.verifyReply=async()=>{checks++;return {confidence:1,supported:true,lowRisk:true,alreadyAnswered:false,waitRequested:false,recipientClear:true,reason:"仅确认已知进展和交接要求"};};
  host.control=async()=>({...empty(),items:[{...draft(update),todoId:todo.id,title:"跟进生产排期与复测交接",detail:update.text,steps:["排期确定后知会来源"],suggestion:"等待生产排期，保留交接义务",acceptance:["记录通知回执"]}],
    automaticReply:{messageIds:[update.id],text:"收到，已记录生产排期知会要求。当前尚未取得生产部署回执。",confidence:1,claims:[{text:"对方要求知会排期",sourceIds:[update.id]}]}});
  askFor(host,()=>[{kind:"todo",id:todo.id}]);
  await w.controller.run();
  assert.equal(checks,1);assert.equal(sends,1);
  assert.equal(w.s.todos.length,1);assert.equal(todo.feedbackOnly,true);
  assert.equal(todo.title,"跟进生产排期与复测交接");assert.equal(todo.detail,update.text);
  assert.deepEqual(todo.acceptance,["记录通知回执"]);assert.equal(todo.action,"test");
  assert.equal(todo.progression.phase,"waiting");assert.equal(todo.progression.nextStep,"等待生产排期，保留交接义务");
  assert.ok(todo.messageIds.includes(update.id));assert.equal(starts.length,0);
  assert.equal(w.s.replies[0]?.state,"sent");
});

for(const delivery of ["draft","low-candidate","low-verifier"] as const)test(`verified progress ${delivery} becomes a pending recommendation without sending`,async t=>{
  const {w,host,cli}=await fixture(t);
  const m=message("recommended-"+delivery);w.s.messages.push(m);
  let sends=0,checks=0;cli.call=async()=>{sends++;return {errcode:0};};
  host.verifyReply=async()=>{checks++;return {confidence:delivery==="low-verifier"?.94:1,supported:true,lowRisk:true,alreadyAnswered:false,waitRequested:false,recipientClear:true,reason:"事实有来源，建议本人确认措辞"};};
  host.control=async()=>({...empty(),automaticReply:{delivery:delivery==="draft"?"draft" as const:undefined,messageIds:[m.id],text:"当前进展已记录，下一步待确认。",confidence:delivery==="low-candidate"?.94:1,claims:[{text:"来源明确提出待办",sourceIds:[m.id]}]}});
  await w.controller.run();
  const {pendingReplies}=await import("../src/reply-feedback.js");
  assert.equal(checks,1);assert.equal(sends,0);assert.equal(w.s.todos.length,0);
  assert.equal(pendingReplies(w.s).length,1);
  const reply=w.s.replies[0]!;assert.equal(reply.state,"draft");assert.equal(reply.automatic,undefined);
  assert.deepEqual(reply.recommendation?.sourceIds,[m.id]);
  await w.flushAutomaticReplies();assert.equal(sends,0);
  await w.sendMessage("owner",m.chatId,"recommendation-send-"+delivery,{text:reply.text,reply:{id:reply.id,text:reply.text}});
  assert.equal(sends,1);assert.equal(reply.state,"sent");assert.equal(pendingReplies(w.s).length,0);
});


test("a new production handoff replaces a fulfilled staging notice and retains its receipt on the same passive item",async t=>{
 const {w,p,host}=await fixture(t);const todo=addLifecycleTodo(w,p,"notice-stages");todo.feedbackOnly=true;
 const first=w.s.messages.find(m=>todo.messageIds.includes(m.id))!;first.text="测试环境上线后通知";first.seq=1;
 const delivered={...message("staging-receipt"),seq:2,own:true,senderId:"owner",text:"测试环境已上线"};
 const request={...message("production-schedule"),seq:3,text:"生产排期确定后请告诉我"};
 w.s.messages.push(delivered,request);w.s.triaged.push(delivered.id);
 todo.deploymentNotice={messageId:first.id,quote:first.text,manualReceipt:{messageId:delivered.id,quote:delivered.text}};
 const original=structuredClone(todo.deploymentNotice);
 host.control=async()=>({...empty(),items:[{...draft(request),todoId:todo.id,deploymentNotice:{messageId:request.id,quote:request.text}}]});
 askFor(host,()=>[{kind:"todo",id:todo.id},{kind:"around",messageId:request.id,before:3,after:0}]);
 await w.controller.run();
 assert.equal(todo.deploymentNotice?.messageId,request.id);assert.equal(todo.deploymentNotice?.manualReceipt,undefined);
 assert.deepEqual(todo.deploymentNoticeHistory,[original]);
 const {reviewedNotice}=await import("../src/deployment-notice.js");
 assert.equal(reviewedNotice(todo,{deploymentNotice:{messageId:first.id,quote:first.text}},[first,request,delivered],"owner")?.messageId,request.id);
 const uncertain={...todo,deploymentNotice:{messageId:first.id,quote:first.text,replyId:"uncertain-delivery"}};
 assert.equal(reviewedNotice(uncertain,{deploymentNotice:{messageId:request.id,quote:request.text}},[first,request],"owner",[{id:"uncertain-delivery",state:"unknown"}])?.messageId,first.id);
});

test("publishing a manual recommendation removes previous automatic delivery metadata",async t=>{
 const {w,host}=await fixture(t);const m=message("manual-demotion");w.s.messages.push(m);
 const {prepareAutomaticReply,recordPreparedReply}=await import("../src/automatic-reply.js");
 host.verifyReply=async()=>({confidence:1,supported:true,lowRisk:true,alreadyAnswered:false,waitRequested:false,recipientClear:true,reason:"有事实依据"});
 const candidate={messageIds:[m.id],text:"已收到",confidence:1,claims:[{text:"收到来源要求",sourceIds:[m.id]}]};
 const automatic=await prepareAutomaticReply(w,candidate,[m],[m],w.controllerSignal);recordPreparedReply(w,automatic.reply!);
 const manual=await prepareAutomaticReply(w,{...candidate,delivery:"draft"},[m],[m],w.controllerSignal);recordPreparedReply(w,manual.reply!);
 assert.equal(w.s.replies.length,1);assert.equal(w.s.replies[0]?.automatic,undefined);assert.ok(w.s.replies[0]?.recommendation);
});


test("passive lifecycle reviews can answer from a completed investigation while retaining the wait",async t=>{
 const {w,p,host,cli,local,starts}=await fixture(t);const todo=addLifecycleTodo(w,p,"passive-review-reply");
 todo.feedbackOnly=true;todo.projectId=local.id;todo.target=local.target;todo.progression={phase:"waiting",inputKey:"wait"};
 const source=w.s.messages.find(m=>todo.messageIds.includes(m.id))!;
 w.s.runs.push({id:"passive-evidence",todoIds:[todo.id],projectId:local.id,target:local.target,state:"done",createdAt:Date.now(),requestId:"read",result:"已完成字段核对，上线未核实"});
 let sends=0;cli.call=async()=>{sends++;return {errcode:0};};
 host.verifyReply=async()=>({confidence:1,supported:true,lowRisk:true,alreadyAnswered:false,waitRequested:false,recipientClear:true,reason:"根据已读调查解释进展"});
 host.control=async(_a,json)=>({...lifecycleResult(JSON.parse(json)),automaticReply:{messageIds:[source.id],text:"字段已核对，上线状态尚未核实。",confidence:1,claims:[{text:"字段已核对",sourceIds:["passive-evidence"]}]}});
 const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
 await w.controller.run(undefined,undefined,undefined,event);
 assert.equal(sends,1);assert.equal(w.s.replies[0]?.state,"sent");assert.equal(todo.progression.phase,"waiting");assert.equal(starts.length,0);
});

for(const reject of ["unsupported","recipient","wait"] as const)test(`manual reply ${reject} cannot bypass independent evidence checks`,async t=>{
 const {w,host}=await fixture(t);const m=message("draft-rejected-"+reject);w.s.messages.push(m);
 host.control=async()=>({...empty(),automaticReply:{delivery:"draft" as const,messageIds:[m.id],text:"待确认的进展答复",confidence:.9,claims:[{text:"来源进展",sourceIds:[m.id]}]}});
 host.verifyReply=async()=>({confidence:.9,supported:reject!=="unsupported",lowRisk:true,alreadyAnswered:false,waitRequested:reject==="wait",recipientClear:reject!=="recipient",reason:"保留事实或等待约束"});
 await w.controller.run();assert.equal(w.s.replies.length,0);
});

test("historical feedback backfill cannot regress the latest handoff content",async t=>{
 const {w,p,host}=await fixture(t);const todo=addLifecycleTodo(w,p,"backfill-passive");todo.feedbackOnly=true;
 const current=w.s.messages.find(m=>todo.messageIds.includes(m.id))!;
 const old={...message("older-feedback"),time:current.time-60000,text:"旧复测计划"};w.s.messages.push(old);
 todo.detail="当前已经确认新的生产交接";todo.steps=["等待新排期"];const before=structuredClone(todo);
 host.control=async()=>({...empty(),items:[{...draft(old),todoId:todo.id,detail:"旧结论"}]});askFor(host,()=>[{kind:"todo",id:todo.id}]);
 await w.controller.run();assert.equal(todo.detail,before.detail);assert.deepEqual(todo.steps,before.steps);assert.ok(todo.messageIds.includes(old.id));
});


for(const state of ["closed","dismissed"] as const)test(`terminal ${state} feedback retains its content when a source is linked`,async t=>{
 const {w,p,host}=await fixture(t);const todo=addLifecycleTodo(w,p,"terminal-feedback-"+state);todo.feedbackOnly=true;todo.state=state;
 const update=message("terminal-update-"+state);w.s.messages.push(update);const before=structuredClone(todo);
 host.control=async()=>({...empty(),items:[{...draft(update),todoId:todo.id,detail:"不应覆盖终态内容"}]});askFor(host,()=>[{kind:"todo",id:todo.id}]);
 await w.controller.run();assert.equal(todo.state,state);assert.equal(todo.detail,before.detail);assert.ok(todo.messageIds.includes(update.id));
});

const reviewMessage = (id: string, age = 60000): Message => ({...message(id),time:Date.now()-age,text:"3.3版本对吧？"});
const reviewResult = (input: any, confidence = .95): ControllerResult => ({...empty(),replyReview:(input.entryMessages??input.newMessages).map((m:Message)=>({
  messageIds:[m.id],text:"你问的是3.3版本吗？",reason:"最新消息明确询问版本，可核实地追问",confidence,
  claims:[{text:"需核对版本",sourceIds:[m.id]}],
}))});
const supportedReply = () => ({confidence:1,supported:true,lowRisk:true,alreadyAnswered:false,waitRequested:false,recipientClear:true,reason:"逐条依据充分"});

test("automatic reply switch: new and older controller configurations default to recommendations",async t=>{
  const {autoReplyEnabled,...legacyConfig}=config;
  const {w,p,host,cli}=await fixture(t,legacyConfig);
  assert.equal(p.controller!.autoReplyEnabled,false);
  const m=reviewMessage("default-manual");w.s.messages.push(m);
  let sends=0;cli.call=async()=>{sends++;return {errcode:0};};
  host.control=async(_a,json)=>{const input=JSON.parse(json);assert.equal(input.replyDelivery,"recommendation");return reviewResult(input,1);};
  host.verifyReply=async()=>supportedReply();
  await w.controller.unanswered.run();
  assert.equal(sends,0);assert.equal(w.s.replies.length,1);
  const r=w.s.replies[0]!;assert.ok(r.recommendation);assert.equal(r.automatic,undefined);
  const {pendingReplies}=await import("../src/reply-feedback.js");
  assert.deepEqual(pendingReplies(w.s).map(r=>r.id),[r.id]);
  await w.sendMessage("owner",m.chatId,randomUUID(),{text:r.text,reply:{id:r.id,text:r.text}});
  assert.equal(sends,1);assert.equal(r.state,"sent");
});

test("automatic reply switch: immediate answers remain recommendations even at full confidence",async t=>{
  const {w,p,host,cli}=await fixture(t,{...config,autoReplyEnabled:false});
  const m=message("manual-immediate");w.s.messages.push(m);
  host.control=async()=>({...empty(),messageDecisions:[{messageId:m.id,status:"handled",reason:"已准备有依据的答复"}],automaticReply:{messageIds:[m.id],text:"先核对设备型号。",confidence:1,claims:[{text:"需要核对设备型号",sourceIds:[m.id]}]}});
  askFor(host,around);host.verifyReply=async()=>supportedReply();
  let sends=0;cli.call=async()=>{sends++;return {errcode:0};};
  await w.controller.run();
  assert.equal(sends,0);assert.ok(w.s.replies[0]?.recommendation);assert.equal(w.s.replies[0]?.state,"draft");
  assert.equal(p.controller!.autoProgress,"investigate");assert.equal(w.s.paused,false);
});

test("automatic reply switch: disabling while verification is running applies before queued model settings",async t=>{
  const {w,p,host,cli}=await fixture(t);const m=reviewMessage("off-in-flight");w.s.messages.push(m);
  const entered=deferred(),release=deferred();
  host.control=async(_a,json)=>reviewResult(JSON.parse(json),1);
  host.verifyReply=async()=>{entered.resolve();await release.promise;return supportedReply();};
  let sends=0;cli.call=async()=>{sends++;return {errcode:0};};
  const work=w.controller.unanswered.run();await entered.promise;
  await w.controller.configure({...config,autoReplyEnabled:false,preferences:"本次调整"});
  assert.equal(p.controller!.autoReplyEnabled,false);assert.equal(p.controller!.pendingConfiguration?.autoReplyEnabled,false);
  assert.equal(p.controller!.preferences,"");
  release.resolve();await work;assert.equal(sends,0);assert.ok(w.s.replies[0]?.recommendation);
  const saved=new Store(w.store.root);await saved.load();
  assert.equal(saved.state.projects.find(row=>row.id===p.id)!.controller!.autoReplyEnabled,false);
});

test("automatic reply switch: queued automatic drafts stay manual after enabling again",async t=>{
  const {w,p,host,cli}=await fixture(t);const m=reviewMessage("queued-auto");w.s.messages.push(m);
  const {prepareAutomaticReply,recordPreparedReply}=await import("../src/automatic-reply.js");
  host.verifyReply=async()=>supportedReply();
  const prepared=await prepareAutomaticReply(w,{messageIds:[m.id],text:"先核对版本。",confidence:1,claims:[{text:"版本待核对",sourceIds:[m.id]}]},[m],[m],w.controllerSignal);
  assert.ok(prepared.reply?.automatic);recordPreparedReply(w,prepared.reply!);
  const verifiedAt=prepared.reply!.automatic!.verifiedAt;
  await w.controller.configure({...config,autoReplyEnabled:false});
  const r=w.s.replies[0]!;assert.ok(r.recommendation);assert.equal(r.automatic,undefined);assert.equal(r.recommendation.verifiedAt,verifiedAt);
  await w.controller.configure({...config,autoReplyEnabled:true});
  let sends=0;cli.call=async()=>{sends++;return {errcode:0};};
  await w.flushAutomaticReplies();assert.equal(sends,0);assert.equal(r.state,"draft");
  assert.equal(p.controller!.autoReplyEnabled,true);
});

test("automatic reply switch: source clarifications are visible recommendations and manually send once",async t=>{
  const {w,p,todo,sends}=await clarificationFixture(t);
  await w.controller.configure({...config,autoReplyEnabled:false});
  await w.flushSourceClarifications();
  const r=w.s.replies.find(r=>r.clarification?.todoId===todo.id)!;
  assert.ok(r.recommendation);assert.equal(sends.length,0);
  const {pendingReplies}=await import("../src/reply-feedback.js");
  assert.ok(pendingReplies(w.s).includes(r));
  const verifiedAt=r.recommendation.verifiedAt;
  await w.controller.configure({...config,autoReplyEnabled:true});
  await w.flushSourceClarifications();assert.equal(sends.length,0);assert.equal(r.recommendation.verifiedAt,verifiedAt);
  await w.sendMessage("owner",r.chatId,"manual-source-clarification",{text:r.text,reply:{id:r.id,text:r.text}});
  assert.equal(sends.length,1);assert.equal(r.state,"sent");
  await w.flushSourceClarifications();assert.equal(sends.length,1);assert.equal(p.controller!.autoReplyEnabled,true);
});

test("automatic reply switch: per-project autoReply cannot bypass a held controller result",async t=>{
  const {w,p,local,cli}=await fixture(t,{...config,autoReplyEnabled:false});
  const todo=addLifecycleTodo(w,p,"manual-result");todo.projectId=local.id;todo.target=local.target;todo.autoAdvance=true;todo.state="tracking";
  const run={id:"manual-result-run",requestId:"manual-result-run",projectId:local.id,target:local.target,todoIds:[todo.id],state:"done" as const,result:"本轮重连用例已通过",createdAt:Date.now()};
  w.s.runs.push(run);todo.runId=run.id;
  local.policies=[{id:"auto-result",name:"自动反馈",enabled:true,chatIds:[todo.chatId],senderIds:[todo.senderId],actions:[todo.action],keyword:"",autoExecute:true,autoReply:true,expiresAt:Date.now()+60000}];
  w.s.bindings.push({chatId:todo.chatId,projectId:local.id,target:local.target,since:0});
  assert.equal((w as any).policyFor(todo)?.autoReply,true);
  const r:Reply={id:"manual-result-reply",runId:run.id,chatId:todo.chatId,at:[todo.senderId],text:run.result,state:"draft"};w.s.replies.push(r);
  let sends=0;cli.call=async()=>{sends++;return {errcode:0};};
  await (w as any).flushRunFeedback(run);
  assert.equal(sends,0);assert.ok(r.recommendation);
  const {pendingReplies}=await import("../src/reply-feedback.js");assert.ok(pendingReplies(w.s).includes(r));
  await w.controller.configure({...config,autoReplyEnabled:true});await (w as any).flushRunFeedback(run);assert.equal(sends,0);
  w.s.replies.push({id:"new-auto-result",runId:run.id,chatId:todo.chatId,at:[todo.senderId],text:run.result,state:"draft"});
  await (w as any).flushRunFeedback(run);assert.equal(sends,1);
});

test("automatic reply switch: disabling after sending intent is persisted holds the draft before network I/O",async t=>{
  const {w,p,host,cli}=await fixture(t);const m=reviewMessage("off-before-io");w.s.messages.push(m);
  const {prepareAutomaticReply,recordPreparedReply}=await import("../src/automatic-reply.js");
  host.verifyReply=async()=>supportedReply();
  const prepared=await prepareAutomaticReply(w,{messageIds:[m.id],text:"先核对版本。",confidence:1,claims:[{text:"版本待核对",sourceIds:[m.id]}]},[m],[m],w.controllerSignal);
  recordPreparedReply(w,prepared.reply!);const r=w.s.replies[0]!;
  const save=w.store.save.bind(w.store);let sends=0;
  w.store.save=async()=>{await save();if(r.state==="sending")p.controller!.autoReplyEnabled=false;};
  cli.call=async()=>{sends++;return {errcode:0};};
  await w.flushAutomaticReplies();assert.equal(sends,0);assert.equal(r.state,"draft");assert.ok(r.recommendation);
});

test("automatic reply switch: toggling off then on cannot revive an already reserved send",async t=>{
  const {w,p,host,cli}=await fixture(t);const m=reviewMessage("off-on-before-io");w.s.messages.push(m);
  const {prepareAutomaticReply,recordPreparedReply}=await import("../src/automatic-reply.js");
  host.verifyReply=async()=>supportedReply();
  const prepared=await prepareAutomaticReply(w,{messageIds:[m.id],text:"先核对版本。",confidence:1,claims:[{text:"版本待核对",sourceIds:[m.id]}]},[m],[m],w.controllerSignal);
  recordPreparedReply(w,prepared.reply!);const r=w.s.replies[0]!;
  const save=w.store.save.bind(w.store);let sends=0,changed=false;
  w.store.save=async()=>{await save();if(r.state==="sending" && !changed){changed=true;p.controller!.autoReplyEnabled=false;w.holdAutomaticReplies();p.controller!.autoReplyEnabled=true;}};
  cli.call=async()=>{sends++;return {errcode:0};};
  await w.flushAutomaticReplies();assert.equal(sends,0);assert.equal(r.state,"draft");assert.ok(r.recommendation);
});

test("automatic reply switch: configure API accepts booleans and rejects coercion",async t=>{
  const {w,p}=await fixture(t);
  await assert.rejects(projectRoute(w,"controller/configure",false,{...config,autoReplyEnabled:"false"}),/boolean/);
  assert.equal(p.controller!.autoReplyEnabled,true);
  await projectRoute(w,"controller/configure",false,{...config,autoReplyEnabled:false});
  assert.equal(p.controller!.autoReplyEnabled,false);
});

for(const corrected of [true,false])test(`reply coverage: independent wording correction ${corrected?"recovers a manual draft":"remains bounded"}`,async t=>{
  const {w,host,cli}=await fixture(t);const m=reviewMessage("source-list");m.text="清单中有五项资产，请核对入口。";w.s.messages.push(m);
  let built=0,verified=0,sends=0;
  cli.call=async()=>{sends++;return {};};
  host.control=async(_a,json)=>{built++;const input=JSON.parse(json);
    if(built===2){assert.match(input.verificationFeedback.reason,/计数/);assert.equal(input.verificationFeedback.previous.text,"据清单共有六项资产。");}
    return {...empty(),replyReview:[{messageIds:[m.id],text:built===2&&corrected?"据你给的清单，有五项资产；需要展示入口吗？":"据清单共有六项资产。",reason:"核对目录入口",confidence:built===1?.95:1,claims:[{text:"清单项数与展示诉求",sourceIds:[m.id]}]}]};
  };
  host.verifyReply=async()=>{verified++;return {...supportedReply(),confidence:verified===2&&corrected?1:.72,reason:verified===2&&corrected?"原文与措辞准确":"计数与原文不一致，且应说明来自对方清单"};};
  await w.controller.unanswered.run();assert.equal(built,2);assert.equal(verified,2);assert.equal(sends,0);
  assert.equal(w.progress.draftReplies,corrected?1:0);assert.ok(w.s.replies.every(r=>!r.automatic));
});

for(const progress of [true,false])test(`reply coverage: a new recommendation preserves an existing ${progress?"progress recommendation":"personal draft"}`,async t=>{
  const {w,p,host}=await fixture(t);const m=reviewMessage("current-recommendation");w.s.messages.push(m);
  const {replySnapshot,currentUnansweredReply}=await import("../src/reply-feedback.js");
  const original:Reply={id:"saved-draft",runId:"saved-draft",chatId:m.chatId,at:[m.senderId],state:"draft",text:"原先保留的草稿正文",
    ...(progress?{recommendation:{owner:"owner",controllerId:p.id,sourceIds:[m.id],snapshot:replySnapshot(w.s,m.chatId),text:"原先保留的草稿正文",verifiedAt:Date.now()-16*60000,confidence:.95,reason:"已核实的历史进展"}}:{})};
  w.s.replies.push(structuredClone(original));assert.equal(currentUnansweredReply(w.s,w.s.replies[0]!),true);
  host.control=async(_a,json)=>reviewResult(JSON.parse(json));host.verifyReply=async()=>supportedReply();
  await w.controller.unanswered.run();assert.deepEqual(w.s.replies.find(r=>r.id===original.id),original);
  assert.equal(w.progress.draftReplies,1);assert.equal(w.s.replies.length,2);
});

for(const mode of ["closed","dismissed","other-request","new-request"] as const)test(`reply coverage: terminal request ${mode} respects the stopped topic`,async t=>{
  const {w,p,host}=await fixture(t);w.s.chats[0]!.kind="direct";
  const stopped=addLifecycleTodo(w,p,"stopped-request");stopped.state=mode==="dismissed"?"dismissed":"closed";
  stopped.closure={at:Date.now(),reason:"用户停止跟进",messageIds:[],actor:"user"};
  const source=w.s.messages.find(m=>stopped.messageIds.includes(m.id))!;source.time=Date.now()-60000;
  let active:Todo|undefined;
  if(mode==="other-request"){
    active=addLifecycleTodo(w,p,"other-active-request");const m=w.s.messages.find(m=>active!.messageIds.includes(m.id))!;
    m.time=source.time-60000;m.seq=source.seq-1;
  }
  if(mode==="new-request")w.s.messages.push({...reviewMessage("new-after-close"),seq:source.seq+1});
  let calls=0;host.control=async(_a,json)=>{calls++;const input=JSON.parse(json);
    assert.ok(input.closedRequests.some((r:any)=>r.id===stopped.id));
    if(active)assert.equal(input.replyTask.focus.todoId,active.id);
    else assert.deepEqual(input.replyTask.focus.messages.map((m:Message)=>m.id),["new-after-close"]);
    return reviewResult(input);
  };host.verifyReply=async()=>supportedReply();
  await w.controller.unanswered.run();assert.equal(calls,mode==="closed"||mode==="dismissed"?0:1);
  assert.equal(stopped.state,mode==="dismissed"?"dismissed":"closed");
});

for(const method of ["send","composer"] as const)test(`reply coverage: an unrelated clarification draft permits a manual investigation update through ${method}`,async t=>{
  const {w,p,host,cli,local}=await fixture(t);w.s.chats[0]!.kind="direct";
  const todo=addLifecycleTodo(w,p,"regenerate-feedback");todo.projectId=local.id;
  const source=w.s.messages.find(m=>m.id===todo.messageIds[0])!;source.text="重新生成还是沿用了旧 JSON";
  todo.runId="investigation-result";
  w.s.runs.push({id:todo.runId,todoIds:[todo.id],projectId:local.id,target:local.target,state:"done",createdAt:Date.now()-10000,requestId:"investigation",result:"调查确认沿用旧 JSON；没有改代码、没有测试或发布。"});
  const latest={...reviewMessage("later-cli-question",20000),seq:2,text:"这个 CLI 要重新安装吗？"};
  w.s.messages.push(latest,{...reviewMessage("later-cli-answer",10000),seq:3,own:true,senderId:"owner",text:"需要，装记忆中心提供的版本。"});
  const clarification={id:"other-question",runId:"older-run",chatId:source.chatId,at:[source.senderId],text:"请确认另一项字段的规则？",state:"draft" as const,
    clarification:{todoId:"other-todo",owner:"owner",contentKey:"older",questions:["另一项字段的规则是什么？"]}};
  w.s.replies.push(clarification);
  let built=0,sends=0;cli.call=async()=>{sends++;return {errcode:0};};
  host.control=async(_a,json)=>{
    built++;const input=JSON.parse(json);assert.ok(input.sourceClarifications.some((r:any)=>r.id===clarification.id&&r.state==="draft"));
    assert.equal(input.replyTask.focus.todoId,todo.id);assert.equal(input.replyTask.focus.kind,"progress");
    assert.ok(input.newMessages.some((m:Message)=>m.id===source.id));
    assert.ok(!input.newMessages.some((m:Message)=>m.id===latest.id));
    assert.deepEqual(input.entryMessages.map((m:Message)=>m.id),[latest.id]);
    assert.equal(input.workHistory[0].result,w.s.runs[0]!.result);
    return {...empty(),replyReview:[{messageIds:[latest.id],text:"重新生成的问题已完成调查：确认仍沿用了旧 JSON；代码还没有修改。",reason:"新的调查结果尚未告知",confidence:1,
      claims:[{text:"调查定位且尚未修改代码",sourceIds:[todo.runId!]}]}]};
  };
  host.verifyReply=async(_a,json)=>{const input=JSON.parse(json);assert.equal(input.sourceClarifications[0].id,clarification.id);return supportedReply();};
  await w.controller.unanswered.run();const {pendingReplies}=await import("../src/reply-feedback.js");
  assert.equal(built,1,"an unsent question about another topic must not block review");
  const reply=pendingReplies(w.s)[0]!;assert.ok(reply);assert.equal(sends,0);assert.equal(reply.automatic,undefined);
  const saved=structuredClone(clarification);
  if(method==="send")await w.send(reply.id,reply.text);
  else await w.sendMessage("owner",source.chatId,"adopt-investigation",{text:reply.text,reply:{id:reply.id,text:reply.text}});
  assert.equal(sends,1);assert.deepEqual(clarification,saved);assert.equal(pendingReplies(w.s).length,0);
});

for(const ageDays of [1,8])test(`reply coverage: a closing latest message still reviews ${ageDays}-day private requests`,async t=>{
  const {w,p,host}=await fixture(t);w.s.chats[0]!.kind="direct";
  const todo=addLifecycleTodo(w,p,"unanswered-interface");const source=w.s.messages.find(m=>m.id===todo.messageIds[0])!;
  source.time=Date.now()-ageDays*86400000;source.text="这个 agent 能按 VIP 提供接入吗，入参出参怎么约定？";
  w.s.messages.push({...reviewMessage("later-topic-closed"),seq:2,text:"刚才另一个问题解决了，谢谢"});
  const other=addLifecycleTodo(w,p,"other-counterpart");other.senderId="bob";
  const paused=addLifecycleTodo(w,p,"paused-counterpart");paused.autoAdvance=false;
  w.s.messages=w.s.messages.filter(m=>!other.messageIds.includes(m.id)&&!paused.messageIds.includes(m.id));
  host.control=async(_a,json)=>{
    const input=JSON.parse(json);const request=input.conversation.find((m:Message)=>m.id===source.id);
    assert.deepEqual(input.existingTodos.map((t:any)=>t.id),[todo.id]);assert.equal(request?.text,source.text);
    return {...empty(),replyReview:[{messageIds:input.newMessages.map((m:Message)=>m.id),text:"关于前面按 VIP 接入的问题，请确认需要哪些环境字段？",reason:"后一个话题结束，接口请求仍未回答",confidence:.95,
      claims:[{text:"对方询问了按 VIP 接入及字段约定",sourceIds:[source.id]}]}]};
  };
  host.verifyReply=async()=>supportedReply();await w.controller.unanswered.run();
  assert.equal(w.progress.draftReplies,1,JSON.stringify(p.controller!.replyReview));
});

test("reply coverage: an old group request does not enter through a new unrelated mention",async t=>{
  const {w,p,host}=await fixture(t);const old=addLifecycleTodo(w,p,"old-group-request");
  w.s.messages[0]!.time=Date.now()-8*86400000;
  const fresh={...reviewMessage("new-group-request"),seq:2};w.s.messages.push(fresh);
  host.control=async(_a,json)=>{const input=JSON.parse(json);assert.ok(!input.existingTodos.some((t:any)=>t.id===old.id));assert.ok(!input.conversation.some((m:Message)=>old.messageIds.includes(m.id)));return reviewResult(input);};
  host.verifyReply=async()=>supportedReply();await w.controller.unanswered.run();assert.equal(w.progress.draftReplies,1);
});

test("reply coverage: new pending clarification content invalidates an adopted recommendation",async t=>{
  const {w,host}=await fixture(t);const source=reviewMessage("clarification-race");w.s.messages.push(source);
  host.control=async(_a,json)=>reviewResult(JSON.parse(json));host.verifyReply=async()=>supportedReply();
  await w.controller.unanswered.run();const {pendingReplies}=await import("../src/reply-feedback.js");const reply=pendingReplies(w.s)[0]!;assert.ok(reply);
  w.s.replies.push({id:"new-source-question",runId:"another-run",chatId:source.chatId,at:[source.senderId],state:"draft",text:"这项信息已经有一个待发问题",
    clarification:{todoId:"another-item",owner:"owner",contentKey:"new",questions:["请确认版本？"]}});
  assert.equal(pendingReplies(w.s).length,0,"new queued questions must be rechecked for duplication");
  await assert.rejects(w.send(reply.id,reply.text),/来源会话已变化/);
});

for(const related of [true,false])test(`reply coverage: uncertain clarification ${related?"blocks its own":"does not block unrelated"} progress`,async t=>{
  const {w,p,host,local}=await fixture(t);w.s.chats[0]!.kind="direct";
  const todo=addLifecycleTodo(w,p,"uncertain-progress");todo.projectId=local.id;todo.runId="progress-report";
  w.s.runs.push({id:todo.runId,todoIds:[todo.id],projectId:local.id,target:local.target,state:"done",createdAt:1,requestId:"progress-report",result:"调查返回，未修改代码"});
  const latest={...reviewMessage("uncertain-latest"),seq:2};w.s.messages.push(latest,{...reviewMessage("uncertain-own",30000),seq:3,own:true,senderId:"owner"});
  w.s.replies.push({id:"uncertain-question",runId:"past",chatId:latest.chatId,at:[latest.senderId],state:"unknown",text:"先前的问题发送结果不明",
    clarification:{todoId:related?todo.id:"unrelated-item",owner:"owner",contentKey:"past",questions:["请确认来源？"]}});
  host.control=async()=>({...empty(),replyReview:[{messageIds:[latest.id],text:"调查已有结论，代码尚未修改。",confidence:.95,reason:"有调查结果",claims:[{text:"调查状态",sourceIds:[todo.runId!]}]}]});
  host.verifyReply=async()=>supportedReply();await w.controller.unanswered.run();
  assert.equal(w.progress.draftReplies,related?0:1);
});

test("reply coverage: text-only custody confirmation verifies the request without image facts",async t=>{
  const {w,host}=await fixture(t);const source={...imageMessage("custody-request"),time:Date.now()-2*86400000,text:"这台先放原处，帮我保管，之后来贴标签"};
  source.attachment!.reading={state:"read",detail:"图片里有一台设备，完整型号不清楚",attemptedAt:1};w.s.messages.push(source);
  host.control=async()=>({...empty(),replyReview:[{messageIds:[source.id],text:"先按你说的留在原处；贴好标签后同步一下登记编号。",textOnly:true,reason:"仅确认文字请求，不声称已经完成保管",confidence:.95,
    claims:[{text:"对方要求留在原处并等待贴标",sourceIds:[source.id]}]}]});
  w.files.preview=async()=>assert.fail("text-only verification must not retrieve an image");
  let verified=0;host.verifyReply=async(_a,json,images)=>{verified++;const input=JSON.parse(json);assert.deepEqual(images,[]);assert.equal(input.proposal.textOnly,true);
    assert.equal(input.context[0].attachment.reading,undefined);assert.doesNotMatch(json,/图片里有一台设备/);return supportedReply();};
  await w.controller.unanswered.run();assert.equal(verified,1);assert.equal(w.progress.draftReplies,1);
  assert.equal(w.s.replies[0]!.automatic,undefined);
});

test("reply coverage: text-only verification cannot widen automatic delivery",async t=>{
  const {w,host}=await fixture(t);const source=reviewMessage("automatic-text-only");w.s.messages.push(source);host.verifyReply=async()=>assert.fail("automatic path must reject text-only review");
  const {prepareAutomaticReply}=await import("../src/automatic-reply.js");
  await assert.rejects(prepareAutomaticReply(w,{messageIds:[source.id],text:"收到",textOnly:true,delivery:"draft",confidence:1,claims:[{text:"请求",sourceIds:[source.id]}]},[source],[source],w.controllerSignal),/仅供人工推荐/);
});

for(const supported of [true,false])test(`reply coverage: native text-model evidence fallback ${supported?"accepts text grounds":"refuses visual claims"}`,async t=>{
  const {w,host}=await fixture(t);const source={...imageMessage("native-text-evidence"),time:Date.now()-2*86400000,text:"先帮我保管，之后来贴标签"};
  source.attachment!.reading={state:"read",detail:"不能作为文字事实的视觉摘要",attemptedAt:1};w.s.messages.push(source);
  host.replyImageSupport=async()=>false;w.files.preview=async()=>assert.fail("native text model must not load original images");
  host.control=async()=>({...empty(),replyReview:[{messageIds:[source.id],text:supported?"先留原处，贴标时同步一下编号。":"照片中的型号确定为 WR5220。",confidence:.95,reason:"需独立核对",claims:[{text:"待核对的正文",sourceIds:[source.id]}]}]});
  host.verifyReply=async(_a,json,images)=>{assert.deepEqual(images,[]);const input=JSON.parse(json);assert.equal(input.proposal.textOnly,true);assert.equal(input.proposal.delivery,"draft");assert.doesNotMatch(json,/不能作为文字事实/);return {...supportedReply(),supported};};
  await w.controller.unanswered.run();assert.equal(w.progress.draftReplies,supported?1:0);
});

test("reply coverage: private image and caption retain the original pending request",async t=>{
  const {w,p,host}=await fixture(t);w.s.chats[0]!.kind="direct";
  const photo={...imageMessage("private-selection"),time:Date.now()-60000,seq:1};
  const caption={...reviewMessage("private-caption"),time:photo.time+1000,seq:2,text:"这个模板"};w.s.messages.push(photo,caption);
  const todo=addLifecycleTodo(w,p,"private-deployment");todo.messageIds=[photo.id];todo.questions=["最近这次是否用了指定模板，停在哪一步？"];
  w.s.messages=w.s.messages.filter(m=>m.id!=="source-"+todo.id);
  w.files.download=async()=>{};w.files.preview=async()=>({bytes:png,mime:"image/png"});host.readImage=async()=>({state:"read",detail:"创建页截图"});
  host.control=async(_a,json)=>{const input=JSON.parse(json);assert.deepEqual(input.newMessages.map((m:Message)=>m.id),[photo.id,caption.id]);assert.equal(input.replyTask.focus.todoId,todo.id);return {...empty(),replyReview:[{messageIds:[photo.id,caption.id],text:"这次实际使用的是指定模板吗，创建停在哪一步？",confidence:.95,reason:"必要事实缺口",claims:[{text:"需要核对当前模板及创建情况",sourceIds:[photo.id,caption.id]}]}]};};
  host.verifyReply=async()=>supportedReply();await w.controller.unanswered.run();assert.equal(w.progress.draftReplies,1);
});

test("reply coverage: a native text model can confirm written custody without reading its photo",async t=>{
  const {w,host}=await fixture(t);const source={...imageMessage("text-custody"),time:Date.now()-60000,text:"先帮保管在原处，之后来贴标签"};w.s.messages.push(source);
  source.attachment!.reading={state:"read",detail:"不能在文字核验出现的截图内容",attemptedAt:Date.now()};
  host.replyImageSupport=async()=>false;host.readImage=async()=>assert.fail("native text-only scope must not ask for image recognition");w.files.download=async()=>assert.fail("no image download for this scope");
  host.control=async(_a,json)=>{const input=JSON.parse(json);assert.equal(input.replyTask.textOnly,true);assert.doesNotMatch(json,/不能在文字核验出现的截图内容/);return {...empty(),replyReview:[{messageIds:[source.id],text:"先留原处，贴标时同步一下登记编号。",confidence:.95,reason:"仅文字诉求",claims:[{text:"对方有原处保管和贴标要求",sourceIds:[source.id]}]}]};};
  host.verifyReply=async(_a,json,images)=>{assert.deepEqual(images,[]);assert.equal(JSON.parse(json).proposal.textOnly,true);return supportedReply();};
  await w.controller.unanswered.run();assert.equal(w.progress.draftReplies,1);assert.equal(w.s.replies[0]!.automatic,undefined);assert.equal(source.attachment!.reading?.state,"read");
});

test("reply coverage: a delivered clarification does not monopolize focus over another open request",async t=>{
  const {w,p,host}=await fixture(t);w.s.chats[0]!.kind="direct";
  const old=addLifecycleTodo(w,p,"already-asked");old.runId="asked-run";old.questions=["已向对方问过的问题"];
  w.s.runs.push({id:old.runId,projectId:p.id,todoIds:[old.id],target:p.target,state:"done",createdAt:Date.now()-10000,requestId:"asked",result:"已经形成澄清问题"});
  w.s.replies.push({id:"asked-receipt",runId:old.runId,chatId:old.chatId,at:[old.senderId],text:"已向对方发过的问题",state:"sent",sentAt:Date.now()-5000,
    clarification:{todoId:old.id,owner:"owner",contentKey:"asked",questions:old.questions}});
  const next=addLifecycleTodo(w,p,"other-open-request"),entry={...reviewMessage("another-entry"),seq:3};
  w.s.messages.push(entry,{...reviewMessage("another-own",30000),seq:4,own:true,senderId:"owner"});
  host.control=async(_a,json)=>{const input=JSON.parse(json);assert.equal(input.replyTask.focus.todoId,next.id);return reviewResult(input);};
  host.verifyReply=async()=>supportedReply();await w.controller.unanswered.run();assert.equal(w.progress.draftReplies,1);
});

for(const repaired of [true,false])test(`reply coverage: output scope correction ${repaired?"recovers once":"remains bounded"}`,async t=>{
  const {w,p,host}=await fixture(t);const source=reviewMessage("scope-request");w.s.messages.push(source);
  let calls=0;host.control=async(_a,json)=>{calls++;const input=JSON.parse(json);
    if(calls===2){assert.deepEqual(input.formatCorrection.requiredMessageIds,[source.id]);assert.equal(input.conversation[0].text,source.text);}
    if(repaired&&calls===2)return reviewResult(input);
    return {...empty(),replyReview:[{messageIds:["incorrect-source"],reason:"来源格式需要纠正",confidence:.9}]};
  };
  host.verifyReply=async()=>supportedReply();await w.controller.unanswered.run();
  assert.equal(calls,2);assert.equal(w.progress.draftReplies,repaired?1:0);
  assert.equal(p.controller!.replyReview!.checked[source.id]!.outcome,repaired?"prepared":"failed");
});

for(const answered of [false,true])test(`reply coverage: conditional draft support ${answered?"still respects a resolved request":"can clarify an unanswered choice"}`,async t=>{
  const {w,p,host,cli}=await fixture(t);w.s.chats[0]!.kind="direct";
  const todo=addLifecycleTodo(w,p,"asset-choice");todo.questions=["演示资产是否还在使用？"];
  const latest={...reviewMessage("later-address"),seq:2};w.s.messages.push(latest,{...reviewMessage("address-answer",30000),seq:3,own:true,senderId:"owner"});
  let calls=0,sends=0;cli.call=async()=>{sends++;return {};};
  host.control=async(_a,json)=>{calls++;const input=JSON.parse(json);assert.equal(input.replyTask.focus.todoId,todo.id);
    if(!input.draftSupport)return {...empty(),replyReview:[{messageIds:[latest.id],reason:"尚无技术结论",confidence:.9}]};
    return {...empty(),replyReview:[{messageIds:[latest.id],text:"演示资产建议先确认是否还有使用者，再决定是否清理。",reason:"条件建议，无已执行承诺",confidence:.95,
      claims:[{text:"原请求中有待确认的资产选择",sourceIds:[todo.messageIds[0]!]}]}]};
  };
  host.verifyReply=async()=>({...supportedReply(),alreadyAnswered:answered});
  await w.controller.unanswered.run();assert.equal(calls,2);assert.equal(sends,0);assert.equal(w.progress.draftReplies,answered?0:1);
});

for(const positive of [true,false])test(`reply coverage: focus IDs ${positive?"bind a verified manual draft to the current entry":"cannot authorize a negative verdict"}`,async t=>{
  const {w,p,host,cli}=await fixture(t);w.s.chats[0]!.kind="direct";const todo=addLifecycleTodo(w,p,"focus-binding");
  const old=todo.messageIds[0]!,entry={...reviewMessage("binding-entry"),seq:2};w.s.messages.push(entry,{...reviewMessage("binding-own",30000),seq:3,own:true,senderId:"owner"});
  host.control=async()=>({...empty(),replyReview:[{messageIds:[old],reason:"针对原请求的判断",confidence:.95,...(positive?{text:"关于前面的原请求，请确认当前实际使用的版本。",claims:[{text:"原请求仍有需要确认的内容",sourceIds:[old]}]}:{})}]});
  let verified=0,sends=0;host.verifyReply=async(_a,json)=>{verified++;const input=JSON.parse(json);assert.deepEqual(input.proposal.messageIds,[old]);assert.deepEqual(input.entryMessageIds,[entry.id]);assert.ok(input.reviewFocus.messages.some((m:Message)=>m.id===old));return supportedReply();};
  cli.call=async()=>{sends++;return {};};await w.controller.unanswered.run();
  assert.equal(w.progress.draftReplies,positive?1:0);assert.equal(verified,positive?1:0);assert.equal(sends,0);
  if(positive){assert.deepEqual(w.s.replies[0]!.unanswered!.sourceIds,[entry.id]);entry.text="当前请求变化";assert.equal(w.progress.draftReplies,0);}
});

test("reply coverage: a resolved focus advances to another request without a new message",async t=>{
  const {w,p,host}=await fixture(t);w.s.chats[0]!.kind="direct";let now=Date.now();t.mock.method(Date,"now",()=>now);
  const first=addLifecycleTodo(w,p,"resolved-focus"),second=addLifecycleTodo(w,p,"unanswered-focus");
  w.s.messages.find(m=>m.id===first.messageIds[0])!.time=now-20000;
  w.s.messages.find(m=>m.id===second.messageIds[0])!.time=now-40000;
  const entry={...reviewMessage("cursor-entry",10000),seq:10};w.s.messages.push(entry,{...reviewMessage("cursor-own",5000),seq:11,own:true,senderId:"owner"});
  const seen:string[]=[];host.control=async(_a,json)=>{const input=JSON.parse(json);seen.push(input.replyTask.focus.todoId);
    return input.replyTask.focus.todoId===first.id?{...empty(),replyReview:[{messageIds:[entry.id],reason:"这一项已经答过",confidence:1}]}:
      {...empty(),replyReview:[{messageIds:[entry.id],text:"关于另一项，先确认当前实际使用的版本。",reason:"仍有必要事实缺口",confidence:.95,claims:[{text:"另一项的原始诉求",sourceIds:[second.messageIds[0]!]}]}]};
  };
  host.verifyReply=async()=>supportedReply();await w.controller.unanswered.run();assert.deepEqual(seen,[first.id]);
  assert.ok(p.controller!.replyReview!.checked[entry.id]!.reviewedFocusIds?.includes(first.id));
  now+=1100;await w.controller.unanswered.run();assert.deepEqual(seen,[first.id,second.id]);assert.equal(w.progress.draftReplies,1);
  assert.equal(first.state,"pending");assert.equal(second.state,"pending");
});

test("reply coverage: a weak focused recheck retains its draft without immediate repeated model calls",async t=>{
  const {w,p,host}=await fixture(t);w.s.chats[0]!.kind="direct";let now=Date.now();t.mock.method(Date,"now",()=>now);
  const first=addLifecycleTodo(w,p,"retained-focus"),second=addLifecycleTodo(w,p,"other-focus");
  w.s.messages.find(m=>m.id===first.messageIds[0])!.time=now-20000;
  w.s.messages.find(m=>m.id===second.messageIds[0])!.time=now-40000;
  const entry={...reviewMessage("retained-entry",10000),seq:10};w.s.messages.push(entry,{...reviewMessage("retained-own",5000),seq:11,own:true,senderId:"owner"});
  host.control=async(_a,json)=>reviewResult(JSON.parse(json));host.verifyReply=async()=>supportedReply();
  await w.controller.unanswered.run();const original=structuredClone(w.s.replies[0]!);now+=15*60000+1;
  let calls=0;host.control=async()=>{calls++;return {...empty(),replyReview:[{messageIds:[entry.id],reason:"本轮依据不足",confidence:.8}]};};
  await w.controller.unanswered.run();assert.deepEqual(w.s.replies,[original]);now+=1100;await w.controller.unanswered.run();
  assert.equal(calls,1);assert.equal(p.controller!.replyReview!.checked[entry.id]!.retryAt,undefined);
});

for(const verdict of ['weak-candidate','weak-no-reply','weak-verifier','weak-answered','weak-wait'] as const)
test(`inconclusive reply rechecks preserve a still-current verified draft: ${verdict}`,async t=>{
  const {w,host,p}=await fixture(t);let now=Date.now();t.mock.method(Date,'now',()=>now);
  const m=reviewMessage('preserve-verified');w.s.messages.push(m);
  host.control=async(_a,json)=>reviewResult(JSON.parse(json));host.verifyReply=async()=>supportedReply();
  await w.controller.unanswered.run();const original=structuredClone(w.s.replies[0]!);
  assert.equal(w.progress.draftReplies,1);now+=15*60000+1;
  host.control=async(_a,json)=>verdict==='weak-no-reply'?{...empty(),replyReview:[{messageIds:[m.id],reason:'尚不能确认需要补充',confidence:.86}]}:
    reviewResult(JSON.parse(json),verdict==='weak-candidate'?.86:.95);
  host.verifyReply=async()=>({...supportedReply(),confidence:.86,supported:false,alreadyAnswered:verdict==='weak-answered',waitRequested:verdict==='weak-wait'});
  await w.controller.unanswered.run();
  assert.equal(w.progress.draftReplies,1);assert.deepEqual(w.s.replies,[original]);
  assert.equal(p.controller!.replyReview!.checked[m.id]!.outcome,'insufficient_evidence');
});

test('a confident no-reply recheck withdraws the old draft, while changed facts keep it hidden after an inconclusive check',async t=>{
  const {w,host,p}=await fixture(t);let now=Date.now();t.mock.method(Date,'now',()=>now);
  const m=reviewMessage('withdraw-verified');w.s.messages.push(m);
  host.control=async(_a,json)=>reviewResult(JSON.parse(json));host.verifyReply=async()=>supportedReply();
  await w.controller.unanswered.run();assert.equal(w.progress.draftReplies,1);
  m.text='更新后的问题';assert.equal(w.progress.draftReplies,0);
  host.control=async()=>({...empty(),replyReview:[{messageIds:[m.id],reason:'新事实仍有缺口',confidence:.86}]});
  await w.controller.unanswered.run();assert.equal(w.progress.draftReplies,0);
  now+=30*60000+1;host.control=async(_a,json)=>reviewResult(JSON.parse(json));
  await w.controller.unanswered.run();assert.equal(w.progress.draftReplies,1);
  now+=15*60000+1;host.control=async()=>({...empty(),replyReview:[{messageIds:[m.id],reason:'确实没有新增内容',confidence:.9}]});
  await w.controller.unanswered.run();assert.equal(w.progress.draftReplies,0);assert.equal(w.s.replies.length,0);
  assert.equal(p.controller!.replyReview!.checked[m.id]!.outcome,'no_reply');
});

test("proactive recommendations revisit a settled draft without new messages and stay manual",async t=>{
  const {w,host,p,cli}=await fixture(t);const m=reviewMessage("draft-to-strengthen");w.s.messages.push(m);
  let calls=0,sends=0;cli.call=async(args)=>{if(args.includes("send"))sends++;return {};};
  host.control=async(_a,json)=>{calls++;return reviewResult(JSON.parse(json),calls===1?.95:1);};
  host.verifyReply=async()=>supportedReply();
  await w.controller.unanswered.run();assert.equal(calls,1);
  await w.controller.unanswered.run();assert.equal(calls,1);
  p.controller!.replyReview!.checked[m.id]!.checkedAt=Date.now()-16*60000;
  await w.controller.unanswered.run();assert.equal(calls,2);
  assert.equal(w.s.replies.length,1);assert.equal(w.s.replies[0]!.state,"draft");assert.equal(sends,0);
});

test("proactive recommendations can supplement an owner reply using pending work",async t=>{
  const {w,host,p,cli}=await fixture(t);w.s.chats[0]!.kind="direct";
  const request=reviewMessage("answered-request"),own={...reviewMessage("owner-response",30000),seq:2,own:true,senderId:"owner",text:"已收到，我先核对版本。"};
  w.s.messages.push(request,own);
  const todo=addLifecycleTodo(w,p,"pending-next-step");todo.messageIds=[request.id];todo.detail="需要双方明确复测版本和复测范围";
  w.s.messages=w.s.messages.filter(m=>m.id!=="source-"+todo.id);
  let calls=0,verified=0,sends=0;cli.call=async(args)=>{if(args.includes("send"))sends++;return {};};
  host.control=async(_a,json)=>{calls++;const input=JSON.parse(json);
    assert.equal(input.replyTask.kind,"followup");assert.ok(input.existingTodos.some((t:any)=>t.id===todo.id));
    return {...empty(),replyReview:[{messageIds:[request.id],text:"也请确认复测版本和范围，方便下一步对齐。",reason:"已有回复尚未明确下一步的必要信息",confidence:1,
      claims:[{text:"复测版本和范围仍待对齐",sourceIds:[todo.id,own.id]}]}]};
  };
  host.verifyReply=async(_a,json)=>{verified++;assert.equal(JSON.parse(json).recommendationReview.kind,"followup");return supportedReply();};
  await w.controller.unanswered.run();const {pendingReplies}=await import("../src/reply-feedback.js");
  assert.equal(calls,1);assert.equal(verified,1,JSON.stringify(p.controller!.replyReview));assert.equal(pendingReplies(w.s).length,1);assert.equal(sends,0);
  todo.detail="版本已确认，现在只需对齐复测范围";assert.equal(pendingReplies(w.s).length,0);
});

test("proactive recommendations reconsider no-reply decisions when linked pending work changes",async t=>{
  const {w,host,p}=await fixture(t);const request=reviewMessage("sent-request");w.s.messages.push(request);
  const todo=addLifecycleTodo(w,p,"sent-pending");todo.messageIds=[request.id];
  w.s.messages=w.s.messages.filter(m=>m.id!=="source-"+todo.id);
  w.s.replies.push({id:"original-answer",runId:"original-answer",chatId:request.chatId,at:[request.senderId],text:"已收到",state:"sent",sentAt:Date.now()-10000,
    automatic:{owner:"owner",controllerId:p.id,sourceIds:[request.id],snapshot:"old",text:"已收到",verifiedAt:1,confidence:1}});
  let calls=0;host.control=async(_a,json)=>{calls++;const input=JSON.parse(json);return {...empty(),replyReview:[{messageIds:[request.id],reason:"没有实质新增内容",confidence:1}]};};
  await w.controller.unanswered.run();assert.equal(calls,1);
  await w.controller.unanswered.run();assert.equal(calls,1);
  todo.detail="已有新的复测结论需要回告";
  await w.controller.unanswered.run();assert.equal(calls,2);assert.equal(w.s.replies.length,1);
});

test("proactive recommendations rotate quiet conversations after thirty minutes without spinning",async t=>{
  const {w,host,p}=await fixture(t);const m=reviewMessage("quiet-followup");w.s.messages.push(m);
  let calls=0;host.control=async()=>{calls++;return {...empty(),replyReview:[{messageIds:[m.id],reason:"目前无需补充",confidence:1}]};};
  await w.controller.unanswered.run();assert.equal(calls,1);
  p.controller!.replyReview!.checked[m.id]!.checkedAt=Date.now()-29*60000;
  await w.controller.unanswered.run();assert.equal(calls,1);
  p.controller!.replyReview!.checked[m.id]!.checkedAt=Date.now()-31*60000;
  await w.controller.unanswered.run();assert.equal(calls,2);
  await w.controller.unanswered.run();assert.equal(calls,2);assert.equal(w.s.replies.length,0);
});

test("proactive recommendations load same-peer pending work beyond the latest source and reject stale adoption",async t=>{
  const {w,host,p}=await fixture(t);w.s.chats[0]!.kind="direct";
  const todo=addLifecycleTodo(w,p,"related-older-work");
  const request={...reviewMessage("latest-related-question",50000),seq:2};
  w.s.messages.push(request,{...reviewMessage("latest-owner-response",30000),seq:3,own:true,senderId:"owner",text:"我先核对"});
  const unrelated=addLifecycleTodo(w,p,"other-peer");unrelated.senderId="bob";
  host.control=async(_a,json)=>{const input=JSON.parse(json);assert.deepEqual(input.existingTodos.map((t:any)=>t.id),[todo.id]);return reviewResult(input);};
  host.verifyReply=async()=>supportedReply();await w.controller.unanswered.run();
  const {pendingReplies}=await import("../src/reply-feedback.js");const reply=pendingReplies(w.s)[0]!;assert.ok(reply);
  todo.detail="事项范围发生变化";assert.equal(pendingReplies(w.s).length,0);
  await assert.rejects(w.send(reply.id,reply.text),/来源会话已变化/);
  await assert.rejects(w.sendMessage("owner",reply.chatId,"stale-followup",{text:reply.text,reply:{id:reply.id,text:reply.text}}),/状态已变化/);
});

for(const method of ["send","composer"] as const)test(`proactive supplement supports ${method} adoption once and preserves original delivery`,async t=>{
  const {w,host,p,cli,root}=await fixture(t);w.s.chats[0]!.kind="direct";
  const request=reviewMessage("already-sent-request");w.s.messages.push(request);
  const original={id:"delivered-original",runId:"original",chatId:request.chatId,at:[request.senderId],text:"原来的实际答复",state:"sent" as const,sentAt:Date.now()-20000,
    automatic:{owner:"owner",controllerId:p.id,sourceIds:[request.id],snapshot:"old",text:"原来的实际答复",verifiedAt:1,confidence:1}};
  w.s.replies.push(original);let sends=0;cli.call=async()=>{sends++;return {errcode:0};};
  host.control=async(_a,json)=>reviewResult(JSON.parse(json),1);host.verifyReply=async()=>supportedReply();
  await w.controller.unanswered.run();const {pendingReplies}=await import("../src/reply-feedback.js");const reply=pendingReplies(w.s)[0]!;
  assert.ok(reply?.recommendation);assert.equal(reply.unanswered?.kind,"followup");assert.equal(sends,0);
  const disk=new Store(root);await disk.load();assert.equal(pendingReplies(disk.state).length,1);
  if(method==="send"){
    await w.send(reply.id,reply.text);await assert.rejects(w.send(reply.id,reply.text));
  } else {
    const content={text:reply.text,reply:{id:reply.id,text:reply.text}};
    await w.sendMessage("owner",reply.chatId,"adopt-followup",content);
    await w.sendMessage("owner",reply.chatId,"adopt-followup",content);
  }
  assert.equal(sends,1);assert.equal(original.text,"原来的实际答复");assert.equal(original.state,"sent");assert.equal(pendingReplies(w.s).length,0);
});

for(const mode of ["already-expressed","wait","unknown","paused","blocked"] as const)test(`proactive supplements withhold ${mode} replies`,async t=>{
  const {w,host,p}=await fixture(t);w.s.chats[0]!.kind="direct";
  const request=reviewMessage("guarded-followup");w.s.messages.push(request,{...reviewMessage("guarded-own",30000),seq:2,own:true,senderId:"owner"});
  if(mode==="unknown")w.s.replies.push({id:"uncertain",runId:"uncertain",chatId:request.chatId,at:[request.senderId],text:"结果不明的回复",state:"unknown",
    automatic:{owner:"owner",controllerId:p.id,sourceIds:[request.id],snapshot:"old",text:"结果不明的回复",verifiedAt:1,confidence:1}});
  if(mode==="paused")w.s.paused=true;
  if(mode==="blocked")w.s.blockedChatIds=[request.chatId];
  let calls=0;host.control=async(_a,json)=>{calls++;return reviewResult(JSON.parse(json),1);};
  host.verifyReply=async()=>({...supportedReply(),alreadyAnswered:mode==="already-expressed",waitRequested:mode==="wait"});
  await w.controller.unanswered.run();assert.equal(w.s.replies.filter(r=>r.state==="draft").length,0);
  assert.equal(calls,["unknown","paused","blocked"].includes(mode)?0:1);
});

test("proactive draft review withdraws a recommendation that no longer adds value",async t=>{
  const {w,host,p}=await fixture(t);const m=reviewMessage("withdraw-refined-draft");w.s.messages.push(m);
  host.control=async(_a,json)=>reviewResult(JSON.parse(json));host.verifyReply=async()=>supportedReply();
  await w.controller.unanswered.run();assert.equal(w.s.replies.length,1);
  p.controller!.replyReview!.checked[m.id]!.checkedAt=Date.now()-16*60000;
  host.control=async(_a,json)=>{assert.equal(JSON.parse(json).replyTask.kind,"refine");return {...empty(),replyReview:[{messageIds:[m.id],reason:"已充分回答，无新增内容",confidence:1}]};};
  await w.controller.unanswered.run();assert.equal(w.s.replies.length,0);
});

test("proactive review leaves room for new requests and rotates quiet work while continuously refilling slots",async t=>{
  const {w,host,p}=await fixture(t);p.controller!.replyConcurrency=1;
  const seen:string[]=[];
  for(let i=0;i<11;i++){
    const chatId="quiet-"+i;w.s.chats.push({...w.s.chats[0]!,id:chatId,kind:"direct"});
    w.s.messages.push({...reviewMessage("quiet-source-"+i),chatId});
  }
  host.control=async(_a,json)=>{const input=JSON.parse(json);seen.push(input.newMessages[0].id);return {...empty(),replyReview:[{messageIds:[input.newMessages[0].id],reason:"暂无新增信息",confidence:1}]};};
  await w.controller.unanswered.run();assert.equal(seen.length,11);
  await w.controller.unanswered.run();assert.equal(seen.length,11);
  for(let i=0;i<11;i++)p.controller!.replyReview!.checked["quiet-source-"+i]!.checkedAt=Date.now()-(50-i)*60000;
  const fresh=reviewMessage("fresh-first");w.s.messages.push(fresh);seen.length=0;
  await w.controller.unanswered.run();assert.equal(seen.length,12);assert.equal(seen[0],fresh.id);
  assert.deepEqual(seen.slice(1),Array.from({length:11},(_,i)=>"quiet-source-"+i));
  await w.controller.unanswered.run();assert.equal(seen.length,12);
});

test("proactive supplements discard a late verification after pending work changes",async t=>{
  const {w,host,p}=await fixture(t);w.s.chats[0]!.kind="direct";
  const todo=addLifecycleTodo(w,p,"followup-race");
  w.s.messages.push({...reviewMessage("followup-race-own",30000),seq:2,own:true,senderId:"owner"});
  host.control=async(_a,json)=>reviewResult(JSON.parse(json),1);
  host.verifyReply=async()=>{todo.detail="候选生成后范围已变化";return supportedReply();};
  await w.controller.unanswered.run();assert.equal(w.s.replies.length,0);
  assert.equal(p.controller!.replyReview!.checked[todo.messageIds[0]!]!.outcome,"superseded");
});

test("group reply review keeps the latest mention as its request after other members continue talking",async t=>{
  const {w,host}=await fixture(t);
  const request={...reviewMessage("group-request"),seq:701,text:"@owner 请建议升级后怎么自动通知维护人"};
  const chatter={...reviewMessage("group-discussion"),seq:702,senderId:"bob",mentions:[],text:"我这边已经更新了库结构"};
  w.s.messages.push(request,chatter);w.history=async()=>[request,chatter];
  let calls=0;host.control=async(_a,json)=>{
    calls++;const input=JSON.parse(json);assert.deepEqual(input.newMessages.map((m:Message)=>m.id),[request.id]);
    assert.ok(input.conversation.some((m:Message)=>m.id===chatter.id));return reviewResult(input);
  };
  host.verifyReply=async()=>supportedReply();await w.controller.unanswered.run();
  const {pendingReplies}=await import("../src/reply-feedback.js");
  assert.equal(calls,1);assert.equal(pendingReplies(w.s).length,1);
  assert.deepEqual(pendingReplies(w.s)[0]!.unanswered!.sourceIds,[request.id]);
});

test("a group request far behind the current tail reads the latest replies before deciding",async t=>{
  const {w,host,p}=await fixture(t);const request={...reviewMessage("tail-request"),seq:701};
  const answered={...reviewMessage("tail-answer"),seq:900,own:true,senderId:"owner",mentions:[],text:"这个触发入口已经回答清楚"};
  w.s.messages.push(request);w.s.chats[0]!.latestSeq=900;let fetches=0;
  w.history=async(_id,seq)=>{fetches++;return seq?[request]:[answered];};
  host.control=async(_a,json)=>{const input=JSON.parse(json);assert.ok(input.conversation.some((m:Message)=>m.id===answered.id));return {...empty(),replyReview:[{messageIds:[request.id],reason:"本人已在最新后文回答",confidence:1}]};};
  await w.controller.unanswered.run();assert.equal(fetches,2);assert.equal(w.s.replies.length,0);
  assert.equal(p.controller!.replyReview!.checked[request.id]!.outcome,"no_reply");
});

for(const citeFile of [false,true])
test(`an unrelated unread historical file ${citeFile?"cannot support a claim":"does not block a text reply"}`,async t=>{
  const {w,host}=await fixture(t);const source={...reviewMessage("current-request"),seq:701};
  const oldFile={...imageMessage("old-review-file"),seq:600,time:source.time-3600000,senderId:"bob",mentions:[],attachment:{...imageMessage("old-review-file").attachment!,kind:"file" as const}};
  w.s.messages.push(oldFile,source);w.history=async()=>[source];
  host.control=async(_a,json)=>{const input=JSON.parse(json);assert.ok(input.conversation.some((m:Message)=>m.id===oldFile.id));const result=reviewResult(input);if(citeFile)result.replyReview![0]!.claims![0]!.sourceIds=[oldFile.id];return result;};
  let verified=0;host.verifyReply=async()=>{verified++;return supportedReply();};
  await w.controller.unanswered.run();assert.equal(w.s.replies.length,citeFile?0:1);assert.equal(verified,citeFile?0:1);
});

test("an image taking over one minute still reaches generation and independent verification",async t=>{
  const {w,host}=await fixture(t);let now=Date.now();t.mock.method(Date,"now",()=>now);
  const deadlines:{at:number;controller:AbortController}[]=[];
  t.mock.method(AbortSignal,"timeout",(ms:number)=>{const controller=new AbortController();deadlines.push({at:now+ms,controller});return controller.signal;});
  const source={...reviewMessage("slow-image-request"),seq:701},image={...imageMessage("slow-image"),seq:702,time:source.time+1000,mentions:[]};
  w.s.messages.push(source);w.history=async()=>[source,image];w.files.download=async()=>{};w.files.preview=async()=>({bytes:png,mime:"image/png"});
  host.readImage=async()=>{now+=61000;for(const deadline of deadlines)if(deadline.at<=now)deadline.controller.abort(new DOMException("deadline","TimeoutError"));return {state:"read",detail:"技能触发配置截图"};};
  host.control=async(_a,json)=>{const input=JSON.parse(json);return {...empty(),replyReview:[{messageIds:input.newMessages.map((m:Message)=>m.id),text:"这个技能准备用什么事件触发？",reason:"核对事件入口",confidence:.95,claims:[{text:"待核对触发入口",sourceIds:[source.id,image.id]}]}]};};
  let verified=0;host.verifyReply=async()=>{verified++;return supportedReply();};
  await w.controller.unanswered.run();assert.equal(verified,1);assert.equal(w.s.replies.length,1);
});

for(const decision of ["answered","unsupported"] as const)
test(`group reply review persists the actual ${decision} reason instead of only marking it checked`,async t=>{
  const {w,host,p}=await fixture(t);const request={...reviewMessage("request-reason"),seq:701};
  const tail={...reviewMessage("discussion-reason"),seq:702,mentions:[],senderId:"bob"};w.s.messages.push(request,tail);
  w.history=async()=>[request,tail];
  host.control=async(_a,json)=>decision==="answered"?{...empty(),replyReview:[{messageIds:[request.id],reason:"本人已在后文给出该技能的触发入口",confidence:1}]}:reviewResult(JSON.parse(json));
  host.verifyReply=async()=>({...supportedReply(),supported:false,reason:"缺少可引用的触发事件样例"});
  await w.controller.unanswered.run();
  const check=p.controller!.replyReview!.checked[request.id]!;
  assert.equal(check.outcome,decision==="answered"?"no_reply":"insufficient_evidence");
  assert.match(check.reason!,decision==="answered"?/本人已在后文/:/缺少可引用/);assert.ok(check.checkedAt);assert.equal(w.s.replies.length,0);
});

test("a loaded communication style ID is valid evidence when extracting a new todo",async t=>{
  const {w,host,p}=await fixture(t);const source=message("style-evidence-task");w.s.messages.push(source);
  p.controller!.memories.push({id:"loaded-style",fact:"简短直接",messageIds:[],status:"active",style:{dimension:"tone",basis:"explicit"}});
  host.control=async()=>({...empty(),coverage:{...empty().coverage!,preferences:{status:"checked",reason:"采用已读表达习惯",sourceIds:["loaded-style"]}},items:[draft(source)]});
  await w.controller.run();assert.equal(w.s.todos.length,1);assert.ok(w.s.triaged.includes(source.id));
});

test("a final project citation triggers a real profile read before the todo is reconsidered",async t=>{
  const {w,host,local}=await fixture(t);const source=message("profile-read-task");w.s.messages.push(source);let calls=0;
  host.control=async(_a,json)=>{
    calls++;const input=JSON.parse(json);
    if(calls===1)assert.equal(input.projects.find((p:any)=>p.id===local.id)?.description,undefined);
    else assert.ok(input.projects.find((p:any)=>p.id===local.id)?.description);
    return {...empty(),coverage:{...empty().coverage!,projects:{status:"checked",reason:"核对该项目职责",sourceIds:[local.id]}},items:[draft(source)]};
  };
  await w.controller.run();assert.equal(calls,2);assert.equal(w.s.todos.length,1);assert.ok(w.s.triaged.includes(source.id));
});

test("an unresolved project scope performs discovery before saving a clarification todo",async t=>{
  const {w,host}=await fixture(t);const source={...message("unknown-iwms-project"),text:"IWMS5-ZETA DDL 通知触发"};w.s.messages.push(source);let calls=0;
  host.control=async(_a,json)=>{
    calls++;const input=JSON.parse(json);
    if(calls>1)assert.ok(input.retrieval.responses.some((r:any)=>r.request.kind==="search" && r.request.scope==="projects" && r.projectIds.length===0));
    return {...empty(),coverage:{...empty().coverage!,projects:{status:"needs_clarification",reason:"待确认该工程的仓库归属",sourceIds:[]}},
      items:[{...draft(source),needsClarification:true,questions:["IWMS5-ZETA 的目标仓库在哪里？"]}]};
  };
  await w.controller.run();assert.equal(calls,2);assert.equal(w.s.todos.length,1);assert.equal(w.s.todos[0]!.needsClarification,true);assert.ok(w.s.triaged.includes(source.id));
});

test("project discovery reads matching responsibilities before accepting an ownership gap",async t=>{
  const {w,host,local,root}=await fixture(t);const source={...message("ambiguous-ddl-project"),text:"IWMS DDL 自动通知"};
  const target=local.target;if(target.kind!=="local")throw Error("local fixture required");
  target.path=root;host.projects=async()=>[{id:target.workspaceId,name:local.name,path:root}];
  await writeFile(join(root,"README.md"),"另一个平台的 DDL 自动通知工具，不负责 IWMS 的库结构抽取");w.s.messages.push(source);let calls=0;
  host.control=async(_a,json)=>{
    calls++;const input=JSON.parse(json);
    if(calls>1){assert.ok(input.retrieval.responses.some((r:any)=>r.request.scope==="projects" && r.projectIds.includes(local.id)));assert.ok(input.projects.find((p:any)=>p.id===local.id)?.description);}
    return {...empty(),coverage:{...empty().coverage!,projects:{status:"needs_clarification",reason:"已查相似项目，当前请求的技能仓库仍需确认",sourceIds:[]}},items:[{...draft(source),needsClarification:true,questions:["IWMS 技能在哪个仓库维护？"]}]};
  };
  await w.controller.run();assert.equal(calls,2);assert.equal(w.s.todos.length,1);assert.equal(w.s.todos[0]!.needsClarification,true);
});

test("ready failures in newer chats do not starve an unprocessed group request",async t=>{
  const {w,host,p}=await fixture(t);let now=Date.now();t.mock.method(Date,"now",()=>now);
  const sources=["newest","second","target","oldest"].map((id,i)=>({...message(id,id),time:now-(i+1)*60000}));
  w.s.chats=sources.map(m=>({...w.s.chats[0]!,id:m.chatId}));w.s.messages.push(...sources);
  const selected:string[]=[];
  host.control=async(_a,json)=>{const source=JSON.parse(json).newMessages[0] as Message;selected.push(source.id);if(source.id!=="target")throw Error("temporary retrieval failure");return {...empty(),items:[draft(source)]};};
  contextState(p).selectionCount=0;
  contextState(p).messageRetries=Object.fromEntries(sources.map(m=>[m.id,{attempts:1,nextAttemptAt:now-1,error:"previous read failed"}]));
  for(let i=0;i<3;i++){
    const input=(w.controller as any).nextMessages();
    await (w.controller as any).runMessages([input]).catch(()=>{});now+=10*60000;p.controller!.lastFinishedAt=0;
  }
  assert.deepEqual(selected,["newest","second","target"]);assert.equal(w.s.todos.length,1);
});

test("group recommendation fetches and reads the unmentioned image following its mention", async t => {
  const {w,host}=await fixture(t);
  const mention={...reviewMessage("group:701"),seq:701,text:"@owner 这个技能怎么自动触发？"};
  const image={...imageMessage("group:702"),seq:702,time:mention.time+1000,mentions:[]};
  w.s.messages.push(mention);
  let fetched=0,read=0,generated=0,verified=0;
  w.history=async(chatId,seq)=>{assert.equal(chatId,"group");assert.equal(seq,701);fetched++;return [mention,image];};
  w.files.download=async()=>{};
  w.files.preview=async()=>({bytes:png,mime:"image/png"});
  host.readImage=async()=>{read++;return {state:"read",detail:"技能示例使用人工执行，未说明自动触发入口"};};
  host.control=async(_a,json)=>{
    const input=JSON.parse(json);generated++;
    assert.deepEqual(input.newMessages.map((m:Message)=>m.id),[mention.id,image.id]);
    assert.equal(input.conversation.find((m:Message)=>m.id===image.id)?.attachment?.reading?.state,"read");
    return {...empty(),replyReview:[{messageIds:[mention.id,image.id],text:"这个技能准备由哪个事件触发？",reason:"基于文字和截图核对触发方式",confidence:.95,
      claims:[{text:"已有技能待确认触发入口",sourceIds:[mention.id,image.id]}]}]};
  };
  host.verifyReply=async(_a,json,images)=>{
    verified++;assert.equal(images.length,1);assert.equal(images[0]!.sourceId,image.id);
    assert.ok(JSON.parse(json).context.some((m:Message)=>m.id===image.id));return supportedReply();
  };
  await w.controller.unanswered.run();
  assert.equal(fetched,1);assert.equal(read,1);assert.equal(generated,1);assert.equal(verified,1);
  assert.equal(w.s.replies.length,1);assert.equal(w.s.replies[0]!.state,"draft");
  const {pendingReplies}=await import("../src/reply-feedback.js");
  assert.equal(pendingReplies(w.s).length,1);assert.equal(w.s.todos.length,0);assert.deepEqual(w.s.triaged,[]);
  await w.controller.unanswered.run();assert.equal(fetched,1);assert.equal(generated,1);
});

test("a later unmentioned image invalidates the checked recommendation and is fetched on the next scan", async t => {
  const {w,host}=await fixture(t);
  const mention={...reviewMessage("group:701"),seq:701};
  const image={...imageMessage("group:702"),seq:702,time:mention.time+1000,mentions:[]};
  w.s.messages.push(mention);
  let history=[mention],fetched=0,generated=0;
  w.history=async()=>{fetched++;return history;};
  w.files.download=async()=>{};w.files.preview=async()=>({bytes:png,mime:"image/png"});
  host.readImage=async()=>({state:"read",detail:"补充技能截图"});
  host.verifyReply=async()=>supportedReply();
  host.control=async(_a,json)=>{
    const input=JSON.parse(json);generated++;
    return {...empty(),replyReview:[{messageIds:input.newMessages.map((m:Message)=>m.id),text:"请确认技能的触发入口。",reason:"请求触发方式",confidence:.95,
      claims:[{text:"触发入口待核对",sourceIds:input.newMessages.map((m:Message)=>m.id)}]}]};
  };
  await w.controller.unanswered.run();
  const {pendingReplies}=await import("../src/reply-feedback.js");
  assert.equal(pendingReplies(w.s).length,1);
  history=[mention,image];w.s.chats[0]!.latestSeq=702;w.s.chats[0]!.lastTime+=1000;
  assert.equal(pendingReplies(w.s).length,0);
  await w.controller.unanswered.run();
  assert.equal(fetched,2);assert.equal(generated,2);assert.equal(pendingReplies(w.s).length,1);
  assert.deepEqual(pendingReplies(w.s)[0]!.unanswered!.sourceIds,[mention.id,image.id]);
});

for (const interruption of ["answered","blocked","fetch-failed","edited-during-image-read"] as const)
test(`group image acquisition withholds a recommendation when ${interruption}`, async t => {
  const {w,host,p}=await fixture(t);
  const mention={...reviewMessage("group:701"),seq:701};
  const image={...imageMessage("group:702"),seq:702,time:mention.time+1000,mentions:[]};
  const answer={...message("group:703"),seq:703,own:true,senderId:"owner",mentions:[],time:image.time+1000};
  w.s.messages.push(mention);
  w.history=async()=>{
    if(interruption==="fetch-failed")throw Error("group history unavailable");
    if(interruption==="blocked")w.s.blockedChatIds=["group"];
    return interruption==="answered"?[mention,image,answer]:[mention,image];
  };
  w.files.download=async()=>{};w.files.preview=async()=>({bytes:png,mime:"image/png"});
  host.readImage=async()=>{mention.text="来源已修订";return {state:"read",detail:"技能截图"};};
  let calls=0;host.control=async(_a,json)=>{calls++;return reviewResult(JSON.parse(json));};
  await w.controller.unanswered.run();
  assert.equal(calls,0);assert.equal(w.s.replies.length,0);assert.equal(w.s.todos.length,0);assert.deepEqual(w.s.triaged,[]);
  if(interruption==="blocked" || interruption==="fetch-failed")assert.equal(w.s.messages.length,1);
  if(interruption==="fetch-failed" || interruption==="edited-during-image-read"){
    const latest=interruption==="fetch-failed"?mention:image;
    assert.ok(p.controller!.replyReview!.checked[latest.id]!.retryAt);
  }
});

test("unanswered lane covers already-triaged historical questions and persists recommendations without creating todos", async t=>{
  const {w,host,p,root}=await fixture(t);const m=reviewMessage("unanswered-history",2*86400000);w.s.messages.push(m);w.s.triaged.push(m.id);
  let calls=0;host.control=async(_a,json)=>{calls++;const input=JSON.parse(json);assert.equal(input.mode,"unanswered-replies");assert.ok(input.conversation.some((row:Message)=>row.id===m.id));return reviewResult(input,1);};
  host.verifyReply=async()=>supportedReply();
  await w.controller.unanswered.run();
  assert.equal(calls,1);assert.equal(w.s.todos.length,0);assert.deepEqual(w.s.triaged,[m.id]);
  assert.equal(w.s.replies.length,1);assert.equal(w.s.replies[0]!.state,"draft");assert.ok(w.s.replies[0]!.unanswered);
  assert.equal(p.controller!.phase,"idle");await w.controller.unanswered.run();assert.equal(calls,1);
  const restored=new Store(root);await restored.load();assert.ok(restored.state.replies[0]!.unanswered);assert.ok(restored.state.projects.find(p=>p.controller)!.controller!.replyReview!.checked[m.id]);
});

test("unanswered lane preserves the real DSH host receiver", async t=>{
  const {w,root}=await fixture(t);
  const m=reviewMessage("bound-host");w.s.messages.push(m);
  let calls=0;
  const dsh=new DshHost({on(){},tokenMeter,llm:{
    resolveModelInfo:async()=>({context:{contextWindow:131072}}),
    stream:async function*(){calls++;yield {type:"text-delta",text:JSON.stringify({answer:"",items:[],memories:[],replyReview:[{messageIds:[m.id],reason:"无需回复",confidence:1}]})};yield {type:"finish",reason:{kind:"stop"}};},
  }},root,resolve("."));
  w.host=dsh;
  await w.controller.unanswered.run();
  assert.equal(calls,1);
  assert.equal(w.controller.project!.controller!.replyReview!.checked[m.id]!.error,undefined);
  assert.equal(w.s.replies.length,0);
});

test("native controller selects the current Agent model without changing the desktop default", async t=>{
  const {root,p}=await fixture(t);
  const selections:unknown[]=[];
  const agent={model:{select:(value:unknown)=>selections.push(value)},ctx:{tools:{restrict(){},guard(){}}}};
  const host=new DshHost({on(){},llm:{resolveCallConfig:async(value:unknown)=>value},
    sessionController:{rename:async()=>{},agents:{resolveAgent:async()=>({agent})}}},root,resolve("."));
  assert.equal(await host.ensureControllerSession(p.assistant,"current-sdk",async()=>assert.fail("existing identity must survive")),"current-sdk");
  assert.deepEqual(selections,[{provider:p.assistant.provider,model:p.assistant.model}]);
});

test("unanswered lane independently verifies reliable recent answers and shares source deduplication with immediate replies", async t=>{
  const {w,host,cli}=await fixture(t);host.verifyReply=async()=>supportedReply();const m=reviewMessage("unanswered-reliable");w.s.messages.push(m);let sends=0,verified=0;
  cli.call=async()=>{sends++;return {errcode:0};};host.verifyReply=async()=>{verified++;return supportedReply();};
  host.control=async(_a,json)=>reviewResult(JSON.parse(json),1);
  await w.controller.unanswered.run();assert.equal(sends,1);assert.equal(verified,1);assert.equal(w.s.replies[0]!.state,"sent");
  const {prepareAutomaticReply}=await import("../src/automatic-reply.js");
  const duplicate=await prepareAutomaticReply(w,{messageIds:[m.id],text:"重复回答",confidence:1,claims:[{text:"版本",sourceIds:[m.id]}]},[m],[m],w.controllerSignal);
  assert.equal(duplicate.suppressed,true);await w.controller.unanswered.run();assert.equal(sends,1);
});

test("unanswered lane makes progress while the history controller is awaiting a different conversation", async t=>{
  const {w,host}=await fixture(t);host.verifyReply=async()=>supportedReply();w.s.chats.push({...w.s.chats[0]!,id:"other",kind:"direct"});
  const realtime=reviewMessage("history-held"),backlog=reviewMessage("parallel-backlog",2*86400000);backlog.chatId="other";
  w.s.messages.push(realtime,backlog);const entered=deferred(),release=deferred();
  host.control=async(_a,json)=>{const input=JSON.parse(json);if(input.mode==="unanswered-replies")return reviewResult(input);entered.resolve();await release.promise;return empty();};
  const history=w.controller.run();await entered.promise;assert.ok(w.controller.replyChats.has("group"));
  await w.controller.unanswered.run();assert.equal(w.s.replies[0]?.chatId,"other");assert.equal(w.s.triaged.includes(realtime.id),false);
  release.resolve();await history;assert.equal(w.controller.replyChats.size,0);
});

test("immediate replies preempt a delayed recommendation for the same conversation", async t=>{
  const {w,host,cli}=await fixture(t);host.verifyReply=async()=>supportedReply();const m=reviewMessage("preempt-recommendation");w.s.messages.push(m);
  const entered=deferred(),release=deferred();let sends=0;
  cli.call=async()=>{sends++;return {errcode:0};};host.verifyReply=async()=>supportedReply();
  host.control=async(_a,json)=>{const input=JSON.parse(json);if(input.mode==="unanswered-replies"){entered.resolve();await release.promise;return reviewResult(input);}
    return {...empty(),automaticReply:{messageIds:[m.id],text:"已核对为3.3版本。",confidence:1,claims:[{text:"版本",sourceIds:[m.id]}]}};};
  const scan=w.controller.unanswered.run();await entered.promise;await w.controller.run();release.resolve();await scan;
  assert.equal(sends,1);assert.equal(w.s.replies.length,1);assert.equal(w.s.replies[0]!.state,"sent");assert.equal(w.s.replies[0]!.unanswered,undefined);
});

for(const change of ["new-message","manual-send","block","logout","same-source-edit"] as const)test(`unanswered recommendation rejects stale state after ${change}`,async t=>{
  const {w,host,cli}=await fixture(t);host.verifyReply=async()=>supportedReply();const m=reviewMessage("stale-"+change);w.s.messages.push(m);
  host.control=async(_a,json)=>reviewResult(JSON.parse(json));await w.controller.unanswered.run();const reply=w.s.replies[0]!;assert.ok(reply.unanswered);
  let sends=0;cli.call=async()=>{sends++;return {errcode:0};};
  if(change==="new-message")w.s.messages.push({...message("new-owner-answer"),seq:2,own:true,text:"我已回复"});
  if(change==="manual-send")await w.sendMessage("owner","group","own-message",{text:"已确认"});
  if(change==="block")w.s.blockedChatIds=["group"];
  if(change==="logout")w.s.account=undefined;
  if(change==="same-source-edit")m.text="改为4.0版本";
  const previous=sends;
  await assert.rejects(w.sendMessage("owner","group","stale-draft-send",{text:reply.text,reply:{id:reply.id,text:reply.text}}));
  assert.equal(sends,previous);
});

test("unanswered unknown delivery never retries and unavailable verification withholds a recommendation",async t=>{
  const {w,host,cli}=await fixture(t);host.verifyReply=async()=>supportedReply();const m=reviewMessage("unanswered-unknown");w.s.messages.push(m);let sends=0;
  host.control=async(_a,json)=>reviewResult(JSON.parse(json),1);host.verifyReply=async()=>supportedReply();cli.call=async()=>{sends++;throw Error("timeout");};
  await w.controller.unanswered.run();assert.equal(w.s.replies[0]!.state,"unknown");await w.controller.unanswered.run();await w.monitor();assert.equal(sends,1);
  const next={...reviewMessage("unanswered-no-verifier"),seq:2};w.s.messages.push(next);host.verifyReply=undefined;
  await w.controller.unanswered.run();assert.equal(w.s.replies.some(r=>r.unanswered?.sourceIds.includes(next.id)),false);assert.equal(sends,1);
});

test("unanswered lane only scans the latest eligible source per conversation and backs off malformed coverage",async t=>{
  const {w,host,p}=await fixture(t);w.s.chats.push({...w.s.chats[0]!,id:"direct",kind:"direct"},{...w.s.chats[0]!,id:"service",kind:"service"});
  const valid=Array.from({length:20},(_,i)=>({...reviewMessage("coverage-"+i,60000+i*1000),chatId:"direct",seq:i+1}));
  w.s.messages.push(...valid,{...reviewMessage("not-mentioned"),mentions:[]}, {...reviewMessage("bot"),chatId:"service"}, {...reviewMessage("own"),own:true});
  const seen:string[]=[];host.control=async(_a,json)=>{const input=JSON.parse(json);seen.push(...input.newMessages.map((m:Message)=>m.id));return {...empty(),replyReview:input.newMessages.map((m:Message)=>({messageIds:[m.id],reason:"对话已经结束，无需回应",confidence:1}))};};
  await w.controller.unanswered.run();assert.deepEqual(seen,[valid.at(-1)!.id]);assert.equal(w.s.replies.length,0);
  const bad={...reviewMessage("coverage-bad"),chatId:"direct",seq:21};w.s.messages.push(bad);host.control=async()=>({...empty(),replyReview:[]});
  await w.controller.unanswered.run();assert.ok(p.controller!.replyReview!.checked[bad.id]!.retryAt!>Date.now());assert.equal(w.s.triaged.includes(bad.id),false);
});

test("manual adoption sends a reviewed recommendation once and suppresses subsequent automatic answers",async t=>{
  const {w,host,cli}=await fixture(t);host.verifyReply=async()=>supportedReply();const m=reviewMessage("adopt-reviewed");w.s.messages.push(m);
  host.control=async(_a,json)=>reviewResult(JSON.parse(json));await w.controller.unanswered.run();const reply=w.s.replies[0]!;
  let sends=0;cli.call=async()=>{sends++;return {errcode:0};};
  assert.deepEqual(await w.sendMessage("owner","group","adopt-reviewed-request",{text:reply.text,reply:{id:reply.id,text:reply.text}}),{state:"sent"});
  assert.equal(reply.state,"sent");await w.controller.unanswered.run();assert.equal(sends,1);
  const {prepareAutomaticReply}=await import("../src/automatic-reply.js");
  assert.equal((await prepareAutomaticReply(w,{messageIds:[m.id],text:"另一个自动答复",confidence:1,claims:[{text:"版本",sourceIds:[m.id]}]},[m],[m],w.controllerSignal)).suppressed,true);
});

test("failed independent verification withholds a manual recommendation",async t=>{
  const {w,host}=await fixture(t);host.verifyReply=async()=>supportedReply();w.s.messages.push(reviewMessage("verifier-unavailable"));
  host.control=async(_a,json)=>reviewResult(JSON.parse(json),1);host.verifyReply=async()=>{throw Error("service unavailable");};
  await w.controller.unanswered.run();assert.equal(w.s.replies.length,0);
});

test("changed source recommendations leave pending and can be regenerated",async t=>{
  const {w,host}=await fixture(t);host.verifyReply=async()=>supportedReply();const m=reviewMessage("source-refresh");w.s.messages.push(m);let calls=0;
  host.control=async(_a,json)=>{calls++;return reviewResult(JSON.parse(json));};await w.controller.unanswered.run();
  const {pendingReplies}=await import("../src/reply-feedback.js");assert.equal(pendingReplies(w.s).length,1);
  m.text="需要核对4.0版本";assert.equal(pendingReplies(w.s).length,0);
  await w.controller.unanswered.run();assert.equal(calls,2);assert.equal(pendingReplies(w.s).length,1);assert.equal(w.s.replies.length,1);
});

test("continuous traffic never brings older questions back into recommendation selection",async t=>{
  const {w,host}=await fixture(t);host.verifyReply=async()=>supportedReply();const all=Array.from({length:160},(_,i)=>({...reviewMessage("large-source-"+i,60000+i*1000),seq:i+1}));w.s.messages.push(...all);
  const seen=new Set<string>();host.control=async(_a,json)=>{const input=JSON.parse(json);for(const m of input.newMessages)seen.add(m.id);return {...empty(),replyReview:input.newMessages.map((m:Message)=>({messageIds:[m.id],reason:"无需回应",confidence:1}))};};
  for(let n=0;n<3;n++){await w.controller.unanswered.run();w.s.messages.push({...reviewMessage("traffic-"+n),seq:161+n});}
  assert.deepEqual([...seen],[all.at(-1)!.id,"traffic-0","traffic-1"]);
});

test("an unbound manual send awaiting synchronization prevents competing automatic replies",async t=>{
  const {w,host,cli}=await fixture(t);host.verifyReply=async()=>supportedReply();const m=reviewMessage("unbound-manual-source");w.s.messages.push(m);let modelCalls=0,sends=0;
  cli.call=async()=>{sends++;return {errcode:0};};await w.sendMessage("owner","group","unbound-manual",{text:"本人已经回复"});
  host.control=async(_a,json)=>{modelCalls++;return reviewResult(JSON.parse(json),1);};host.verifyReply=async()=>supportedReply();
  await w.controller.unanswered.run();assert.equal(modelCalls,0);
  const {prepareAutomaticReply}=await import("../src/automatic-reply.js");
  assert.equal((await prepareAutomaticReply(w,{messageIds:[m.id],text:"重复回答",confidence:1,claims:[{text:"版本",sourceIds:[m.id]}]},[m],[m],w.controllerSignal)).suppressed,true);assert.equal(sends,1);
});

test("immediate automatic takeover removes obsolete recommendation metadata",async t=>{
  const {w,host,cli}=await fixture(t);host.verifyReply=async()=>supportedReply();const m=reviewMessage("takeover-old-draft");w.s.messages.push(m);
  host.control=async(_a,json)=>reviewResult(JSON.parse(json));await w.controller.unanswered.run();assert.ok(w.s.replies[0]!.unanswered);
  w.s.messages.push({...message("new-context"),seq:2,own:true,text:"补充上下文"});
  const {prepareAutomaticReply,recordPreparedReply}=await import("../src/automatic-reply.js");host.verifyReply=async()=>supportedReply();
  const result=await prepareAutomaticReply(w,{messageIds:[m.id],text:"有依据的新答复",confidence:1,claims:[{text:"版本",sourceIds:[m.id]}]},[m],w.s.messages,w.controllerSignal);assert.ok(result.reply);
  recordPreparedReply(w,result.reply!);assert.equal(w.s.replies[0]!.unanswered,undefined);
  let sends=0;cli.call=async()=>{sends++;return {errcode:0};};await w.serial(()=>w.flushAutomaticReplies());assert.equal(sends,1);
});

test("parallel same-conversation review and intake keep unanswered scanning reserved until both finish",async t=>{
  const {w,p,host}=await fixture(t);p.controller!.reviewConcurrency=2;
  const a=addLifecycleTodo(w,p,"reserve-a");w.s.messages.push({...message('reserved-intake'),seq:2,time:Date.now()-60000});
  const state=reconcileLifecycle(w.s,p,()=>false),entered=deferred(),first=deferred(),second=deferred();let started=0;
  host.control=async(_a,json)=>{const input=JSON.parse(json);if(++started===2)entered.resolve();await(input.event?first.promise:second.promise);return input.event?lifecycleResult(input):empty();};
  const review=w.controller.run(undefined,undefined,undefined,state.pending[a.id]),intake=w.controller.run();
  const work=Promise.all([review,intake]);
  await entered.promise;assert.equal(w.controller.replyChats.get("group"),2);
  first.resolve();
  await review; // Completion, not a platform-dependent number of event-loop turns.
  assert.equal(w.controller.replyChats.get("group"),1);
  const before=started;await w.controller.unanswered.run();assert.equal(started,before);
  second.resolve();await work;assert.equal(w.controller.replyChats.has("group"),false);
});

test("existing verified manual recommendations share unanswered source deduplication",async t=>{
  const {w,host}=await fixture(t);const m=reviewMessage("existing-recommendation");w.s.messages.push(m);
  host.verifyReply=async()=>supportedReply();
  const {prepareAutomaticReply,recordPreparedReply}=await import("../src/automatic-reply.js");
  const proposed={messageIds:[m.id],text:"等待本人确认的答复",confidence:1,delivery:"draft",claims:[{text:"版本",sourceIds:[m.id]}]};
  const prepared=await prepareAutomaticReply(w,proposed,[m],[m],w.controllerSignal);assert.ok(prepared.reply?.recommendation);recordPreparedReply(w,prepared.reply!);
  let calls=0;host.control=async(_a,json)=>{calls++;return reviewResult(JSON.parse(json));};
  await w.controller.unanswered.run();assert.equal(calls,0);assert.equal(w.s.replies.length,1);
  prepared.reply!.state="unknown";
  assert.equal((await prepareAutomaticReply(w,{...proposed,delivery:"automatic"},[m],[m],w.controllerSignal)).suppressed,true);
});

for(const mode of ["outside-week","low-confidence","unsupported","missing-claims","unknown-evidence","unread-image","answered","wait","unclear-recipient"] as const)
test(`latest weekly recommendation withholds ${mode} content`,async t=>{
  const {w,host}=await fixture(t);
  const m=reviewMessage("quality-"+mode,mode==="outside-week"?7*86400000+1000:60000);
  w.s.messages.push(m);
  if(mode==="unread-image")m.attachment=imageMessage("unread").attachment;
  let calls=0;
  host.control=async(_a,json)=>{
    calls++;const result=reviewResult(JSON.parse(json),mode==="low-confidence"?.89:.95);
    if(mode==="missing-claims")delete result.replyReview![0]!.claims;
    if(mode==="unknown-evidence")result.replyReview![0]!.claims![0]!.sourceIds=["not-read"];
    return result;
  };
  host.verifyReply=async()=>({...supportedReply(),supported:mode!=="unsupported",alreadyAnswered:mode==="answered",waitRequested:mode==="wait",recipientClear:mode!=="unclear-recipient"});
  await w.controller.unanswered.run();
  assert.equal(w.s.replies.length,0);
  if(mode==="outside-week")assert.equal(calls,0);
});

test("latest recommendation uses private history and skips obsolete drafts before the newest source settles",async t=>{
  const {w,host}=await fixture(t);
  w.s.chats[0]!.kind="direct";
  const old=reviewMessage("old-topic",8*86400000),first={...reviewMessage("first-topic",60000),seq:2};
  w.s.messages.push(old,first);host.verifyReply=async()=>supportedReply();
  host.control=async(_a,json,_signal,prompt)=>{
    const input=JSON.parse(json);
    assert.ok(input.conversation.some((m:Message)=>m.id===old.id));
    assert.ok(input.conversation.some((m:Message)=>m.id===first.id));
    assert.equal(input.newMessages.length,1);
    assert.ok(input.replyHistory.every((r:any)=>r.state!=="draft"));
    return reviewResult(input);
  };
  await w.controller.unanswered.run();
  const {pendingReplies}=await import("../src/reply-feedback.js");
  assert.equal(pendingReplies(w.s).length,1);
  const original=structuredClone(w.s.replies[0]!);
  const newer={...reviewMessage("newest-topic",1000),seq:3};w.s.messages.push(newer);
  assert.equal(pendingReplies(w.s).length,0);
  await w.controller.unanswered.run();assert.equal(w.s.replies.length,0,"retire the obsolete draft while the new topic settles");
  newer.time=Date.now()-4000;
  await w.controller.unanswered.run();
  assert.equal(w.s.replies.length,1);
  assert.equal(w.s.replies.some(r=>r.id===original.id),false);
  assert.deepEqual(pendingReplies(w.s)[0]!.unanswered!.sourceIds,[newer.id]);
  w.s.messages.push({...reviewMessage("owner-answered"),seq:4,own:true});
  assert.equal(pendingReplies(w.s).length,0);
  await w.controller.unanswered.run();assert.ok(w.s.replies.every(r=>r.id!==original.id));
});

test("a confident withdrawal clears legacy recommendation-only copies and preserves personal and delivery records",async t=>{
  const {w,p,host}=await fixture(t);
  const m=reviewMessage("outdated-legacy");w.s.messages.push(m);
  const {replySnapshot}=await import("../src/reply-feedback.js");
  const base:Reply={id:"personal",runId:"personal",state:"draft",text:"个人输入",at:["alice"],chatId:m.chatId};
  const keep:Reply[]=[base,...(["sent","unknown","sending"] as const).map(state=>({...base,id:state,state}))];w.s.replies.push(...keep);
  for(const id of ["legacy-a","legacy-b"]){
    w.s.replies.push({...base,id,recommendation:{owner:"owner",controllerId:p.id,sourceIds:[m.id],snapshot:replySnapshot(w.s,m.chatId),
      text:base.text,confidence:.96,verifiedAt:Date.now()-20*60000,reason:"先前已核验"}});
  }
  host.control=async()=>({...empty(),replyReview:[{messageIds:[m.id],reason:"该问题已经解决",confidence:.99}]});
  await w.controller.unanswered.run();assert.deepEqual(w.s.replies,keep);
  assert.equal(p.controller!.replyReview!.checked[m.id]!.outcome,"no_reply");
});

test("upgrading recommendation evidence preserves a verified draft only for its original business facts",async t=>{
  const {w,p,host}=await fixture(t);
  const m={...reviewMessage("upgrade-facts"),seq:20};w.s.messages.push(m);
  const todo=addLifecycleTodo(w,p,"upgrade-review");todo.messageIds=[m.id];
  todo.review={eventId:"original",checkedAt:1,nextCheckAt:2,summary:"等待现场记录",nextStep:"核对版本",needsAttention:false};
  host.control=async(_a,json)=>reviewResult(JSON.parse(json));host.verifyReply=async()=>supportedReply();
  await w.controller.unanswered.run();
  const {pendingReplies,replyContextVersion}=await import("../src/reply-feedback.js");
  const {migrateState}=await import("../src/store.js");
  const original=structuredClone(w.s), reply=original.replies[0]!;
  const legacy=replyContextVersion(original,m.chatId,reply.unanswered!.sourceIds,true);
  assert.notEqual(legacy,reply.unanswered!.contextVersion);reply.unanswered!.contextVersion=legacy;
  const migrated=migrateState(structuredClone(original));
  assert.deepEqual(pendingReplies(migrated).map(r=>r.id),[reply.id]);
  original.todos.find(t=>t.id===todo.id)!.detail="更换了接口版本";
  assert.deepEqual(pendingReplies(migrateState(original)),[]);
});

test("recommendations await direct message sync before displaying or regenerating a draft",async t=>{
  const {w,host}=await fixture(t);
  w.s.chats[0]!.kind="direct";
  const m=reviewMessage("direct-head");w.s.messages.push(m);
  let builds=0;
  host.control=async(_a,json)=>{builds++;return reviewResult(JSON.parse(json));};
  host.verifyReply=async()=>supportedReply();
  await w.controller.unanswered.run();const r=w.s.replies[0]!;
  w.cli.call=async args=>args[1]==="detail"?{data:{msgCurrSeq:m.seq+1}}:{data:[]};
  await Workbench.prototype.history.call(w,m.chatId,undefined,undefined,true);
  assert.equal(w.s.chats[0]!.latestSeq,m.seq+1);
  assert.deepEqual(w.progress.pendingReplyIds,[]);
  await assert.rejects(w.send(r.id,r.text));
  await w.controller.unanswered.run();assert.equal(builds,1);assert.deepEqual(w.s.replies,[]);
  w.s.messages.push({...m,id:"new-head",seq:m.seq+1});await w.controller.unanswered.run();
  assert.equal(builds,2);assert.equal(w.progress.draftReplies,1);
});

test("recommendations can read scoped historical originals and wiki evidence before independent verification",async t=>{
  const {w,p,host}=await fixture(t,{...config,autoReplyEnabled:false});
  const entry={...reviewMessage("old-interface"),text:"上次约定的绑定接口传哪个字段？"};
  w.s.messages.push(entry);
  const {ControllerArchive}=await import("../src/controller-archive.js");
  const older={...entry,id:"original-contract",time:Date.now()-25*86400000,text:"绑定接口使用标准载具字段。"};
  await new ControllerArchive(p.assistant.path).put("messages","archived",[older,{...older,id:"other-chat",chatId:"private-other"}]);
  const calls:string[]=[];
  w.memory.call=async(_path,tool)=>{calls.push(tool);return tool==="wiki_search"?{items:[{path:"binding"}]}:{content:"字段名为 carrierType。"};};
  let verified=0;
  host.control=async(_a,json)=>{
    const input=JSON.parse(json);
    const rows=input.memoryEvidence??[];
    if(!input.retrieval?.responses.length)return {...empty(),contextRequests:[{kind:"search",scope:"messages",query:"绑定接口"}]};
    assert.deepEqual(input.history.map((m:Message)=>m.id),[older.id]);
    if(!rows.length)return {...empty(),contextRequests:[{kind:"memory",service:"wiki",tool:"wiki_search",arguments:{query:"绑定接口"}}]};
    if(rows.length===1)return {...empty(),contextRequests:[{kind:"memory",service:"wiki",tool:"wiki_read",arguments:{path:rows[0].result.items[0].path}}]};
    return {...empty(),replyReview:[{messageIds:[entry.id],text:"上次约定使用标准载具字段，字段名是 carrierType。",reason:"前次约定与接口文档一致",confidence:.96,
      claims:[{text:"前次约定",sourceIds:[older.id]},{text:"字段名",sourceIds:[rows[1].id]}]}]};
  };
  host.verifyReply=async(_a,json)=>{
    const input=JSON.parse(json);assert.ok(input.context.some((m:Message)=>m.id===older.id));
    assert.equal(input.memoryEvidence[1].result.content,"字段名为 carrierType。");verified++;return supportedReply();
  };
  await w.controller.unanswered.run();
  assert.deepEqual(calls,["wiki_search","wiki_read"]);assert.equal(verified,1);assert.equal(w.progress.draftReplies,1);
  assert.ok(!w.s.messages.some(m=>m.id===older.id));assert.equal(w.s.replies[0]!.state,"draft");
});

for(const failure of ["cross-chat","provider","oversize","search-only","mixed-action"] as const)
test(`recommendation evidence requests reject invalid sources: ${failure}`,async t=>{
  const {w,host,p}=await fixture(t);const m=reviewMessage("bounded-read");w.s.messages.push(m);let reads=0,verifications=0;
  w.memory.call=async()=>{reads++;if(failure==="provider")throw Error("private provider diagnostic");return {text:failure==="oversize"?"x".repeat(97000):"目录命中"};};
  host.control=async(_a,json)=>{
    const input=JSON.parse(json),attempt=input.retrieval.responses.find((r:any)=>r.request.kind==="memory");
    if(failure==="cross-chat")return {...empty(),contextRequests:[{kind:"search",scope:"messages",chatId:"other",query:"接口"}]};
    if(!attempt)return {...empty(),...(failure==="mixed-action"?{items:[draft(m)]}:{}),
      contextRequests:[{kind:"memory",service:"wiki",tool:"wiki_search",arguments:{query:"接口"}}]};
    const id=input.memoryEvidence[0]?.id??"memory:unread";
    if(failure!=="search-only"){
      assert.equal(attempt.count,0);assert.match(attempt.issue,/知识库|预算/);assert.doesNotMatch(json,/private provider diagnostic/);
    }
    const result=reviewResult(input);result.replyReview![0]!.claims![0]!.sourceIds=[id];return result;
  };
  host.verifyReply=async()=>{verifications++;return supportedReply();};
  await w.controller.unanswered.run();assert.equal(verifications,0);assert.deepEqual(w.s.replies,[]);
  assert.equal(reads,failure==="cross-chat" || failure==="mixed-action"?0:1);
  assert.equal(p.controller!.replyReview!.checked[m.id]?.outcome,"failed");
});

test("a recommendation expires at the weekly boundary and when supporting context is edited",async t=>{
  const {w,host}=await fixture(t);
  const context={...reviewMessage("support"),seq:1},m={...reviewMessage("expires"),seq:2};
  w.s.messages.push(context,m);host.control=async(_a,json)=>reviewResult(JSON.parse(json));host.verifyReply=async()=>supportedReply();
  await w.controller.unanswered.run();
  const {pendingReplies}=await import("../src/reply-feedback.js");assert.equal(pendingReplies(w.s).length,1);
  context.text="已更正的证据";assert.equal(pendingReplies(w.s).length,0);
  await w.controller.unanswered.run();assert.equal(pendingReplies(w.s).length,1);
  m.time=Date.now()-7*86400000-1;assert.equal(pendingReplies(w.s).length,0);
  const r=w.s.replies[0]!;
  await assert.rejects(w.sendMessage("owner","group","expired-bound-reply",{text:r.text,reply:{id:r.id,text:r.text}}));
});

test("latest recommendation discards a late response when a newer topic arrives during evidence verification",async t=>{
  const {w,host}=await fixture(t);const m=reviewMessage("verification-race");w.s.messages.push(m);
  host.control=async(_a,json)=>reviewResult(JSON.parse(json));
  let checked=false;
  host.verifyReply=async()=>{
    if(!checked){checked=true;w.s.messages.push({...reviewMessage("replacement-topic",1000),seq:2});}
    return supportedReply();
  };
  await w.controller.unanswered.run();assert.equal(w.s.replies.length,0);
});

for(const mode of ["review-score","autonomy-off"] as const)test(`latest recommendation stays manual with ${mode}`,async t=>{
  const {w,host,p}=await fixture(t);w.s.messages.push(reviewMessage(mode));
  if(mode==="autonomy-off")p.controller!.autoProgress="off";
  host.control=async(_a,json)=>reviewResult(JSON.parse(json),1);
  host.verifyReply=async()=>({...supportedReply(),confidence:mode==="review-score"?.95:1});
  await w.controller.unanswered.run();assert.equal(w.s.replies.length,1);assert.ok(w.s.replies[0]!.unanswered);
});

for(const configured of [undefined,1,2,3,10])test(`recommendation concurrency ${configured ?? 'default'} bounds real model requests and reports live progress`,async t=>{
  const {w,host,p}=await fixture(t);p.controller!.replyConcurrency=configured;
  const limit = configured === undefined ? 1 : Math.min(configured,2);
  const total=Math.max(5,limit);
  for(let i=0;i<total;i++){
    w.s.chats.push({...w.s.chats[0]!,id:"concurrent-"+i,kind:"direct"});
    w.s.messages.push({...reviewMessage("concurrent-source-"+i),chatId:"concurrent-"+i});
  }
  const release=deferred(),entered=deferred();let active=0,peak=0,calls=0;
  host.control=async(_a,json)=>{
    const input=JSON.parse(json);active++;calls++;peak=Math.max(peak,active);
    if(active===limit)entered.resolve();await release.promise;active--;
    return reviewResult(input);
  };
  host.verifyReply=async()=>supportedReply();
  const work=w.controller.unanswered.run();await entered.promise;
  const status=w.controller.unanswered.activity;
  assert.equal(status.limit,limit);assert.equal(status.running.length,limit);assert.equal(status.waiting,total-limit);
  assert.ok(status.running.every(r=>r.stage==="构建回复" && r.chatName && r.text));
  assert.equal(new Set(status.running.map(r=>r.messageId)).size,limit);
  release.resolve();await work;
  assert.equal(peak,limit);assert.equal(calls,total);assert.equal(w.s.replies.length,total);
  assert.equal(w.controller.unanswered.activity.running.length,0);assert.equal(w.controller.unanswered.activity.waiting,0);
});

test("reply configuration validates concurrency and waits for current recommendations to finish",async t=>{
  const {w,host,p}=await fixture(t);w.s.messages.push(reviewMessage("configuration-in-flight"));
  const entered=deferred(),release=deferred();host.verifyReply=async()=>supportedReply();
  host.control=async(_a,json)=>{entered.resolve();await release.promise;return reviewResult(JSON.parse(json));};
  const work=w.controller.unanswered.run();await entered.promise;
  await w.controller.configure({...config,replyConcurrency:2});
  assert.equal(p.controller!.pendingConfiguration?.replyConcurrency,2);
  assert.equal(p.controller!.replyConcurrency,1);
  release.resolve();await work;
  // A controller task applies the saved configuration before its model turn.
  host.control=async()=>empty();await w.controller.run("检查配置");
  assert.equal(p.controller!.replyConcurrency,2);assert.equal(p.controller!.pendingConfiguration,undefined);
  for(const replyConcurrency of [0,3,11,1.5])await assert.rejects(projectRoute(w,"controller/configure",false,{...config,replyConcurrency}));
});


test("new execution evidence invalidates and regenerates the latest recommendation",async t=>{
  const {w,host,p}=await fixture(t);const m=reviewMessage("work-evidence-refresh");w.s.messages.push(m);
  const todo={...draft(m),id:"work-evidence",target:p.target,chatId:m.chatId,senderId:m.senderId,senderName:m.senderName,state:"pending" as const,createdAt:Date.now()};
  w.s.todos.push(todo);host.control=async(_a,json)=>reviewResult(JSON.parse(json));host.verifyReply=async()=>supportedReply();
  await w.controller.unanswered.run();const {pendingReplies}=await import("../src/reply-feedback.js");assert.equal(pendingReplies(w.s).length,1);
  todo.detail="执行结果已更新，需重新核对";assert.equal(pendingReplies(w.s).length,0);
  await w.controller.unanswered.run();assert.equal(pendingReplies(w.s).length,1);
});


test("reply recommendations load the current report without filling the budget with old reports",async t=>{
  const {w,host,p,local}=await fixture(t);const m=reviewMessage("focused-reply");w.s.messages.push(m);
  const todo=addLifecycleTodo(w,p,"focused-reply-todo");todo.messageIds=[m.id];todo.projectId=local.id;todo.runId="current-reply-run";
  w.s.messages=w.s.messages.filter(row=>row.id!=="source-"+todo.id);
  w.s.runs.push({id:"old-reply-run",requestId:"old",todoIds:[todo.id],projectId:local.id,target:local.target,state:"done",createdAt:1,result:"UNRELATED_OLD_REPORT ".repeat(20000)},
    {id:"current-reply-run",requestId:"current",todoIds:[todo.id],projectId:local.id,target:local.target,state:"done",createdAt:2,result:"CURRENT_REPLY_REPORT"});
  let calls=0;host.control=async(_a,json)=>{calls++;const input=JSON.parse(json);
    assert.deepEqual(input.workHistory.map((r:any)=>r.id),["current-reply-run"]);assert.doesNotMatch(json,/UNRELATED_OLD_REPORT/);
    return {...empty(),replyReview:[{messageIds:[m.id],reason:"合成回归不发信",confidence:0}]};
  };
  await w.controller.unanswered.run();assert.equal(calls,2);assert.equal(w.s.replies.length,0);
});


test("both reply passes see all 41 short weekly messages and only actual delivery text",async t=>{
  const {w,host}=await fixture(t);
  const rows=Array.from({length:41},(_,i)=>({...reviewMessage("week-"+i,60000+(41-i)*1000),seq:i+1}));
  w.s.messages.push(...rows);
  w.s.replies.push({id:"old-receipt",runId:"old",chatId:rows[0]!.chatId,at:["alice"],text:"实际投递正文",state:"sent",
    generatedText:"DO_NOT_REINJECT_THE_ORIGINAL_DRAFT",sentAt:rows[0]!.time-10000});
  let built=0,verified=0;
  host.control=async(_a,json)=>{
    const input=JSON.parse(json);built++;assert.deepEqual(input.conversation.map((m:Message)=>m.id),rows.map(m=>m.id));
    return reviewResult(input);
  };
  host.verifyReply=async(_a,json)=>{
    const input=JSON.parse(json);verified++;assert.deepEqual(input.context.map((m:Message)=>m.id),rows.map(m=>m.id));
    assert.equal(input.previousReplies[0].text,"实际投递正文");assert.doesNotMatch(json,/DO_NOT_REINJECT/);return supportedReply();
  };
  await w.controller.unanswered.run();assert.equal(built,1);assert.equal(verified,1);assert.equal(w.progress.draftReplies,1);
});

test("weekly history that exceeds the real token budget cannot yield a partial recommendation",async t=>{
  const {w,root,p}=await fixture(t);const latest={...reviewMessage("latest-over-budget"),seq:2};
  w.s.messages.push({...latest,id:"essential-old-instruction",seq:1,text:"请等我确认。".repeat(20000)},latest);
  let calls=0;
  w.host=new DshHost({on(){},tokenMeter,llm:{
    resolveModelInfo:async()=>({context:{contextWindow:32768},defaultMaxTokens:8192}),
    stream:async function*(){calls++;yield {type:'text-delta',text:JSON.stringify(empty())};yield {type:'finish',reason:{kind:'stop'}};},
  }},root,resolve('.'));
  await w.controller.unanswered.run();
  assert.equal(calls,0);assert.equal(w.s.replies.length,0);const outcome=p.controller!.replyReview!.checked[latest.id]!;
  assert.match(outcome.reason!,/预算/);assert.equal(outcome.retryAt!-outcome.checkedAt!,30*60000);
});

test("reply recommendations above 16000 tokens use the DSH input budget in both passes",async t=>{
  const {w,host,p}=await fixture(t),latest={...reviewMessage('native-reply-budget'),seq:2};
  const history={...latest,id:'complete-week-evidence',seq:1,text:'完整对话证据'.repeat(20000)};
  w.s.messages.push(history,latest);
  host.controllerBudget=async()=>200000;
  let built=0,verified=0;
  host.control=async(_a,json)=>{
    const input=JSON.parse(json);built++;assert.ok(countTokens(input)>16000);
    assert.equal(input.conversation[0].text,history.text);return reviewResult(input);
  };
  host.verifyReply=async(_a,json)=>{verified++;assert.equal(JSON.parse(json).context[0].text,history.text);return supportedReply();};
  await w.controller.unanswered.run();
  assert.equal(built,1);assert.equal(verified,1);assert.equal(w.progress.draftReplies,1);
  assert.equal(p.controller!.replyReview!.checked[latest.id]!.outcome,'prepared');
});

test("a failed current run supersedes an older success in both reply passes",async t=>{
  const {w,host,p,local}=await fixture(t);
  const todo=addLifecycleTodo(w,p,"current-failed");todo.projectId=local.id;
  const source=w.s.messages[0]!;source.time=Date.now()-60000;
  todo.runId="failed-current";
  w.s.runs.push({id:"older-success",requestId:"old",projectId:local.id,todoIds:[todo.id],target:local.target,state:"done",createdAt:1,result:"OLD_SUCCESS"},
    {id:todo.runId,requestId:"current",projectId:local.id,todoIds:[todo.id],target:local.target,state:"failed",createdAt:2,error:"CURRENT_FAILURE"});
  const check=(json:string)=>{const evidence=JSON.parse(json);assert.deepEqual(evidence.workHistory.map((r:any)=>[r.id,r.state]),[[todo.runId,"failed"]]);assert.doesNotMatch(json,/OLD_SUCCESS/);};
  host.control=async(_a,json)=>{check(json);return reviewResult(JSON.parse(json));};
  host.verifyReply=async(_a,json)=>{check(json);return supportedReply();};
  await w.controller.unanswered.run();assert.equal(w.progress.draftReplies,1);
});

test("a withdrawn project receipt removes a recommendation from Work and both human send paths",async t=>{
  const {w,host,local,cli}=await fixture(t);const m=reviewMessage("withdrawn-receipt");w.s.messages.push(m);
  local.profile={...local.profile!,available:true};
  const row={id:"confirmed",summary:"操作日志已归档"};
  local.activity={checkedAt:1,version:"v1",sources:{records:[row]},unavailable:[]};
  host.verifyReply=async()=>supportedReply();
  const {prepareAutomaticReply,recordPreparedReply}=await import("../src/automatic-reply.js");
  const prepared=await prepareAutomaticReply(w,{delivery:"draft",text:"操作日志已归档",messageIds:[m.id],confidence:1,
    claims:[{text:row.summary,sourceIds:[row.id]}]},[m],[m],w.controllerSignal,{existingTodos:[],workHistory:[],projectActivities:{[local.id]:local.activity}});
  const reply=prepared.reply!;recordPreparedReply(w,reply);
  assert.deepEqual(w.progress.pendingReplyIds,[reply.id]);
  local.activity.sources.records=[];assert.deepEqual(w.progress.pendingReplyIds,[]);
  let sends=0;cli.call=async()=>{sends++;return {errcode:0};};
  await assert.rejects(w.sendMessage("owner",m.chatId,"revoked-evidence",{text:reply.text,reply:{id:reply.id,text:reply.text}}),/草稿/);
  await assert.rejects(w.send(reply.id,reply.text),/变化/);
  assert.equal(sends,0);assert.equal(reply.state,"draft");
});

test("background re-verification preserves manual delivery after a higher score",async t=>{
  const {w,host,cli}=await fixture(t);const m=reviewMessage("manual-refresh");w.s.messages.push(m);
  let score=.95,sends=0;cli.call=async()=>{sends++;return {errcode:0};};
  host.control=async(_a,json)=>reviewResult(JSON.parse(json),score);host.verifyReply=async()=>supportedReply();
  await w.controller.unanswered.run();assert.equal(w.progress.draftReplies,1);
  m.text="更正为3.4版本？";score=1;
  await w.controller.unanswered.run();assert.equal(w.progress.draftReplies,1);assert.equal(sends,0);
});

for(const kind of ["direct","group"] as const)
test(`legacy ${kind} recommendation migration preserves evidence and group context requires a fresh review`,async t=>{
  const {w,host,root}=await fixture(t);const m=reviewMessage("legacy-verified");w.s.messages.push(m);
  w.s.chats[0]!.kind=kind;
  host.control=async(_a,json)=>reviewResult(JSON.parse(json));host.verifyReply=async()=>supportedReply();
  await w.controller.unanswered.run();const binding=w.s.replies[0]!.unanswered!;
  assert.match(binding.contextVersion!,/^[a-f0-9]{64}$/);
  const legacy=JSON.stringify([[m],[],[]]);binding.contextVersion=legacy;binding.sourceVersion=JSON.stringify([m]);await w.store.save();
  const disk=new Store(root);await disk.load();
  const {pendingReplies}=await import("../src/reply-feedback.js");
  assert.deepEqual(pendingReplies(disk.state).map(r=>r.id),kind==="direct"?[w.s.replies[0]!.id]:[]);
  const migrated=disk.state.replies[0]!.unanswered!;
  assert.match(migrated.contextVersion!,/^[a-f0-9]{64}$/);
  m.text="同步到的新内容";await w.store.save();await disk.load();
  assert.equal(pendingReplies(disk.state).length,0);
});


test("closure reads the entire conversation even when an unrelated project document exceeds the budget",async t=>{
  const {w,host,local,todo,review,resolution}=await closureFixture(t);
  todo.projectId=local.id;
  const longDocument="UNRELATED_DEPLOYMENT_POLICY ".repeat(10000);
  local.activity={checkedAt:1,unavailable:[],sources:{records:[{id:"policy",summary:longDocument,document:{path:"deployment.md",commit:"a".repeat(40),excerpt:true}}]}};
  for(let i=0;i<6;i++)w.s.runs.push({id:"run-"+i,todoIds:[todo.id],target:local.target,state:"done",createdAt:i,requestId:"run-"+i});
  let calls=0;host.reviewClosure=async(_a,json)=>{
    calls++;const input=JSON.parse(json);
    assert.equal(input.projectEvidenceCandidates.items[0].id,"policy");assert.doesNotMatch(json,/UNRELATED_DEPLOYMENT_POLICY/);
    assert.deepEqual(input.workHistory.map((r:any)=>r.createdAt),[5,4,3,2,1]);
    assert.ok(input.messages.some((row:any[])=>row[0]===resolution.seq));
    return {decision:"close",reason:"核对原始解决回复及全部后文",resolutionSeq:resolution.seq};
  };
  await review();assert.equal(calls,1);assert.equal(todo.state,"closed");
});

test("an immediate manual candidate below the shared recommendation threshold stays out of Work",async t=>{
  const {w,host}=await fixture(t);const m=reviewMessage("low-immediate");w.s.messages.push(m);
  host.control=async()=>({...empty(),automaticReply:{delivery:"draft",messageIds:[m.id],text:"版本已确认",confidence:.62,claims:[{text:"版本",sourceIds:[m.id]}]}});
  host.verifyReply=async()=>supportedReply();
  await w.controller.run();assert.equal(w.s.replies.length,0);assert.equal(w.progress.draftReplies,0);
});


test("editing or replacing a read message invalidates the pending history decision",async t=>{
  for (const replace of [false,true]) {
    const {w,host}=await fixture(t);const m=message("history-edited");w.s.messages.push(m);
    host.control=async()=>{
      if(replace) w.s.messages=[{...m,text:"更正事项范围"}];else m.text="更正事项范围";
      return {...empty(),items:[draft(m)]};
    };
    await assert.rejects(w.controller.run(),/已读取的消息已变化/);
    assert.equal(w.s.todos.length,0);assert.ok(!w.s.triaged.includes(m.id));
  }
});


test("failed history archiving leaves a new todo and its source uncommitted across restart",async t=>{
  const {w,p,host,root}=await fixture(t);
  const source=message("archive-retry");w.s.messages.push(source);
  host.control=async()=>({...empty(),items:[draft(source)]});
  const dir=join(p.assistant.path,"context");await mkdir(dir,{recursive:true});
  const rounds=join(dir,"rounds");await writeFile(rounds,"force failure");
  await assert.rejects(w.controller.run(),/EEXIST|ENOTDIR/);
  const disk=new Store(root);await disk.load();
  assert.equal(disk.state.todos.length,0);assert.ok(!disk.state.triaged.includes(source.id));
  await rm(rounds);contextState(p).messageRetries![source.id]!.nextAttemptAt=0;
  await w.controller.run();assert.equal(w.s.todos.length,1);assert.ok(w.s.triaged.includes(source.id));
});

test('a new group request keeps its own identity with other participants as context', async t => {
  const {w,host,p}=await fixture(t);
  const original={...message('old-rule'),text:'CLAUDE.md 禁止项怎么写',time:Date.now()-10000};
  w.s.messages.push(original);host.control=async()=>({...empty(),items:[{...draft(original,'rules'),title:'核对 CLAUDE.md 禁止项'}]});
  await w.controller.run();const old=structuredClone(w.s.todos[0]!);
  const anchor={...message('new-skill'),seq:20,senderId:'bob',senderName:'Bob',text:'@owner 技能怎么自动触发'};
  const context={...message('skill-context'),seq:21,mentions:[],text:'建议升级事件触发，周巡检兜底'};
  w.s.messages.push(anchor,context);p.controller!.lastFinishedAt=0;
  host.control=async()=>({...empty(),items:[{...draft(anchor,'skill-trigger'),title:'接入技能自动触发',messageIds:[context.id,anchor.id]}]});
  askFor(host,around);await w.controller.run();
  assert.equal(w.s.todos.length,2);assert.deepEqual(JSON.parse(JSON.stringify(w.s.todos.find(t=>t.id===old.id))),old);
  const created=w.s.todos.find(t=>t.id!==old.id)!;assert.equal(created.senderId,anchor.senderId);assert.equal(created.messageIds.length,2);
});

test('independent identity review preserves an unrelated group todo and requests a separate item', async t => {
  const {w,host,p}=await fixture(t);const original={...message('old-identity'),text:'CLAUDE.md 禁止项怎么写',time:Date.now()-10000};
  w.s.messages.push(original);host.control=async()=>({...empty(),items:[{...draft(original,'rules'),title:'核对 CLAUDE.md 禁止项'}]});
  await w.controller.run();const old=structuredClone(w.s.todos[0]!);
  const anchor={...message('different-request'),seq:20,senderId:'bob',senderName:'Bob',text:'@owner 技能怎么自动触发'};
  w.s.messages.push(anchor);p.controller!.lastFinishedAt=0;let reviews=0;
  (host as any).reviewTodoIdentity=async(_a:any,prompt:string)=>{reviews++;const input=JSON.parse(prompt);assert.equal(input.currentTodo.id,old.id);return {sameTodo:false,reason:'原问题是规则文本，新请求是技能自动触发，目标与验收不同'};};
  host.control=async(_a,prompt)=>{const input=JSON.parse(prompt);return {...empty(),items:[{...draft(anchor,input.validationFeedback.some((x:string)=>x.includes('独立事项'))?'skill-trigger':old.topic),title:'接入技能自动触发',...(input.validationFeedback.some((x:string)=>x.includes('独立事项'))?{}:{todoId:old.id})}]};};
  askFor(host,()=>[{kind:'todo',id:old.id}]);await w.controller.run();
  assert.equal(reviews,1);assert.deepEqual(JSON.parse(JSON.stringify(w.s.todos.find(t=>t.id===old.id))),old);assert.equal(w.s.todos.length,2);
});

test('repeated unrelated identity updates fail without changing the original or consuming the request', async t => {
  const {w,host,p}=await fixture(t);const original={...message('keep-old'),time:Date.now()-10000};
  w.s.messages.push(original);host.control=async()=>({...empty(),items:[draft(original,'old')]});await w.controller.run();const old=structuredClone(w.s.todos[0]!);
  const anchor={...message('reject-new'),seq:20};w.s.messages.push(anchor);p.controller!.lastFinishedAt=0;
  host.reviewTodoIdentity=async()=>({sameTodo:false,reason:'独立的新工作'});
  host.control=async()=>({...empty(),items:[{...draft(anchor,'old'),todoId:old.id,title:'另一工作'}]});askFor(host,()=>[{kind:'todo',id:old.id}]);
  await assert.rejects(w.controller.run(),/独立事项关联复核拒绝/);
  assert.deepEqual(JSON.parse(JSON.stringify(w.s.todos[0])),old);assert.ok(!w.s.triaged.includes(anchor.id));
});

test('identity review is required for a new group mention replacing existing work', async t => {
  const {w,host,p}=await fixture(t);const original={...message('missing-review-old'),time:Date.now()-10000};
  w.s.messages.push(original);host.control=async()=>({...empty(),items:[draft(original,'old')]});await w.controller.run();const old=structuredClone(w.s.todos[0]!);
  const anchor={...message('missing-review-new'),seq:20};w.s.messages.push(anchor);p.controller!.lastFinishedAt=0;delete host.reviewTodoIdentity;
  host.control=async()=>({...empty(),items:[{...draft(anchor,'old'),todoId:old.id}]});askFor(host,()=>[{kind:'todo',id:old.id}]);
  await assert.rejects(w.controller.run(),/缺少独立事项关联复核/);assert.deepEqual(JSON.parse(JSON.stringify(w.s.todos[0])),old);assert.ok(!w.s.triaged.includes(anchor.id));
});

test('implicit same-topic matches also require identity review for a fresh group request', async t => {
  const {w,host,p}=await fixture(t);const original={...message('implicit-old'),time:Date.now()-10000};
  w.s.messages.push(original);host.control=async()=>({...empty(),items:[draft(original,'old')]});await w.controller.run();const old=structuredClone(w.s.todos[0]!);
  const anchor={...message('implicit-new'),seq:20};w.s.messages.push(anchor);p.controller!.lastFinishedAt=0;let reviews=0;
  host.reviewTodoIdentity=async()=>{reviews++;return {sameTodo:false,reason:'同发起人同 topic 不能证明新目标与旧请求相同'};};
  host.control=async()=>({...empty(),items:[{...draft(anchor,'old'),title:'新独立目标'}]});askFor(host,()=>[{kind:'todo',id:old.id}]);
  await assert.rejects(w.controller.run(),/独立事项关联复核拒绝/);assert.equal(reviews,1);assert.deepEqual(JSON.parse(JSON.stringify(w.s.todos[0])),old);assert.ok(!w.s.triaged.includes(anchor.id));
});

for(const change of ['unrelated-memory','unrelated-todo','routing-metadata','review-clock'] as const)test(`weekly recommendation remains valid after ${change}`,async t=>{
  const {w,host,p}=await fixture(t);const m={...reviewMessage('stable-'+change),seq:20};w.s.messages.push(m);
  const linked=addLifecycleTodo(w,p,'linked-'+change);linked.messageIds=[m.id];
  if(change==='review-clock')linked.review={checkedAt:1,nextCheckAt:2,eventId:'before',summary:'等待现场记录',nextStep:'跟踪现场记录',needsAttention:false};
  const unrelated=addLifecycleTodo(w,p,'other-'+change);unrelated.messageIds=['another-request'];
  const entered=deferred(),release=deferred();host.verifyReply=async()=>supportedReply();
  host.control=async(_a,json)=>{const input=JSON.parse(json);entered.resolve();await release.promise;return reviewResult(input);};
  const work=w.controller.unanswered.run();await entered.promise;
  if(change==='unrelated-memory')p.controller!.memories.push({id:'other-memory',fact:'另一个项目的工作记录',messageIds:['other-source'],createdAt:Date.now()});
  if(change==='review-clock')Object.assign(linked.review!,{checkedAt:3,nextCheckAt:4,eventId:'after'});
  if(change==='unrelated-todo')unrelated.detail='另一个请求有新进展';
  if(change==='routing-metadata'){linked.routingCheckedAt=Date.now();linked.catalogReview={key:'refreshed-catalog',at:Date.now(),matches:[]};}
  release.resolve();await work;const {pendingReplies}=await import('../src/reply-feedback.js');
  assert.equal(pendingReplies(w.s).length,1);assert.equal(p.controller!.replyReview!.checked[m.id]!.outcome,'prepared');
});

for(const change of ['linked-todo','communication-style'] as const)test(`weekly recommendation still rejects changed evidence after ${change}`,async t=>{
  const {w,host,p}=await fixture(t);const m={...reviewMessage('changed-'+change),seq:20};w.s.messages.push(m);
  const linked=addLifecycleTodo(w,p,'linked-'+change);linked.messageIds=[m.id];
  const entered=deferred(),release=deferred();host.verifyReply=async()=>supportedReply();
  host.control=async(_a,json)=>{const input=JSON.parse(json);entered.resolve();await release.promise;return reviewResult(input);};
  const work=w.controller.unanswered.run();await entered.promise;
  if(change==='linked-todo')linked.detail='版本有实际变化，旧答复不能使用';
  else p.controller!.memories.push({id:'style-change',fact:'正式称呼并保持简洁',messageIds:['owner-style-source'],createdAt:Date.now(),style:{dimension:'tone',basis:'explicit'}});
  release.resolve();await work;const {pendingReplies}=await import('../src/reply-feedback.js');
  assert.equal(pendingReplies(w.s).length,0);const check=p.controller!.replyReview!.checked[m.id]!;
  assert.equal(check.outcome,'superseded');assert.equal(check.retryAt!-check.checkedAt!,3000);
  t.mock.method(Date,'now',()=>check.retryAt!+1);
  await w.controller.unanswered.run();assert.equal(pendingReplies(w.s).length,1);
});

test("startup focus and background drains share the configured review limit", {timeout:10000}, async t=>{
  const {w,host,p}=await fixture(t);
  p.controller!.reviewConcurrency=1;
  const todo=addLifecycleTodo(w,p,"startup-focus"), other=addLifecycleTodo(w,p,"background-review");
  other.chatId="other";
  w.s.chats.push({...w.s.chats[0]!,id:other.chatId});
  w.s.messages.find(m=>m.id===other.messageIds[0])!.chatId=other.chatId;
  contextState(p).todoPriority=[todo.id];
  const entered=deferred(), release=deferred();let active=0,peak=0;
  host.control=async(_a,json)=>{
    const input=JSON.parse(json);
    if(!input.event)return empty();
    active++;peak=Math.max(peak,active);
    try{
      if(input.event.todoId===todo.id){entered.resolve();await release.promise;}
      return lifecycleResult(input);
    }finally{active--;}
  };
  const startup=w.controller.initialize();
  await entered.promise;
  const background=w.controller.drain();
  await new Promise(resolve=>setTimeout(resolve,60));
  release.resolve();await Promise.all([startup,background]);
  assert.equal(peak,1);
  assert.ok(todo.review?.checkedAt);
});

for(const withItem of [true,false])test("reply verifier deadline retains independently sourced intake: "+withItem,async t=>{
  const {w,host}=await fixture(t),m=message("reply-deadline");
  w.s.messages.push(m);
  const timer=new AbortController();
  const realTimeout=AbortSignal.timeout;
  t.after(()=>{AbortSignal.timeout=realTimeout;});
  AbortSignal.timeout=ms=>ms===180000?timer.signal:realTimeout(ms);
  host.verifyReply=async()=>{timer.abort();throw Error("主控整理已取消");};
  host.control=async()=>({...empty(),answer:"群回复草稿已备好",handoff:"已保存待发送草稿",items:withItem?[draft(m)]:[],automaticReply:{messageIds:[m.id],text:"待核实",confidence:1,claims:[{text:"待核实",sourceIds:[m.id]}]}});
  if(withItem) {
    const answer=await w.controller.run();
    const archive=await w.controller.sessions.archive.get<any>("rounds",m.id);
    for(const text of [answer,archive.summary,archive.result.answer,archive.result.handoff]){
      assert.match(text,/未生成或发送/);
      assert.doesNotMatch(text,/草稿已备好|已保存待发送草稿/);
    }
  } else await assert.rejects(w.controller.run());
  assert.equal(w.s.triaged.includes(m.id),withItem);
  assert.equal(w.s.todos.length,Number(withItem));
  assert.equal(w.s.replies.length,0);
});

for(const loaded of [true,false])test("qualified preference cites only a style actually read after format correction: "+loaded,async t=>{
  const {w,host,p}=await fixture(t);const source=message("qualified-style-source");w.s.messages.push(source);
  if(loaded)p.controller!.memories.push({id:"style-id",fact:"直接",messageIds:[],status:"active",style:{dimension:"tone",basis:"explicit"}});
  let calls=0;
  host.control=async()=>{
    if(++calls===1)throw new SyntaxError("incomplete JSON");
    return {...empty(),coverage:{...empty().coverage!,preferences:{status:"checked",reason:"依照已读习惯",sourceIds:["communicationStyle:style-id"]}},items:[draft(source)]};
  };
  if(loaded)await w.controller.run();else await assert.rejects(w.controller.run(),/未读取的来源/);
  assert.equal(calls,loaded?2:3);
  assert.equal(w.s.triaged.includes(source.id),loaded);
});

for (const succeeds of [true,false]) test("an incomplete implementation reuses its delivery in one new project conversation: "+succeeds, async t => {
  const {w,host,local,starts}=await fixture(t);
  const m=message("recover-implementation"); w.s.messages.push(m);
  host.control=async()=>({...empty(),items:[{...draft(m),action:"change",acceptance:["逐成员复制"],projectMatches:[{projectId:local.id,score:1,reason:"职责",messageIds:[m.id]}]}]});
  askFor(host,()=>[{kind:"project",id:local.id}]);
  await w.controller.run();
  const todo=w.s.todos[0]!;
  const report=(status:string,checks:unknown[]=[])=>"AMR_RESULT\n"+JSON.stringify({status,summary:"核对完成",questions:[],nextStep:"验证",evidence:["test output"],checks});
  host.observe=async()=>({state:"done",result:report("ready")});
  await w.observeRuns(); await w.controller.advance();
  const old=w.s.runs[0]!;
  assert.ok(old.delivery);
  host.observe=async()=>({state:"done",result:"Read rest."});
  await w.observeRuns();
  old.reportRepair={state:"failed",error:"修复无法证明保留原报告结论"};
  await w.controller.advance();
  assert.equal(todo.runId,old.id,"wait until the hosting service has checked this item");
  local.activity={checkedAt:Date.now(),sources:{},unavailable:[],requests:{},checkedRequestIds:[todo.id],absentRequestIds:[todo.id]};
  local.activity.unavailable=["pullRequests"];
  await w.controller.advance();
  assert.equal(todo.runId,old.id);
  local.activity.unavailable=[];
  local.activity.requests={[todo.id]:{state:"open",url:"https://example.test/team/repo/-/merge_requests/1",
    branch:old.delivery.branch,targetBranch:"develop",commit:"a".repeat(40),deployments:[]}};
  await w.controller.advance();
  assert.equal(todo.runId,old.id,"remote MR already exists");
  local.activity.requests={};
  old.state="unknown";
  await w.controller.advance();
  assert.equal(todo.runId,old.id,"unknown executions must never be restarted");
  old.state="done";
  const previousDetail=todo.detail;
  todo.detail+="范围已变化";
  await w.controller.advance();
  assert.equal(todo.runId,old.id);
  todo.detail=previousDetail;
  w.s.paused=true;
  await w.controller.advance();
  assert.equal(todo.runId,old.id);
  w.s.paused=false;
  const count=starts.length;
  await Promise.all([w.controller.advance(),w.controller.advance()]);
  const next=w.s.runs[0]!;
  assert.notEqual(next.id,old.id);
  assert.equal(next.target.kind==="local" && next.target.workspaceId,"local");
  assert.equal(next.delivery?.path,old.delivery.path);
  assert.equal(next.delivery?.branch,old.delivery.branch);
  assert.equal(starts.length,count+1);
  assert.match(starts.at(-1)!.prompt,/接续/);
  assert.equal(todo.pullRequest,undefined);
  if (!succeeds) {
    await w.observeRuns(); await w.controller.advance();
    assert.equal(todo.state,"failed");
    assert.equal(todo.runId,next.id,"a second incomplete report cannot loop");
    assert.match(todo.progression!.nextStep!,/接续对话仍缺验收结果/);
    return;
  }
  host.observe=async()=>({state:"done",result:report("completed",[{criterion:"逐成员复制",passed:true,evidence:"test passed"}])});
  await w.observeRuns(); await w.completeDeliveries();
  assert.equal(todo.state,"tracking");
  assert.equal(todo.pullRequest!.branch,old.delivery.branch);
});

async function hikbotMergeFixture(t: any) {
  const { w, p, local, host } = await fixture(t);
  const now = Date.now();
  p.bot = { channelId: "channel", appId: "bot", mode: "local", state: "online", generation: "generation" };
  p.chatSessionId = "native";
  host.controllerChat = async () => { throw Error("ordinary chat has no visible answer"); };
  host.controllerRecords = async () => ({ afterSeq: 0, records: [] });
  t.mock.method(w.merges, "tick", async () => {});
  const sent: string[] = [];
  const gateway = { stop() {}, async send(text: string) { sent.push(text); } };
  (w as any).gateways.set(p.id, gateway);
  function review(id: string) {
    const todo = addLifecycleTodo(w, p, "todo-" + id);
    const target = { todoId: todo.id, projectId: local.id, branch: "work-" + id, targetBranch: "develop",
      url: "https://git.test/repo/-/merge_requests/" + id, commit: "a".repeat(40) };
    Object.assign(todo, { projectId: local.id, state: "tracking", pullRequest: target,
      requestTracking: { ...target, state: "open", deployments: [] } });
    const notice = { id: "notice-" + id, projectId: p.id, appId: "bot", generation: "generation",
      state: "queued" as const, text: "请确认合入", mergeReview: target, createdAt: now - 2000, queuedAt: now - 1000 };
    (w.s.channelNotices ??= []).push(notice);
    return { todo, notice };
  }
  const msg = { id: "incoming", sender: "owner", session: "owner", text: "确认合入", unsupported: false };
  return { w, p, now, review, msg, sent, gateway };
}

test("quoted merge confirmation selects only the cited reminder", async t => {
  const {w,p,now,review,msg,sent} = await hikbotMergeFixture(t);
  const a=review("1"), b=review("2");
  a.notice.text="项目 A 的审查提醒"; b.notice.text="项目 B 的审查提醒";
  await w.onBotMessage(p.id,{...msg,unsupported:true,quoteMessage:{msgType:"text",senderUid:"bot",content:{text:a.notice.text}}},now);
  assert.match(sent[0]!,/已确认合入/);
  assert.equal(a.todo.mergeApprovals?.length,1); assert.ok(!b.todo.mergeApprovals?.length);
});

test("HikBot owner confirmation records the exact merge and recovers its answer after transport failure", async t => {
  const { w, p, now, review, msg, sent, gateway } = await hikbotMergeFixture(t);
  const { todo, notice } = review("3");
  t.mock.method(gateway, "send", async () => { throw Error("relay unavailable"); }, { times: 1 });
  await assert.rejects(w.onBotMessage(p.id, msg, now), /relay unavailable/);
  assert.equal(todo.mergeApprovals?.length, 1);
  assert.equal(todo.mergeApprovals![0]!.commit, notice.mergeReview.commit);
  assert.equal(p.botMessages.at(-1)?.state, "processed");
  assert.equal(p.botMessages.at(-1)?.mergeTodoId, todo.id);
  review("4");
  await w.onBotMessage(p.id, msg, now + 1000);
  await w.onBotMessage(p.id, msg, now + 2000);
  assert.equal(sent.length, 1);
  assert.match(sent[0]!, /已确认合入/);
  assert.ok(sent[0]!.includes(notice.mergeReview.url));
  assert.equal(w.s.todos.flatMap(t => t.mergeApprovals ?? []).length, 1);
});

test("HikBot ambiguous confirmation requires a specific notified MR", async t => {
  const { w, p, now, review, msg, sent } = await hikbotMergeFixture(t);
  const first = review("1"), second = review("2");
  await w.onBotMessage(p.id, msg, now);
  assert.ok(sent[0]?.includes(first.notice.mergeReview.url) && sent[0]?.includes(second.notice.mergeReview.url));
  assert.equal(w.s.todos.flatMap(t => t.mergeApprovals ?? []).length, 0);
  await w.onBotMessage(p.id, { ...msg, id: "named", text: "同意合入 " + second.notice.mergeReview.url }, now);
  assert.equal(second.todo.mergeApprovals?.length, 1);
  assert.equal(first.todo.mergeApprovals, undefined);
});

for (const reason of ["sender", "session", "head", "pending", "expired", "future", "generation", "native", "paused", "wrong URL"] as const) {
  test("HikBot confirmation refuses " + reason, async t => {
    const { w, p, now, review, msg, sent } = await hikbotMergeFixture(t);
    const { todo, notice } = review("3");
    if (reason === "sender" || reason === "session") msg[reason] = "someone";
    if (reason === "head") todo.requestTracking!.commit = "b".repeat(40);
    if (reason === "pending") Object.assign(notice, { state: "pending" });
    if (reason === "expired") notice.queuedAt = now - 8 * 86400000;
    if (reason === "future") notice.queuedAt = now + 1;
    if (reason === "generation") notice.generation = "old";
    if (reason === "native") Object.assign(notice, { native: true });
    if (reason === "paused") w.s.paused = true;
    if (reason === "wrong URL") msg.text += " https://git.test/other/-/merge_requests/3";
    await w.onBotMessage(p.id, msg, now);
    assert.equal(todo.mergeApprovals, undefined);
    assert.equal(sent.length, 1);
    assert.doesNotMatch(sent[0]!, /已确认合入|上次处理已中断/);
  });
}

test("HikBot repeat after restart uses the saved approval and the original response", async t => {
  const { w, p, now, msg, review, gateway, sent } = await hikbotMergeFixture(t);
  const { todo } = review("3");
  t.mock.method(gateway, "send", async () => { throw Error("lost response"); }, { times: 1 });
  await assert.rejects(w.onBotMessage(p.id, msg, now), /lost response/);
  await w.store.load();
  const restored = w.s.projects.find(project => project.id === p.id)!;
  const saved = restored.botMessages.at(-1)!;
  assert.equal(saved.id, w.s.todos.find(t => t.id === todo.id)!.mergeApprovals![0]!.id);
  w.s.channelNotices = [];
  await w.onBotMessage(restored.id, msg, now + 1000);
  assert.deepEqual(sent, [saved.answer]);
  assert.equal(w.s.todos.flatMap(t => t.mergeApprovals ?? []).length, 1);
});

test("HikBot bare confirmation never redirects an obsolete latest notice to an older open MR", async t => {
  const { w, p, now, msg, review, sent } = await hikbotMergeFixture(t);
  const older = review("1"), latest = review("2");
  older.notice.queuedAt--;
  latest.todo.requestTracking!.state = "merged";
  await w.onBotMessage(p.id, msg, now);
  assert.equal(older.todo.mergeApprovals, undefined);
  assert.equal(latest.todo.mergeApprovals, undefined);
  assert.ok(sent[0]?.includes(older.notice.mergeReview.url));
  assert.ok(sent[0]?.includes(latest.notice.mergeReview.url));
});

test('owner controller close command closes the loaded original item immediately', async t => {
  const { w, p, host } = await fixture(t);
  const todo = addLifecycleTodo(w, p, 'owner-close-command');
  const source = { ...message('owner-command'), chatId: `bot:${p.id}`, senderId: 'owner', own: false, text: '劳林烽已经收到最新 CLI 包，关闭事项' };
  w.s.messages.push(source);
  host.control = async () => ({ ...empty(), todoTransitions: [{ todoId: todo.id, kind: 'close', reason: '本人确认交付并要求停止跟进', messageIds: [source.id], resolutionMessageId: source.id }] });
  await w.controller.run(source.text, undefined, source.id);
  assert.equal(todo.state, 'closed');
  assert.equal(todo.closure?.actor, 'user');
  assert.equal(todo.closure?.resolutionMessageId, source.id);
  assert.ok(w.s.triaged.includes(source.id));
});

test('historical intake reads the latest owner intervention before making a work decision', async t => {
  const { w, p, host } = await fixture(t);
  const old = { ...message('old-ip'), seq: 10, text: '这个网段 IP 貌似都被用了' };
  const latest = { ...old, id: 'owner-already-restarted', seq: 17, senderId: 'owner', own: true, text: '我手动配了 IP，重启了自动部署任务，待会再看看' };
  w.s.messages.push(old, latest);
  let sawLatest = false;
  host.control = async (_a, json) => {
    const input = JSON.parse(json);
    sawLatest ||= input.history.some((m: Message) => m.id === latest.id);
    return { ...empty(), handoff: '等待本人介入后的重跑结果' };
  };
  await w.controller.run();
  assert.equal(sawLatest, true);
});

test('unsupported reply document waits for changed evidence without a minute retry loop', async t => {
  const { w, p, host } = await fixture(t);
  const source = { ...message('pdf-reply'), time: Date.now() - 60000, attachment: { key: 'pdf', source: 'im' as const, kind: 'file' as const, name: '出行方案.pdf', size: 12869417, fileId: 'doc' } };
  w.s.messages.push(source);
  let calls = 0;
  host.control = async () => { calls++; return empty(); };
  await w.controller.unanswered.run();
  const checked = p.controller!.replyReview!.checked[source.id]!;
  assert.equal(checked.outcome, 'insufficient_evidence');
  assert.equal(checked.retryAt, undefined);
  assert.match(checked.reason!, /附件|文档/);
  await w.controller.unanswered.run();
  assert.equal(p.controller!.replyReview!.checked[source.id], checked);
  assert.equal(calls, 0);
});

test('an informational owner screenshot without work changes does not queue a decision notice', async t => {
  const { w, p, host } = await fixture(t);
  p.bot = { channelId: 'one', appId: 'bot', mode: 'local', state: 'offline', generation: 'g' };
  const source = { ...message('workbench-demo'), chatId: `bot:${p.id}`, senderId: 'owner', own: false, text: '我把工作台发你看看，这是待办页面' };
  w.s.messages.push(source);
  host.control = async () => ({ ...empty(), ownerAttention: { summary: '截图仅用于展示，无需动作', counterpart: 'owner', need: '确认是否需要处理截图', recommendation: ['等待指定任务'], action: '是演示还是要处理某条？', reason: '截图没有明确任务' } });
  await w.controller.run(source.text, undefined, source.id);
  assert.equal(w.s.channelNotices?.filter(n => !n.native).length ?? 0, 0);
});

test('same-version evidence failures stop scheduling and new business evidence resumes review', async t => {
  const { w, p, host } = await fixture(t);
  const todo = addLifecycleTodo(w, p, 'blocked-review');
  const event = reconcileLifecycle(w.s, p, () => false).pending[todo.id]!;
  host.control = async () => { throw new Error('推进引用了未读取的项目记录'); };
  for (let attempt = 0; attempt < 3; attempt++)
    await assert.rejects(w.controller.run(undefined, undefined, undefined, event), /未读取的项目记录/);
  assert.equal(event.blocked, true);
  assert.equal(nextLifecycleEvent(p, Date.now() + 86400000), undefined);
  assert.ok(w.s.events.some(e => e.title === '事项复核等待新证据'));
  todo.detail += ' 新增了可核对的事实';
  const replacement = reconcileLifecycle(w.s, p, () => false).pending[todo.id]!;
  assert.equal(replacement.blocked, undefined);
  assert.equal(nextLifecycleEvent(p), replacement);
});

test('legacy JSON suspension resumes automatically without new business evidence or manual priority', async t => {
  const { w, p } = await fixture(t);
  const todo = addLifecycleTodo(w, p, 'legacy-json-suspension');
  const event = reconcileLifecycle(w.s, p, () => false).pending[todo.id]!;
  const before = structuredClone(todo);
  Object.assign(event, { blocked: true, attempts: 4, sameVersionAttempts: 3,
    retryVersion: event.version, error: "Expected ',' or '}' after property value in JSON at position 4032 (line 1 column 4033)" });
  reconcileLifecycle(w.s, p, () => false);
  assert.equal(event.blocked, false);
  assert.equal(event.attempts, 4);
  assert.equal(nextLifecycleEvent(p), event);
  assert.deepEqual(todo, before);
  const resumedAt=event.nextAttemptAt;
  reconcileLifecycle(w.s,p,()=>false,resumedAt+5000);
  assert.equal(event.nextAttemptAt,resumedAt);
});

test('the new project reader resumes an old unread-record suspension once without resetting attempt history', async t => {
  const {w,p}=await fixture(t),todo=addLifecycleTodo(w,p,'legacy-record-reader');
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  Object.assign(event,{blocked:true,attempts:5,sameVersionAttempts:3,error:'推进引用了未读取的项目记录'});
  reconcileLifecycle(w.s,p,()=>false);
  assert.equal(event.blocked,false);assert.equal(event.attempts,5);assert.equal(event.sameVersionAttempts,0);
  Object.assign(event,{blocked:true,sameVersionAttempts:3});
  reconcileLifecycle(w.s,p,()=>false);
  assert.equal(event.blocked,true);
});

test('a reader upgrade preserves live cooldowns and only reopens the suspensions it can repair', async () => {
  const {resumeRecoverableRetry} = await import('../src/controller-retries.js');
  const old = {blocked:true,nextAttemptAt:200,recoveryVersion:'decision-evidence-v8',error:'推进引用了未读取的项目记录',sameVersionAttempts:3};
  assert.equal(resumeRecoverableRetry({...old,blocked:false}, 300), false);
  assert.equal(resumeRecoverableRetry({...old,error:'后续推进缺少原事项参与者证据'}, 300), false);
  assert.equal(resumeRecoverableRetry(old, 300), true);
  assert.equal(old.nextAttemptAt, 300);
  assert.equal(resumeRecoverableRetry({...old,blocked:true}, 400), false);
});

test('the upgraded evidence reader resumes an old unread-execution freeze only once',async t=>{
  const {w,p}=await fixture(t),todo=addLifecycleTodo(w,p,'legacy-execution-reader');
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  Object.assign(event,{blocked:true,attempts:7,sameVersionAttempts:3,recoveryVersion:'remote-commit-body-v1',
    error:'取证覆盖检查缺少本轮有效来源：coverage.execution 引用了未读取的来源：["previous-execution"]'});
  reconcileLifecycle(w.s,p,()=>false);
  assert.equal(event.blocked,false);assert.equal(event.attempts,7);assert.notEqual(event.recoveryVersion,'remote-commit-body-v1');
  Object.assign(event,{blocked:true,sameVersionAttempts:3});
  reconcileLifecycle(w.s,p,()=>false);assert.equal(event.blocked,true);
});

test('JSON failures use a bounded automatic cooldown instead of waiting for a user business answer', async t => {
  const { w, p, host } = await fixture(t);
  const todo = addLifecycleTodo(w, p, 'json-cooldown');
  const event = reconcileLifecycle(w.s, p, () => false).pending[todo.id]!;
  host.control = async () => { throw new SyntaxError('invalid JSON'); };
  const started = Date.now();
  for (let attempt = 0; attempt < 3; attempt++)
    await assert.rejects(w.controller.run(undefined, undefined, undefined, event), /invalid JSON/);
  assert.equal(event.blocked, false);
  assert.ok(event.nextAttemptAt >= started + 30 * 60000);
  const retryAt=event.nextAttemptAt;
  reconcileLifecycle(w.s,p,()=>false);
  assert.equal(event.nextAttemptAt,retryAt);
  assert.equal(nextLifecycleEvent(p), undefined);
  assert.equal(nextLifecycleEvent(p, event.nextAttemptAt), event);
  assert.ok(w.s.events.some(e => e.title === '事项复核等待自动恢复'));
});

for (const stop of ['paused','disabled','blocked-source'] as const) test(`automatic JSON recovery respects ${stop}`, async t => {
  const {w,p,host}=await fixture(t);
  const todo=addLifecycleTodo(w,p,'json-stop-'+stop);
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  Object.assign(event,{blocked:true,error:'Unexpected end of JSON input',attempts:3});
  let calls=0;host.control=async()=>{calls++;return empty();};
  if(stop==='paused')w.s.paused=true;
  if(stop==='disabled')p.controller!.enabled=false;
  if(stop==='blocked-source')w.s.blockedChatIds=[todo.chatId];
  await w.controller.drain();
  assert.equal(calls,0);assert.equal(todo.state,'pending');
});

test('legacy message JSON suspension also resumes without changing the source or creating a second input', async t => {
  const { w, p, host } = await fixture(t);
  const source = message('legacy-json-message'); w.s.messages.push(source);
  const { messageRetryVersion } = await import('../src/controller-retries.js');
  contextState(p).messageRetries = { [source.id]: { blocked: true, attempts: 3, sameVersionAttempts: 3,
    error: 'Unexpected end of JSON input', nextAttemptAt: Date.now() + 86400000, version: messageRetryVersion(w.s, source) } };
  host.control = async () => empty();
  await w.controller.run();
  assert.ok(w.s.triaged.includes(source.id));
  assert.equal(contextState(p).messageRetries?.[source.id], undefined);
  assert.equal(w.s.messages.filter(m => m.id === source.id).length, 1);
});

test('the controller reads the remote commit body through projectEvidence instead of asking the owner for a diff', async t => {
  const { w, p, host, local, root } = await fixture(t);
  const bin = join(root,'bin'); await mkdir(bin);
  const sha = 'c'.repeat(40), candidate = {id:'origin:'+sha,summary:'enforce dispatch contract'};
  const oldPath = process.env.PATH;
  t.after(()=>{process.env.PATH=oldPath;});
  await writeNodeCli(bin,"git", "#!/usr/bin/env node\nprocess.stdout.write('git@example.test:team/replay.git');\n");
  await writeNodeCli(bin,"glab", `#!/usr/bin/env node
if(process.argv.join(' ').includes('/repository/commits/${sha}/diff?per_page=12'))process.stdout.write(JSON.stringify([{new_path:'src/replay.py',diff:'+testCarrierType = 21'}]));
else if(process.argv.join(' ').includes('/repository/files/src%2Freplay.py?ref=${sha}'))process.stdout.write(JSON.stringify({file_path:'src/replay.py',commit_id:'${sha}',encoding:'base64',size:24,content:Buffer.from('interval = float(0.5)').toString('base64')}));
else process.exit(1);
`);
  process.env.PATH=bin+delimiter+oldPath;
  local.target={kind:'local',workspaceId:'local',path:root,name:'Replay'};
  host.projects=async()=>[{id:'local',name:'Replay',path:root}];
  local.activity={checkedAt:Date.now(),sources:{remote:[candidate]},unavailable:[]};
  const source=message('read-commit-body');w.s.messages.push(source);
  let calls=0;
  host.control=async(_a,json)=>{
    const input=JSON.parse(json);calls++;
    if(calls===1)return {...empty(),contextRequests:[{kind:'project',id:local.id}]};
    if(calls===2)return {...empty(),contextRequests:[{kind:'projectEvidence',projectId:local.id,evidenceId:candidate.id}]};
    assert.match(input.projectActivities[local.id].sources.remote[0].summary,/testCarrierType = 21/);
    if(calls===3)return {...empty(),contextRequests:[{kind:'projectEvidence',projectId:local.id,evidenceId:candidate.id,file:'src/replay.py',query:'interval'}]};
    assert.match(input.projectActivities[local.id].sources.remote[0].summary,/1: interval = float/);
    return empty();
  };
  const {retrieveControllerRound}=await import('../src/controller-retrieval.js');
  await retrieveControllerRound(w,p,[source],w.controllerSignal);
  assert.equal(calls,4);assert.equal(candidate.summary,'enforce dispatch contract');
});

for (const related of [true, false]) test(`cited execution evidence is read through the current todo before coverage validation: related=${related}`, async t => {
  const {w,p,host}=await fixture(t),todo=addLifecycleTodo(w,p,'cited-execution');
  todo.runId='current-execution';
  for (const [id,todoIds] of [['current-execution',[todo.id]],['previous-execution',[todo.id]],['other-execution',['other-todo']]] as const)
    w.s.runs.push({id,todoIds:[...todoIds],requestId:id,target:todo.target,projectId:todo.projectId,createdAt:1,state:'done',result:id+' actual receipt'});
  const cited=related?'previous-execution':'other-execution';let calls=0;
  host.control=async(_a,json)=>{
    const input=JSON.parse(json);calls++;
    if(related && calls>1)assert.equal(input.workHistory.find((r:{id:string})=>r.id===cited)?.result,cited+' actual receipt');
    const result=lifecycleResult(input);
    result.coverage!.execution={status:'checked',reason:'核对已登记执行回执',sourceIds:[todo.runId!,cited]};
    return result;
  };
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  if(!related){await assert.rejects(w.controller.run(undefined,undefined,undefined,event),/coverage.execution/);return;}
  await w.controller.run(undefined,undefined,undefined,event);
  assert.equal(calls,2);assert.ok(todo.review);assert.equal(w.s.runs.length,3);
});

for(const doc of [true,false])test(`lifecycle resolves factual blockers using read wiki documents only: document=${doc}`,async t=>{
  const {w,p,host}=await fixture(t);
  const todo=addLifecycleTodo(w,p,"wiki-blocker");const question="绑定接口的字段名是什么？";
  todo.questions=[question,"现场使用哪个版本？"];todo.needsClarification=true;
  w.memory.call=async()=>({content:doc?"绑定接口字段名为 carrierType。":"文档目录索引"});
  host.control=async(_a,json)=>{
    const input=JSON.parse(json),row=input.memoryEvidence[0];
    if(!row)return {...empty(),contextRequests:[{kind:"memory",service:"wiki",tool:doc?"wiki_read":"wiki_search",arguments:doc?{path:"binding"}:{query:"绑定"}}]};
    return {...lifecycleResult(input),lifecycleReview:{todoId:todo.id,summary:"已核对接口口径",nextStep:"继续核对现场版本",needsAttention:false,
      followup:{kind:"investigate",messageIds:todo.messageIds,resolvedQuestions:[{text:question,reason:"文档给出 carrierType",sourceIds:[row.id]}]}}};
  };
  let checked=false;host.reviewOwnerAttention=async(_a,json)=>{
    const ctx=JSON.parse(json).context;assert.equal(ctx.memoryEvidence[0].result.content,"绑定接口字段名为 carrierType。");
    checked=true;return {withinScope:true,questionsSupported:true,reviewSupported:true,needed:false,reason:"口径有正文，现场版本仍需核实"};
  };
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  const run=w.controller.run(undefined,undefined,undefined,event);
  if(!doc){await assert.rejects(run,/问题消解/);assert.equal(checked,false);assert.equal(todo.questions.length,2);return;}
  await run;assert.equal(checked,true);assert.deepEqual(todo.questions,["现场使用哪个版本？"]);
  assert.match(todo.questionResolutions![0]!.sourceIds[0]!,/^memory:/);
});

test("a verified wiki answer resumes a waiting investigation once through the normal dispatch queue",async t=>{
  const {w,p,local,host,starts}=await fixture(t);
  const todo=addLifecycleTodo(w,p,"resume-wiki");const question="标准绑定使用哪个字段？";
  todo.projectId=local.id;todo.target=local.target;todo.action="investigate";todo.confirmedProject={id:local.id,action:"investigate"};
  todo.questions=[question];todo.needsClarification=true;
  const {todoInputKey}=await import("../src/controller-progression.js");
  todo.progression={phase:"waiting",inputKey:"prior",waitKey:todoInputKey(todo)};
  w.memory.call=async()=>({content:"标准绑定使用 carrierType。"});
  host.control=async(_a,json)=>{
    const input=JSON.parse(json),row=input.memoryEvidence[0];
    if(!row)return {...empty(),contextRequests:[{kind:"memory",service:"wiki",tool:"wiki_lines",arguments:{path:"binding",start:1,end:3}}]};
    return {...lifecycleResult(input),lifecycleReview:{todoId:todo.id,summary:"字段口径已核实",nextStep:"继续原项目调查",needsAttention:false,
      followup:{kind:"investigate",messageIds:todo.messageIds,resolvedQuestions:[{text:question,reason:"标准绑定使用 carrierType",sourceIds:[row.id]}]}}};
  };
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  Object.assign(event,{blocked:true,error:"问题消解必须引用当前问题和本轮已读取的事实或平台授权",attempts:3,recoveryVersion:"decision-evidence-v11"});
  reconcileLifecycle(w.s,p,()=>false);assert.equal(event.blocked,false);assert.equal(event.attempts,3);
  await w.controller.run(undefined,undefined,undefined,event);
  await w.controller.advance();await w.controller.advance();
  assert.equal(starts.length,1);assert.equal(todo.progression.phase,"investigating");assert.match(starts[0]!.prompt,/carrierType/);
});

for (const readable of [true,false]) test(`question resolution lookup references require a successful concrete read: readable=${readable}`,async t=>{
  const {w,p,host,local}=await fixture(t),todo=addLifecycleTodo(w,p,'resolution-lookup');
  todo.projectId=local.id;todo.target=local.target;todo.questions=['请提供可读契约'];todo.needsClarification=true;
  const record={id:'record:contract',summary:'已验证的契约正文。'.repeat(100)};
  local.activity={checkedAt:Date.now(),sources:{records:[record]},unavailable:[]};
  host.control=async(_a,json)=>{
    const input=JSON.parse(json),read=input.retrieval.responses.find((r:{request:{kind:string}})=>r.request.kind==='projectEvidence');
    if(!read)return {...empty(),contextRequests:[{kind:'projectEvidence',projectId:local.id,evidenceId:readable?record.id:'missing-record'}]};
    return {...lifecycleResult(input),lifecycleReview:{todoId:todo.id,summary:'按已读契约核对',nextStep:'等待真实业务验收',needsAttention:false,
      followup:{kind:'wait',messageIds:todo.messageIds,questions:[],resolvedQuestions:[{text:todo.questions![0]!,reason:'已读取正文',sourceIds:[read.id]}]}}};
  };
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  if(!readable){await assert.rejects(w.controller.run(undefined,undefined,undefined,event),/问题消解必须引用/);assert.equal(todo.questions.length,1);return;}
  await w.controller.run(undefined,undefined,undefined,event);
  assert.deepEqual(todo.questions,[]);assert.deepEqual(todo.questionResolutions![0]!.sourceIds,[record.id]);
});

for(const mode of ['clarify','wait','invalid-resolution'] as const)test(`independent question review feeds unsupported gaps back into actual work state: ${mode}`,async t=>{
  const {w,p,host,local}=await fixture(t),todo=addLifecycleTodo(w,p,'unsupported-gap');todo.projectId=local.id;todo.target=local.target;
  todo.questions=['请提供另一工具的仓库'];todo.needsClarification=true;
  w.s.runs.push({id:'current-code-read',requestId:'read',todoIds:[todo.id],projectId:local.id,target:local.target,state:'done',createdAt:1,result:'当前版本已经包含该控制台，可自行读取'});
  let calls=0,checks=0;
  host.reviewOwnerAttention=async(_a,json)=>{
    checks++;const input=JSON.parse(json);if(!input.questions.length)return {needed:false,withinScope:true,questionsSupported:true,reviewSupported:true,reason:'已补读并核对消解后的当前事实'};
    assert.deepEqual(input.questions,todo.questions);
    return {needed:false,withinScope:true,questionsSupported:false,reviewSupported:true,reason:'已登记源码可继续读取，旧报告不足以要求本人提供另一仓库'};
  };
  host.control=async(_a,json)=>{
    const input=JSON.parse(json);calls++;
    if(calls===1)return {...lifecycleResult(input),lifecycleReview:{todoId:todo.id,summary:'旧问题仍待确认',nextStep:'等待本人提供仓库',needsAttention:true,
      followup:{kind:mode==='wait'?'wait':'clarify',messageIds:todo.messageIds,questions:mode==='wait'?[]:todo.questions}}};
    assert.match(input.validationFeedback.join('\n'),/旧报告不足以要求本人/);
    if(calls===2 && mode!=='invalid-resolution')return {...empty(),contextRequests:[{kind:'run',id:'current-code-read'}]};
    return {...lifecycleResult(input),lifecycleReview:{todoId:todo.id,summary:'已自行核对当前版本',nextStep:'等待真实环境回执',needsAttention:false,
      followup:{kind:'wait',messageIds:todo.messageIds,questions:[],resolvedQuestions:[{text:todo.questions![0]!,reason:'已读执行确认当前版本控制台',sourceIds:[mode==='invalid-resolution'?'foreign-unread-run':'current-code-read']}]}}};
  };
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  if(mode==='invalid-resolution'){
    await assert.rejects(w.controller.run(undefined,undefined,undefined,event),/问题消解/);assert.equal(todo.review,undefined);assert.equal(todo.questions!.length,1);
  }else{
    await w.controller.run(undefined,undefined,undefined,event);assert.equal(calls,3);assert.deepEqual(todo.questions,[]);assert.equal(todo.needsClarification,false);assert.equal(todo.questionResolutions![0]!.sourceIds[0],'current-code-read');
  }
  assert.equal(checks,mode==='invalid-resolution'?1:2);assert.equal(w.s.channelNotices?.length??0,0);
});

test('valid unanswered questions survive duplicate-notice suppression',async t=>{
  const {w,p,host}=await fixture(t),todo=addLifecycleTodo(w,p,'valid-gap');todo.questions=['目标环境的运行版本是什么'];todo.needsClarification=true;
  host.reviewOwnerAttention=async()=>({needed:false,withinScope:true,questionsSupported:true,reviewSupported:true,reason:'业务事实仍缺，但相同提醒已发，无需再次通知'});
  host.control=async(_a,json)=>({...lifecycleResult(JSON.parse(json)),lifecycleReview:{todoId:todo.id,summary:'保持真实环境缺口',nextStep:'等待来源回执',needsAttention:true,followup:{kind:'wait',messageIds:todo.messageIds,questions:[]}}});
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;await w.controller.run(undefined,undefined,undefined,event);
  assert.deepEqual(todo.questions,['目标环境的运行版本是什么']);assert.ok(todo.review);assert.equal(todo.review.ownerAttention,undefined);assert.equal(w.s.channelNotices?.length??0,0);
});

test('a rejected optional notice without unresolved questions does not discard a valid review',async t=>{
  const {w,p,host}=await fixture(t),todo=addLifecycleTodo(w,p,'optional-notice-only');
  host.reviewOwnerAttention=async()=>({needed:false,withinScope:true,questionsSupported:false,reviewSupported:true,reason:'仅为不必要的提示，没有待本人回答的事实问题'});
  host.control=async(_a,json)=>({...lifecycleResult(JSON.parse(json)),ownerAttention:{summary:'重复状态',counterpart:'本人',need:'查看状态',reason:'仅展示',recommendation:['保持'],action:'是否确认'}});
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;await w.controller.run(undefined,undefined,undefined,event);assert.ok(todo.review);assert.equal(todo.review.ownerAttention,undefined);
});

for(const mode of ['correct','unread','stale-target'] as const)test(`full decision verification can correct a saved false resolution with durable history: ${mode}`,async t=>{
  const {w,p,host,local,starts,root}=await fixture(t),todo=addLifecycleTodo(w,p,'correct-saved-resolution');todo.projectId=local.id;todo.target=local.target;
  todo.questions=[];todo.needsClarification=false;todo.review={summary:'旧版无 Web，排除看板',nextStep:'不再核对',needsAttention:false,checkedAt:1,nextCheckAt:2,eventId:'old',evidenceReadVersion:'clarification-evidence-v4'};
  const old={text:'看板是否属于另一工具',reason:'旧报告无 Web，因此是外部工具',sourceIds:['old-code-read'],at:100};todo.questionResolutions=[structuredClone(old)];
  for(const [id,result] of [['old-code-read','旧检出无 Web'],['new-code-read','新固定版本有 Web、浮点间隔和 SOP；不能据此证明截图实际部署']])w.s.runs.push({id:id!,requestId:id!,todoIds:[todo.id],projectId:local.id,target:local.target,state:'done',createdAt:id==='old-code-read'?1:2,result});
  todo.runId='old-code-read';let calls=0,checks=0;
  host.reviewOwnerAttention=async(_a,json)=>{checks++;const input=JSON.parse(json);assert.equal(input.questions.length,0);
    assert.equal(input.context.currentTodo.review.nextStep,'不再核对');
    assert.equal(input.context.proposedTodo.review.nextStep,input.context.review.nextStep);
    assert.equal(input.context.proposedTodo.review.summary,input.context.review.summary);
    assert.equal(input.context.proposedTodo.review.checkedAt,undefined);
    return {needed:false,withinScope:true,questionsSupported:true,reviewSupported:input.context.proposedTodo.questionResolutions[0].reason.includes('新版本'),reason:'当前新版本已有 Web；旧报告不能证明是外部工具，请引用当前事实并更正 at=100 的结论'};
  };
  host.control=async(_a,json)=>{const input=JSON.parse(json);calls++;
    if(calls===1)return {...lifecycleResult(input),lifecycleReview:{todoId:todo.id,summary:'仍按旧报告排除看板',nextStep:'等待新批次',needsAttention:false,followup:{kind:'wait',messageIds:todo.messageIds,questions:[]}}};
    assert.match(input.validationFeedback.join('\n'),/旧报告不能证明/);
    if(calls===2&&mode==='correct')return {...empty(),contextRequests:[{kind:'run',id:'new-code-read'}]};
    return {...lifecycleResult(input),lifecycleReview:{todoId:todo.id,summary:'新版本已有相关功能，截图实际版本仍未知',nextStep:'等待实际部署版本回执',needsAttention:false,
      followup:{kind:'wait',messageIds:todo.messageIds,questions:[],detail:'原需求保持；新版本已有 Web，实际实例版本待证',resolvedQuestions:[{text:old.text,correctsAt:mode==='stale-target'?99:100,reason:'新版本已有 Web，旧报告不能排除看板；实际环境仍待证',sourceIds:[mode==='unread'?'foreign-unread-run':'new-code-read']}]}}};
  };
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  if(mode!=='correct'){await assert.rejects(w.controller.run(undefined,undefined,undefined,event),/问题消解|问题更正/);assert.deepEqual(todo.questionResolutions,[old]);assert.equal(todo.review.summary,'旧版无 Web，排除看板');return;}
  await w.controller.run(undefined,undefined,undefined,event);assert.equal(calls,3);assert.equal(checks,2);assert.equal(starts.length,0);assert.deepEqual(todo.questions,[]);
  const current=todo.questionResolutions![0]!;assert.equal(todo.questionResolutions!.length,1);assert.match(current.reason,/新版本/);assert.deepEqual(current.previous,[{reason:old.reason,sourceIds:old.sourceIds,at:old.at}]);
  const disk=new Store(root);await disk.load();assert.deepEqual(disk.state.todos[0]!.questionResolutions,todo.questionResolutions);
  const {applyFollowup}=await import('../src/controller-followup.js');const before=structuredClone(todo.questionResolutions);
  applyFollowup(w,todo,{kind:'wait',messageIds:todo.messageIds,questions:[],resolvedQuestions:[{text:current.text,correctsAt:current.at,reason:current.reason,sourceIds:current.sourceIds}]},w.s.messages);
  assert.deepEqual(todo.questionResolutions,before);
});

for (const mode of ['duplicate', 'not-cited', 'failed', 'unrelated', 'unknown'] as const) {
  test(`project followup preserves execution evidence in its own field: ${mode}`, async t => {
    const {w, p, host, local} = await fixture(t);
    const todo = addLifecycleTodo(w, p, 'typed-citations');
    todo.projectId = local.id;
    todo.target = local.target;
    const record = {id: 'record:contract', summary: '已读项目记录。'.repeat(160)};
    local.activity = {checkedAt: Date.now(), sources: {records: [record]}, unavailable: []};
    const runId = 'execution-receipt';
    w.s.runs.push({id: runId, requestId: runId, todoIds: [mode === 'unrelated' ? 'other-todo' : todo.id],
      projectId: local.id, target: local.target, state: mode === 'failed' ? 'failed' : 'done', createdAt: 1, result: '执行报告',
      progression: {phase:'investigate',inputKey:'original',score:1,reason:'核对项目情况'}});
    if (mode !== 'unrelated') todo.runId = runId;
    const duplicatedId = mode === 'unknown' ? 'unknown-record' : runId;
    host.control = async (_a, json) => {
      const input = JSON.parse(json), result = lifecycleResult(input);
      result.coverage!.projects = {status:'checked', reason:'本事项项目正文', sourceIds:[record.id]};
      if (mode !== 'not-cited' && mode !== 'unrelated') result.coverage!.execution = {status:'checked', reason:'已读执行', sourceIds:[runId]};
      return {...result, lifecycleReview:{todoId:todo.id,summary:'记录与执行回执分别核对',nextStep:'等待部署反馈',needsAttention:false,
        followup:{kind:'wait',messageIds:todo.messageIds,projectEvidenceIds:[record.id,duplicatedId]}}};
    };
    const event = reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
    if (mode !== 'duplicate') {
      await assert.rejects(w.controller.run(undefined,undefined,undefined,event), /推进引用了未读取的项目记录/);
      assert.equal(todo.review, undefined);
      return;
    }
    host.reviewOwnerAttention = async (_a, json) => {
      const {context} = JSON.parse(json);
      assert.deepEqual(context.review.followup.projectEvidenceIds, [record.id]);
      assert.ok(context.workHistory.some((r:{id:string})=>r.id === runId));
      assert.equal(context.projectActivities[local.id].sources.records[0].summary, record.summary);
      return {needed:false,withinScope:true,questionsSupported:true,reviewSupported:true,reason:'两类证据均已读'};
    };
    await w.controller.run(undefined,undefined,undefined,event);
    assert.equal(todo.review?.nextStep, '等待部署反馈');
    assert.deepEqual(todo.projectFindings?.evidence.map(row=>row.id), [record.id]);
  });
}

test('implicitly read project evidence survives interruption as a selector and is re-read before adjudication', async t => {
  const {w, p, host, local, root} = await fixture(t);
  const todo = addLifecycleTodo(w, p, 'implicit-record-retry');
  todo.projectId = local.id;
  const record = {id: 'record:contract', summary: '项目版本正文。'.repeat(150)};
  local.activity = {checkedAt:1, sources:{records:[record]}, unavailable:[]};
  let calls = 0;
  host.control = async (_a, json) => {
    const input = JSON.parse(json);
    if (++calls === 2) throw Error('model offline');
    const result = lifecycleResult(input);
    result.coverage!.projects = {status:'checked',reason:'需核对记录正文',sourceIds:[record.id]};
    if (calls === 3) assert.equal(input.projectActivities[local.id].sources.records[0].summary, record.summary);
    return {...result, lifecycleReview:{todoId:todo.id, summary:'有来源的核对',nextStep:'等待实际环境反馈',needsAttention:false,
      followup:{kind:'wait',messageIds:todo.messageIds,projectEvidenceIds:[record.id]}}};
  };
  const event = reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  await assert.rejects(w.controller.run(undefined,undefined,undefined,event), /model offline/);
  const disk = new Store(root);
  await disk.load();
  const plans = contextState(disk.state.projects.find(row => row.id === p.id)!).retrievalPlans!;
  assert.equal(Object.keys(plans).length, 1);
  assert.deepEqual(Object.values(plans)[0]!.requests, [{kind:'projectEvidence',projectId:local.id,evidenceId:record.id}]);
  await w.controller.run(undefined,undefined,undefined,event);
  assert.equal(calls, 3);
  assert.ok(todo.review);
  assert.deepEqual(contextState(p).retrievalPlans, {});
});

test('a lifecycle review without an independent verifier cannot publish unverified facts',async t=>{
  const {w,p,host}=await fixture(t),todo=addLifecycleTodo(w,p,'missing-decision-verifier');delete host.reviewOwnerAttention;
  host.control=async(_a,json)=>({...lifecycleResult(JSON.parse(json)),lifecycleReview:{todoId:todo.id,summary:'未经独立核对的结论',nextStep:'等待',needsAttention:false}});
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;await assert.rejects(w.controller.run(undefined,undefined,undefined,event),/缺少事项独立复核/);assert.equal(todo.review,undefined);
});

test('owner attention is checked against the newly read project evidence and the version-bound execution report',async t=>{
  const {w,p,host,local}=await fixture(t),todo=addLifecycleTodo(w,p,'versioned-attention');
  todo.projectId=local.id;todo.target=local.target;todo.runId='old-checkout-report';
  local.activity={checkedAt:Date.now(),sources:{remote:[{id:'origin:'+'c'.repeat(40),summary:'new version adds Web controller'}]},unavailable:[]};
  w.s.runs.push({id:todo.runId,requestId:'old',todoIds:[todo.id],projectId:local.id,target:local.target,state:'done',createdAt:1,result:'old checkout has no Web controller'});
  let checked=false;
  host.reviewOwnerAttention=async(_a,json)=>{
    const input=JSON.parse(json);checked=true;
    assert.match(input.context.projectActivities[local.id].sources.remote[0].summary,/adds Web controller/);
    assert.match(input.context.workHistory[0].result,/old checkout/);
    return {needed:false,withinScope:true,questionsSupported:true,reviewSupported:true,reason:'已有新版本证据，应先自行核对'};
  };
  host.control=async(_a,json)=>({...lifecycleResult(JSON.parse(json)),ownerAttention:{summary:'看板版本待核对',counterpart:'同事',need:'核对代码版本',reason:'旧报告与新提交不同',recommendation:['先读新版本文件'],action:'请提供另一套工具的仓库'}});
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  await w.controller.run(undefined,undefined,undefined,event);assert.ok(checked);assert.equal(todo.review?.ownerAttention,undefined);
});

test('new source reading capability automatically rechecks an old accepted project review once without changing business facts',async t=>{
  const {w,p,host,local}=await fixture(t),todo=addLifecycleTodo(w,p,'source-reader-upgrade');
  todo.projectId=local.id;todo.target=local.target;
  local.activity={version:'stable-source',checkedAt:Date.now(),sources:{remote:[{id:'origin:'+'c'.repeat(40),summary:'new source'}]},unavailable:[]};
  const original=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  todo.review={projectActivityVersion:local.activity.version,summary:'旧能力下已复核',nextStep:'等待证据',needsAttention:false,checkedAt:1,nextCheckAt:Date.now()+86400000,eventId:original.id};
  const {finishLifecycle}=await import('../src/controller-lifecycle.js');
  finishLifecycle(w.s,p,todo,original,todo.review.nextCheckAt);
  const before=structuredClone(todo);
  const upgraded=reconcileLifecycle(w.s,p,()=>false).pending[todo.id];
  assert.ok(upgraded);assert.notEqual(upgraded.id,original.id);assert.deepEqual(todo,before);
  host.control=async(_a,json)=>({...lifecycleResult(JSON.parse(json)),lifecycleReview:{todoId:todo.id,summary:'已按新能力核对版本',nextStep:'等待真实验收',needsAttention:false}});
  await w.controller.run(undefined,undefined,undefined,upgraded);
  assert.ok(todo.review.evidenceReadVersion);
  assert.equal(reconcileLifecycle(w.s,p,()=>false).pending[todo.id],undefined);
});

for(const scenario of ['direct','group','outsider','ambiguous'] as const)test(`owner-origin follow-up uses only the unambiguous already-linked direct counterpart: ${scenario}`,async t=>{
  const {w,p,host}=await fixture(t),todo=addLifecycleTodo(w,p,'owned-chat-'+scenario);
  const original=w.s.messages.find(m=>todo.messageIds.includes(m.id))!;
  original.senderId='owner';original.own=true;todo.senderId='owner';todo.requestMessageIds=[original.id];
  w.s.chats.find(c=>c.id===todo.chatId)!.kind=scenario==='group'?'group':'direct';
  const linked={...message('linked-peer'),seq:2},reply={...message('peer-progress'),seq:3};
  w.s.messages.push(linked,reply);todo.messageIds.push(linked.id);
  if(scenario==='outsider')reply.senderId='outsider';
  if(scenario==='ambiguous'){const other={...message('linked-other'),senderId:'other-peer',seq:4};w.s.messages.push(other);todo.messageIds.push(other.id);reply.seq=5;}
  host.control=async()=>({...empty(),lifecycleReview:{todoId:todo.id,summary:'原私聊对方已补充',nextStep:'按原范围接续核对',needsAttention:false,
    followup:{kind:'clarify',messageIds:[reply.id],questions:['请补充该环境的运行回执']}}});
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  if(scenario!=='direct'){await assert.rejects(w.controller.run(undefined,undefined,undefined,event),/原事项参与者/);assert.equal(todo.questions,undefined);return;}
  Object.assign(event,{blocked:true,attempts:3,sameVersionAttempts:3,recoveryVersion:'readable-evidence-v2',error:'后续推进缺少原事项参与者证据'});
  reconcileLifecycle(w.s,p,()=>false);assert.equal(event.blocked,false);assert.equal(event.attempts,3);
  await w.controller.run(undefined,undefined,undefined,event);
  assert.deepEqual(todo.questions,['请补充该环境的运行回执']);assert.equal(todo.requestMessageIds[0],original.id);
});

for(const scenario of ['direct','group','outsider','ambiguous'] as const)test(`owner-origin progress replies use the same linked-counterpart boundary: ${scenario}`,async t=>{
  const {w,p,host,local,cli}=await fixture(t),todo=addLifecycleTodo(w,p,'owned-reply-'+scenario);
  const original=w.s.messages.find(m=>todo.messageIds.includes(m.id))!;original.senderId='owner';original.own=true;
  todo.senderId='owner';todo.requestMessageIds=[original.id];todo.projectId=local.id;todo.target=local.target;
  w.s.chats.find(c=>c.id===todo.chatId)!.kind=scenario==='group'?'group':'direct';
  const linked={...message('linked-reply-peer'),seq:2},source={...message('reply-peer-request'),seq:5};w.s.messages.push(linked,source);todo.messageIds.push(linked.id);
  if(scenario==='outsider')source.senderId='outsider';
  if(scenario==='ambiguous'){const other={...message('other-linked-reply-peer'),senderId:'other',seq:3};w.s.messages.push(other);todo.messageIds.push(other.id);}
  w.s.runs.push({id:'reply-run',requestId:'reply-run',todoIds:[todo.id],projectId:local.id,target:local.target,createdAt:1,state:'done',result:'已核对字段实现，部署未证'});
  if(scenario==='direct'){todo.questions=['字段实现是否已核对'];todo.needsClarification=true;}
  let sends=0;cli.call=async()=>{sends++;return {errcode:0};};
  host.verifyReply=async()=>({confidence:1,supported:true,lowRisk:true,alreadyAnswered:false,waitRequested:false,recipientClear:true,reason:'有对应执行证据'});
  host.control=async()=>({...empty(),lifecycleReview:{todoId:todo.id,summary:'核对原事项进展',nextStep:'等待业务复测',needsAttention:false,
    ...(scenario==='direct'?{followup:{kind:'wait' as const,messageIds:[source.id],questions:[],resolvedQuestions:[{text:'字段实现是否已核对',reason:'原执行已核对',sourceIds:['reply-run']}]}}:{})},
    automaticReply:{messageIds:[source.id],text:'字段实现已核对，目标环境部署仍未核实。',confidence:1,claims:[{text:'实现已核对，部署未证',sourceIds:['reply-run']}]}});
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  await w.controller.run(undefined,undefined,undefined,event);
  if(scenario!=='direct'){
    assert.match(todo.review!.replyRejection!,/关联原事项/);
    assert.equal(todo.review!.nextStep,'等待业务复测');
    assert.equal(sends,0);assert.deepEqual(w.s.replies,[]);return;
  }
  assert.equal(sends,1);assert.deepEqual(w.s.replies[0]!.at,['alice']);assert.ok(todo.review);assert.deepEqual(todo.questions,[]);
});

for(const changed of [false,true])test(`progress reply accepts a hydrated immutable commit only while its raw observation remains current: changed=${changed}`,async t=>{
  const {w,p,host,local,cli,root}=await fixture(t),todo=addLifecycleTodo(w,p,'hydrated-reply');
  todo.projectId=local.id;todo.target=local.target;
  const bin=join(root,'bin');await mkdir(bin);const sha='c'.repeat(40),id='origin:'+sha,oldPath=process.env.PATH;t.after(()=>{process.env.PATH=oldPath;});
  await writeNodeCli(bin,"git","#!/usr/bin/env node\nprocess.stdout.write('git@example.test:team/replay.git');\n");
  await writeNodeCli(bin,"glab","#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify([{new_path:'src/replay.py',diff:'+testCarrierType = 21'}]));\n");process.env.PATH=bin+delimiter+oldPath;
  local.target={kind:'local',workspaceId:'local',path:root,name:'Replay'};host.projects=async()=>[{id:'local',name:'Replay',path:root}];
  local.profile={available:true,summary:'Replay source',sources:['README.md'],fingerprint:'source-fixture',updatedAt:Date.now()};
  local.activity={version:'observed',checkedAt:Date.now(),sources:{remote:[{id,summary:'new immutable commit'}]},unavailable:[]};
  let calls=0,sends=0;cli.call=async()=>{sends++;return {errcode:0};};
  host.verifyReply=async(_a,prompt)=>{assert.match(prompt,/testCarrierType = 21/);if(changed)local.activity!.sources.remote![0]!.summary='changed observation';return {confidence:1,supported:true,lowRisk:true,alreadyAnswered:false,waitRequested:false,recipientClear:true,reason:'固定提交正文支持'};};
  host.control=async()=>{
    if(++calls===1)return {...empty(),contextRequests:[{kind:'projectEvidence',projectId:local.id,evidenceId:id}]};
    return {...empty(),lifecycleReview:{todoId:todo.id,summary:'已核对提交正文',nextStep:'等待业务复测',needsAttention:false},automaticReply:{messageIds:todo.messageIds,text:'提交中的字段契约已核对，实际部署尚未核实。',confidence:1,claims:[{text:'字段契约',sourceIds:[id]}]}};
  };
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  if(changed){await assert.rejects(w.controller.run(undefined,undefined,undefined,event),/证据.*变化|项目记录已变化/);assert.equal(sends,0);return;}
  await w.controller.run(undefined,undefined,undefined,event);assert.equal(sends,1);assert.equal(local.activity.sources.remote![0]!.summary,'new immutable commit');
});

test('a repaired reply capability wakes an old pending backoff once while preserving the event and attempts',async t=>{
  const {w,p}=await fixture(t),todo=addLifecycleTodo(w,p,'pending-reply-backoff');
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!,id=event.id;
  Object.assign(event,{blocked:false,attempts:5,sameVersionAttempts:2,nextAttemptAt:Date.now()+3600000,recoveryVersion:'linked-direct-peer-v3',error:'进展答复必须关联原事项和原发起人'});
  reconcileLifecycle(w.s,p,()=>false);assert.ok(event.nextAttemptAt<=Date.now());assert.equal(event.attempts,5);assert.equal(event.id,id);
  const at=event.nextAttemptAt;reconcileLifecycle(w.s,p,()=>false,at+1000);assert.equal(event.nextAttemptAt,at);
});

test('a separately accepted review survives a reply that cites the owner among its recipients', async t => {
  const {w, p, host, local, cli, root} = await fixture(t);
  const todo = addLifecycleTodo(w, p, 'read-only-correction');
  todo.projectId = local.id;
  const request = w.s.messages.find(m => m.id === todo.messageIds[0])!;
  const answer = {...request, id:'own-answer', seq:request.seq+1, time:request.time+1, own:true, senderId:w.s.account!.username};
  w.s.messages.push(answer);
  todo.questions = ['当时是否属于该版本'];
  todo.needsClarification = true;
  let sends = 0, reviews = 0;
  cli.call = async () => {sends++;throw Error('unexpected delivery');};
  host.verifyReply = async () => {throw Error('bad target reached verifier');};
  host.control = async (_a, json) => ({...lifecycleResult(JSON.parse(json)),
    lifecycleReview:{todoId:todo.id, summary:'代码存在，部署版本待证', nextStep:'等待实例回执', needsAttention:false,
      followup:{kind:'wait',messageIds:[request.id,answer.id],questions:[],resolvedQuestions:[
        {text:todo.questions![0]!,reason:'原会话只确认版本未知',sourceIds:[answer.id]}]}},
    automaticReply:{messageIds:[request.id,answer.id],text:'重复回复',confidence:1,claims:[{text:'已有答复',sourceIds:[answer.id]}]}});
  host.reviewOwnerAttention = async () => {reviews++;return {needed:false,withinScope:true,questionsSupported:true,reviewSupported:true,reason:'等待实例证据'};};
  const event = reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  Object.assign(event,{blocked:true,sameVersionAttempts:3,attempts:3,recoveryVersion:'decision-evidence-v9',error:'自动答复来源无效'});
  const {resumeRecoverableRetry} = await import('../src/controller-retries.js');
  assert.equal(resumeRecoverableRetry({...event}), false, 'message intake keeps its own failure boundary');
  reconcileLifecycle(w.s,p,()=>false);
  assert.equal(event.blocked,false);assert.equal(event.attempts,3);
  assert.equal(resumeRecoverableRetry({...event,blocked:true},Date.now(),true),false);
  await w.controller.run(undefined,undefined,undefined,event);
  const disk = new Store(root);await disk.load();
  const saved = disk.state.todos.find(t=>t.id===todo.id)!;
  assert.deepEqual(saved.questions,[]);
  assert.equal(saved.review?.nextStep,'等待实例回执');
  assert.match(saved.review!.replyRejection!,/自动答复来源无效/);
  assert.equal(reviews,1);assert.equal(sends,0);assert.equal(disk.state.replies.length,0);
  assert.equal(lifecycleState(p).pending[todo.id],undefined);
});

for(const mode of ['confidence','unsupported','invalid-followup','stale'] as const)test(`rejected optional progress reply preserves only a valid current lifecycle review: ${mode}`,async t=>{
  const {w,p,host,local,cli,root}=await fixture(t),todo=addLifecycleTodo(w,p,'independent-review');
  todo.projectId=local.id;todo.target=local.target;todo.questions=['字段是否实现'];todo.needsClarification=true;
  w.s.runs.push({id:'independent-read',requestId:'read',todoIds:[todo.id],projectId:local.id,target:local.target,state:'done',createdAt:1,result:'字段代码已核对，部署仍未核实'});
  let sends=0;cli.call=async()=>{sends++;return {errcode:0};};
  host.control=async()=>({...empty(),lifecycleReview:{todoId:todo.id,summary:'已核对字段实现',nextStep:'等待目标环境复测',needsAttention:false,
    followup:{kind:'wait',messageIds:todo.messageIds,questions:[],resolvedQuestions:[{text:mode==='invalid-followup'?'不存在的问题':'字段是否实现',reason:'已读执行确认代码实现',sourceIds:['independent-read']}]}},
    automaticReply:{messageIds:todo.messageIds,text:'字段已实现，请再测一下。',confidence:1,claims:[{text:'字段已实现',sourceIds:['independent-read']}]}});
  host.verifyReply=async()=>{
    if(mode==='stale')todo.detail='本人已改变事项范围';
    return {confidence:mode==='confidence'?.88:1,supported:mode==='confidence',lowRisk:true,alreadyAnswered:false,waitRequested:false,recipientClear:true,reason:'答复对当前环境的表述仍不充分'};
  };
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  if(mode==='invalid-followup'||mode==='stale'){
    await assert.rejects(w.controller.run(undefined,undefined,undefined,event),mode==='stale'?/已过期|已变化/:/问题消解/);
    assert.equal(todo.review,undefined);assert.deepEqual(todo.questions,['字段是否实现']);
  }else{
    await w.controller.run(undefined,undefined,undefined,event);
    assert.equal(todo.review!.summary,'已核对字段实现');assert.match(todo.review!.replyRejection!,/答复对当前环境/);
    assert.deepEqual(todo.questions,[]);assert.equal(todo.questionResolutions!.length,1);
    assert.ok(lifecycleState(p).completed.includes(event.id));assert.equal(lifecycleState(p).pending[todo.id],undefined);
    const disk=new Store(root);await disk.load();assert.deepEqual(disk.state.todos[0]!.review,JSON.parse(JSON.stringify(todo.review)));
  }
  assert.equal(sends,0);assert.equal(w.s.replies.length,0);
});

for(const mode of ['timeout','transport','invalid-verdict','aborted','stale'] as const)test(`optional verifier failure preserves only a current uncancelled lifecycle review: ${mode}`,async t=>{
  const {w,p,host,local,cli,root}=await fixture(t),todo=addLifecycleTodo(w,p,'optional-verifier');todo.projectId=local.id;todo.target=local.target;
  todo.questions=['字段是否实现'];todo.needsClarification=true;
  w.s.runs.push({id:'verifier-evidence',requestId:'read',todoIds:[todo.id],projectId:local.id,target:local.target,state:'done',createdAt:1,result:'字段实现已核对，部署仍未核实'});
  host.control=async()=>({...empty(),lifecycleReview:{todoId:todo.id,summary:'已自行核对代码',nextStep:'等待现场回执',needsAttention:false,
    followup:{kind:'wait',messageIds:todo.messageIds,questions:[],resolvedQuestions:[{text:'字段是否实现',reason:'已读原执行确认',sourceIds:['verifier-evidence']}]}},
    automaticReply:{messageIds:todo.messageIds,text:'字段已核对，部署未证',confidence:.96,claims:[{text:'字段已核对',sourceIds:['verifier-evidence']}]}});
  const timeout=new AbortController(),original=AbortSignal.timeout;if(mode==='timeout')AbortSignal.timeout=ms=>ms===180000?timeout.signal:original(ms);
  let sends=0;cli.call=async()=>{sends++;return {errcode:0};};
  host.verifyReply=async()=>{
    if(mode==='timeout')timeout.abort(new DOMException('timeout','TimeoutError'));
    if(mode==='aborted')(w as any).abort.abort();
    if(mode==='stale')todo.detail+=' changed by owner';
    if(mode==='invalid-verdict')return {confidence:.9} as any;
    throw Error('connection unavailable');
  };
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  try{
    if(mode==='aborted'||mode==='stale'){
      await assert.rejects(w.controller.run(undefined,undefined,undefined,event));assert.equal(todo.review,undefined);assert.deepEqual(todo.questions,['字段是否实现']);
    }else{
      await w.controller.run(undefined,undefined,undefined,event);assert.equal(todo.review!.summary,'已自行核对代码');assert.match(todo.review!.replyRejection!,/独立复核/);
      assert.deepEqual(todo.questions,[]);assert.ok(lifecycleState(p).completed.includes(event.id));assert.equal(lifecycleState(p).pending[todo.id],undefined);
      const disk=new Store(root);await disk.load();assert.equal(disk.state.todos[0]!.review!.replyRejection,todo.review!.replyRejection);
    }
    assert.equal(sends,0);assert.equal(w.s.replies.length,0);
  }finally{AbortSignal.timeout=original;}
});

test('a repaired optional verifier wakes its old backoff once without discarding history',async t=>{
  const {w,p}=await fixture(t),todo=addLifecycleTodo(w,p,'verifier-backoff');const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!,id=event.id;
  Object.assign(event,{blocked:false,attempts:2,sameVersionAttempts:2,recoveryVersion:'clarification-evidence-v6',nextAttemptAt:Date.now()+3600000,error:'回复独立复核超时，未生成或发送该回复'});
  reconcileLifecycle(w.s,p,()=>false);assert.ok(event.nextAttemptAt<=Date.now());assert.equal(event.id,id);assert.equal(event.attempts,2);
  assert.equal(event.failureKind,'transient');
  const at=event.nextAttemptAt;reconcileLifecycle(w.s,p,()=>false,at+1000);assert.equal(event.nextAttemptAt,at);
});

test('upgrading separated reply verification resumes its old backoff only once',async t=>{
  const {w,p}=await fixture(t),todo=addLifecycleTodo(w,p,'optional-reply-backoff');
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!,id=event.id;
  Object.assign(event,{blocked:false,attempts:3,sameVersionAttempts:1,nextAttemptAt:Date.now()+3600000,recoveryVersion:'progress-evidence-v4',error:'进展答复未通过复核：候选及独立复核须达到 0.9'});
  reconcileLifecycle(w.s,p,()=>false);assert.ok(event.nextAttemptAt<=Date.now());assert.equal(event.attempts,3);assert.equal(event.id,id);
  const at=event.nextAttemptAt;reconcileLifecycle(w.s,p,()=>false,at+1000);assert.equal(event.nextAttemptAt,at);
});

test('another sender cannot close an original item through owner command provenance', async t => {
  const { w, p } = await fixture(t);
  const todo = addLifecycleTodo(w, p, 'not-owner-close');
  const source = { ...message('not-owner-command'), chatId: `bot:${p.id}`, text: '关闭事项' };
  w.s.messages.push(source);
  const { validateTodoTransitions } = await import('../src/controller-closure.js');
  const result = { ...empty(), todoTransitions: [{ todoId: todo.id, kind: 'close' as const, reason: '请求关闭', messageIds: [source.id], resolutionMessageId: source.id }] };
  assert.throws(() => validateTodoTransitions(w, result, [source], new Set([todo.id]), Date.now(), source), /本人在来源会话/);
  assert.equal(todo.state, 'pending');
});

test('a late owner intervention invalidates an earlier intake decision at publication', async t => {
  const { w, host } = await fixture(t);
  const source = message('late-update');
  w.s.messages.push(source);
  host.control = async () => {
    w.s.messages.push({ ...source, id: 'owner-intervened-during-read', seq: source.seq + 1, senderId: 'owner', own: true, text: '已经重启，等实际结果' });
    return { ...empty(), items: [draft(source)] };
  };
  await assert.rejects(w.controller.run(), /最新进展已变化/);
  assert.equal(w.s.todos.length, 0);
  assert.ok(!w.s.triaged.includes(source.id));
});

test('already fulfilled historical merge confirmation is reconciled against the exact approved version', async t => {
  const { w, p, now, review } = await hikbotMergeFixture(t);
  const { todo, notice } = review('3');
  const { fulfilledMergeInput } = await import('../src/hikbot-merge.js');
  const input = { ...message('historic-confirm'), senderId: 'owner', chatId: `bot:${p.id}`, text: '确认合入', time: now, hikbotGeneration: p.bot!.generation };
  w.s.messages.push(input);
  todo.mergeApprovals = [{ ...notice.mergeReview, id: 'manual-recovery', owner: 'owner', approvedAt: now + 1000, state: 'sent' }];
  todo.requestTracking!.state = 'merged';
  todo.requestTracking!.mergeCommit = 'b'.repeat(40);
  todo.mergeVerification = { projectId: todo.projectId!, url: notice.mergeReview.url, targetBranch: 'develop', commit: 'b'.repeat(40), state: 'passed', attempts: 1, startedAt: now + 2000, checks: [{ label: 'local checks', passed: true }] };
  const earlier = review('2').todo;
  earlier.mergeApprovals = [{ ...earlier.pullRequest!, projectId: earlier.projectId!, id: 'earlier-adjustment', owner: 'owner', approvedAt: now - 1000, state: 'sent' }];
  Object.assign(earlier.requestTracking!, { state: 'merged', commit: 'c'.repeat(40), mergeCommit: 'd'.repeat(40) });
  earlier.mergeVerification = { projectId: earlier.projectId!, url: earlier.pullRequest!.url, targetBranch: 'develop', commit: 'd'.repeat(40), state: 'passed', attempts: 1, startedAt: now - 800, finishedAt: now - 500, checks: [{ label: 'earlier merge checked', passed: true }] };
  assert.equal(fulfilledMergeInput(w, p, input), true);
  todo.mergeVerification.state = 'failed';
  assert.equal(fulfilledMergeInput(w, p, input), false);
  todo.mergeVerification.state = 'passed';
  todo.requestTracking!.commit = 'c'.repeat(40);
  assert.equal(fulfilledMergeInput(w, p, input), false);
});

test('invalid lookup feedback can select a valid source within the same evidence round', async t => {
  const { w, p, host } = await fixture(t);
  const source = message('lookup-recovery');
  w.s.messages.push(source);
  let calls = 0;
  host.control = async (_a, json) => {
    const input = JSON.parse(json);
    if (++calls === 1) return { ...empty(), contextRequests: [{ kind: 'around', messageId: 'unavailable-id', before: 1, after: 0 }] };
    assert.match(input.retrieval.responses[0].issue, /已读取且可访问/);
    return { ...empty(), handoff: '无效锚点已纠正，按本轮原消息完成判断' };
  };
  await w.controller.run();
  assert.equal(calls, 2);
  assert.ok(w.s.triaged.includes(source.id));
  assert.equal(contextState(p).messageRetries?.[source.id], undefined);
});

test('misplaced lifecycle attention is normalized only to a unique valid destination', async () => {
  const { controllerResultCandidate, controllerResultSchema } = await import('../src/controller-schema.js');
  const attention = { summary: '等待业务选择', counterpart: '用户', need: '选择目标版本', recommendation: ['核对版本'], action: '选择哪个版本？', reason: '版本存在歧义' };
  const nested = { ...empty(), lifecycleReview: { todoId: 'one', summary: '已核对', nextStep: '等待选择', needsAttention: true, ownerAttention: attention } };
  const normalized = controllerResultSchema.parse(controllerResultCandidate(nested));
  assert.deepEqual(normalized.ownerAttention, attention);
  assert.ok(!Object.hasOwn(normalized.lifecycleReview!, 'ownerAttention'));
  const conflicting = { ...nested, ownerAttention: { ...attention, action: '选择另一个业务？' } };
  assert.equal(controllerResultSchema.safeParse(controllerResultCandidate(conflicting)).success, false);
});

test('HikBot ordinary controller commands preserve the authenticated sender boundary', async t => {
  const { w, p, host } = await fixture(t);
  let calls = 0;
  host.control = async () => { calls++; return empty(); };
  const answer = await w.botCommand(p, { id: 'other-owner', session: 'owner', sender: 'other', text: '关闭事项', unsupported: false });
  assert.match(answer, /绑定账号本人/);
  assert.equal(calls, 0);
});

test('pending owner command can read its local controller anchor without a HikLink lookup', async t => {
  const { w, p, host } = await fixture(t);
  const todo = addLifecycleTodo(w, p, 'pending-owner-close');
  todo.title = '向劳林烽提供 CLI 包';
  const input = { ...message('pending-owner-input'), senderId: 'owner', senderName: 'owner', chatId: `bot:${p.id}`, text: '劳林烽已收到 CLI 包，关闭事项' };
  w.s.messages.push(input);
  w.history = async chatId => { assert.notEqual(chatId, input.chatId); return []; };
  host.control = async (_a, json) => {
    const round = JSON.parse(json);
    if (!round.retrieval.responses.length) return { ...empty(), contextRequests: [{ kind: 'around', messageId: input.id, before: 1, after: 0 }, { kind: 'todo', id: todo.id }] };
    assert.ok(!round.retrieval.responses.some((r: any) => r.issue));
    return { ...empty(), todoTransitions: [{ todoId: todo.id, kind: 'close', reason: '本人确认交付并要求关闭', messageIds: [input.id], resolutionMessageId: input.id }] };
  };
  await w.controller.run();
  assert.equal(todo.state, 'closed');
  assert.equal(todo.closure?.actor, 'user');
  assert.ok(w.s.triaged.includes(input.id));
});

test('owner-anchored todo follow-up accepts its evidenced original counterpart', async t => {
  const { w, p } = await fixture(t);
  const todo = addLifecycleTodo(w, p, 'owner-with-counterpart');
  const original = w.s.messages.find(m => todo.messageIds.includes(m.id))!;
  todo.senderId = 'owner';
  todo.requestMessageIds = [original.id];
  const progress = { ...original, id: 'counterpart-followup', seq: original.seq + 1, text: '收到，等待重新运行的结果' };
  w.s.messages.push(progress);
  const { applyFollowup } = await import('../src/controller-followup.js');
  applyFollowup(w, todo, { kind: 'wait', messageIds: [progress.id], detail: '本人已重新配置，等待原对接人验证结果' }, [original, progress]);
  assert.match(todo.detail, /等待原对接人验证/);
  assert.ok(todo.messageIds.includes(progress.id));
  assert.throws(() => applyFollowup(w, todo, { kind: 'wait', messageIds: ['outsider'] }, [{ ...progress, id: 'outsider', senderId: 'not-in-original-evidence' }]), /原事项参与者证据/);
});

test('independent owner notice review rejects mixed topics and corrects the current round before publication', async t => {
  const { w, p, host } = await fixture(t);
  p.bot = { channelId: 'one', appId: 'bot', mode: 'local', state: 'offline', generation: 'g' };
  const todo = addLifecycleTodo(w, p, 'notice-scope');
  todo.title = '清理重庆海康环境连接信息';
  let calls = 0, checks = 0;
  host.reviewOwnerAttention = async (_a, json) => {
    const input = JSON.parse(json);
    assert.equal(input.context.currentTodo.id, todo.id);
    checks++;
    if(!input.attention)return {needed:false,withinScope:true,questionsSupported:true,reviewSupported:true,reason:'已按原范围纠正并重新核对'};
    assert.match(input.attention.action, /DataAgent/);
    return { needed: true, withinScope: false, questionsSupported: true, reviewSupported:true, reason: '环境清理与 DataAgent 新事项无关，不能混入同一提醒' };
  };
  host.control = async (_a, json) => {
    const input = JSON.parse(json), result = lifecycleResult(input);
    if (++calls === 1) return { ...result, ownerAttention: { summary: '环境清理待确认', counterpart: '同事', need: todo.title, recommendation: ['核对环境清理证据'], reason: '需要清理后的验证证据', action: '清理是否完成？DataAgent 截图是否另立事项？' } };
    assert.ok(input.validationFeedback.some((text: string) => text.includes('事项复核超出原范围')));
    return { ...result, lifecycleReview: { ...result.lifecycleReview!, summary: '保留原环境清理范围，等待相关验证证据', needsAttention: false } };
  };
  const event = reconcileLifecycle(w.s, p, () => false).pending[todo.id]!;
  await w.controller.run(undefined, undefined, undefined, event);
  assert.equal(checks, 2);
  assert.equal(calls, 2);
  assert.equal(w.s.channelNotices?.filter(n => !n.native).length ?? 0, 0);
  assert.doesNotMatch(todo.review!.summary, /DataAgent/);
});

test('independent owner notice review suppresses information that requires no owner decision', async t => {
  const { w, p, host } = await fixture(t);
  const { checkOwnerAttention } = await import('../src/controller-attention.js');
  host.reviewOwnerAttention = async () => ({ needed: false, withinScope: true, questionsSupported: true, reviewSupported:true, reason: '原会话已经回答，仅为界面展示' });
  const result = { ...empty(), ownerAttention: { summary: '展示页', counterpart: '本人', need: '确认页面', recommendation: ['保持现状'], action: '是否要处理某条？', reason: '仅展示截图' } };
  await checkOwnerAttention(w, p, result, {}, w.controllerSignal);
  assert.equal(result.ownerAttention, undefined);
});

test('owner notice review includes existing queued and unknown reminders across intake and lifecycle paths', async t => {
  const { w, p, host } = await fixture(t);
  const { checkOwnerAttention } = await import('../src/controller-attention.js');
  p.bot = { channelId: 'one', appId: 'bot', mode: 'local', state: 'offline', generation: 'g' };
  const notice = { projectId: p.id, appId: 'bot', generation: 'g', createdAt: Date.now() };
  w.s.channelNotices = [
    { ...notice, id: 'g:attention:ip:old:0', text: '已问重启后的任务状态与具体 IP', state: 'queued' },
    { ...notice, id: 'g:intake:old:0', text: '同一 IP 问题发送结果不明', state: 'unknown' },
    { ...notice, id: 'g:cancelled', text: '已撤销', state: 'cancelled' },
    { ...notice, id: 'g:native', text: '仅本地记录', state: 'queued', native: true },
    { ...notice, id: 'previous-generation', generation: 'old', text: '旧通道', state: 'queued' },
    { ...notice, id: 'other-controller', projectId: 'other', text: '别的主控', state: 'queued' },
  ];
  host.reviewOwnerAttention = async (_a, json) => {
    const input = JSON.parse(json);
    assert.deepEqual(input.previousNotices.map((n: { text: string }) => n.text), ['已问重启后的任务状态与具体 IP', '同一 IP 问题发送结果不明']);
    assert.deepEqual(input.previousNotices.map((n: { state: string }) => n.state), ['queued', 'unknown']);
    return { needed: false, withinScope: true, questionsSupported: true, reviewSupported:true, reason: '本人已收到同一问题，历史消息回补没有新增需要本人决定的事实' };
  };
  const result = { ...empty(), ownerAttention: { summary: '自动部署结果待确认', counterpart: '对接人', need: '核对重启结果', recommendation: ['核对实际 IP'], action: '重启后的任务状态和 IP 是什么？', reason: '等待本人确认' } };
  await checkOwnerAttention(w, p, result, {}, w.controllerSignal);
  assert.equal(result.ownerAttention, undefined);
});

for (const sameTodo of [true, false]) test(`backfilled requests read overlapping original evidence before creating a differently named todo: same=${sameTodo}`, async t => {
  const { w, p, host } = await fixture(t);
  const original = { ...message('vm-original'), chatId: 'direct', text: '虚拟机创建两个小时了', senderId: 'counterpart', seq: 10 };
  const progress = { ...original, id: 'vm-restart', seq: 11, senderId: 'owner', own: true, text: '手动配了 IP 并重启，待会再看看' };
  w.s.chats.push({ id: 'direct', name: '对接人', kind: 'direct', lastTime: progress.time, latestSeq: 11, preview: progress.text, unread: 1 });
  w.s.messages.push(original, progress);
  const old = addLifecycleTodo(w, p, 'vm-existing');
  Object.assign(old, { chatId: 'direct', senderId: 'owner', title: '跟进重启结果与网段占用', messageIds: [original.id, progress.id], requestMessageIds: [original.id, progress.id] });
  const { retrieveControllerRound } = await import('../src/controller-retrieval.js');
  let controls = 0, reviews = 0;
  host.reviewTodoIdentity = async (_a, json) => {
    const input = JSON.parse(json); reviews++;
    assert.equal(input.currentTodo.id, old.id);
    assert.equal(input.proposedItem.todoId, undefined);
    return { sameTodo, reason: sameTodo ? '同一创建卡住与重启结果，原发起人不同并非独立事项' : '共享消息内实际提出两个独立目标，必须分别保留' };
  };
  host.control = async (_a, json) => {
    const input = JSON.parse(json); controls++;
    if (controls > 1) {
      assert.ok(input.existingTodos.some((row: { id: string }) => row.id === old.id));
      assert.ok(input.validationFeedback.some((text: string) => text.includes('新建事项与原待办重复')));
    }
    return { ...empty(), items: [{ ...draft(original, 'different-vm-topic'), title: '排查创建虚拟机卡住', messageIds: [original.id, progress.id], ...(controls > 1 ? { todoId: old.id } : {}) }] };
  };
  const result = await retrieveControllerRound(w, p, [original], w.controllerSignal);
  assert.equal(result.result.items[0]!.todoId, sameTodo ? old.id : undefined);
  assert.equal(controls, sameTodo ? 2 : 1); assert.equal(reviews, 1);
});

for (const ownAnswer of [true, false]) for (const emptyWait of [true, false]) test(`the current owner clarification can resolve its own todo questions without project confirmation: own=${ownAnswer}, emptyWait=${emptyWait}`, async t => {
  const { w, p, host } = await fixture(t);
  const todo = addLifecycleTodo(w, p, 'scope-answer-evidence');
  todo.questions = ['其他截图是否另立事项？', '原环境清理的验证证据是什么？'];
  todo.needsClarification = true;
  todo.answers = [{ id: 'owner-scope-correction', at: Date.now(), text: '其他截图不属于本事项，只保留原清理证据缺口', questions: [...todo.questions] }];
  const other = addLifecycleTodo(w, p, 'other-answer-evidence');
  other.answers = [{ id: 'unrelated-answer', at: Date.now(), text: '另一事项的补充', questions: [] }];
  host.control = async (_a, json) => {
    const input = JSON.parse(json), result = lifecycleResult(input);
    return { ...result, lifecycleReview: { ...result.lifecycleReview!, needsAttention: false,
      followup: { kind: 'wait', messageIds: todo.messageIds, questions: emptyWait ? [] : [todo.questions![1]!],
        resolvedQuestions: [{ text: todo.questions![0]!, reason: '本人已明确纠正范围', sourceIds: [ownAnswer ? 'owner-scope-correction' : 'unrelated-answer'] }] } } };
  };
  const event = reconcileLifecycle(w.s, p, () => false).pending[todo.id]!;
  if (!ownAnswer) {
    await assert.rejects(w.controller.run(undefined, undefined, undefined, event), /问题消解必须引用/);
    assert.equal(todo.questions.length, 2); return;
  }
  await w.controller.run(undefined, undefined, undefined, event);
  assert.deepEqual(todo.questions, ['原环境清理的验证证据是什么？']);
  assert.equal(todo.needsClarification, true);
  assert.equal(todo.state, 'pending');
  assert.equal(todo.questionResolutions![0]!.sourceIds[0], 'owner-scope-correction');
});

test("analysis follows an explicit quote to the older todo and retains the new speaker's request", async t => {
  const {w, host, p, local} = await fixture(t);
  const original = {...message("group:3"), seq:3, text:"请核对设备 A 重连"};
  const other = {...message("group:12"), seq:12, text:"另一个事项是设备 B"};
  w.s.messages = [original, other]; w.s.triaged = [original.id,other.id];
  const [target, distractor] = [original,other].map(m => ({...draft(m,m.text),id:randomUUID(),chatId:m.chatId,
    controllerId:p.id,senderId:m.senderId,senderName:m.senderName,state:"pending" as const,target:local.target,createdAt:m.time}));
  w.s.todos.push(target!,distractor!);
  const {normalizeMessages} = await import("../src/hiklink.js");
  const [reply] = normalizeMessages({data:[{seqId:34,msgType:"quote_message",senderUid:"alice",atWho:"owner",gmtCreated:Date.now(),
    content:JSON.stringify({text:"按这一项继续",quoteMessage:{chatNo:"group",seqId:3,messageId:"wire-original",msgType:"text",
      senderName:"张工",content:JSON.stringify({text:original.text})}})}]}, "group","owner");
  // Exercise previously persisted, flattened messages as well as current decoding.
  w.s.messages.push({...reply!, imType:undefined, quote:undefined});
  w.s.cursors.group = 34;
  w.history = async () => [reply!];
  p.controller!.lastFinishedAt = 0;
  let seen = false;
  host.control = async (_a, prompt, _signal, instructions) => {
    const input = JSON.parse(prompt), row = input.newMessages[0];
    assert.equal(row.text, "按这一项继续");
    assert.deepEqual([row.quote.sourceId,row.quote.senderName,row.quote.text], [original.id,"张工",original.text]);
    assert.deepEqual(input.messagePolicies[0].quotedTodoIds,[target!.id]);
    assert.ok(input.existingTodos.some((t:any) => t.id === target!.id));
    assert.match(instructions!, /逐条检查消息上的 quote/);
    seen = true;
    return {...empty(),items:[{...draft(row,target!.topic),todoId:target!.id}]};
  };
  await w.controller.run();
  assert.ok(seen);
  assert.ok(w.s.todos.find(t => t.id === target!.id)?.messageIds.includes(reply!.id));
});

test("HikBot quoted image is read before both native chat and structured analysis", async t => {
  const {w,host,cli,p} = await fixture(t);
  p.bot = {channelId:"channel",appId:"bot",mode:"local",state:"online",generation:"binding-1"};
  p.chatSessionId = "quoted-native-session";
  const {assembleContext} = await import("../src/controller-context.js");
  cli.call = async args => { await writeFile(args[args.indexOf("--output")+1]!, png); return {}; };
  host.readImage = async (_a,image,context) => {
    assert.deepEqual(image.bytes,png);
    assert.equal(JSON.parse(context).messages[0].quote.seq,42);
    return {state:"read",detail:"图中设备 A 出现 E42"};
  };
  let native=false, analyzed=false;
  host.controllerChat = async (_a,_id,text,_signal,_generation,scope) => {
    const input=assembleContext(w.s,p,[],[],[],{limit:20000,ceiling:20000,complexity:"standard",count:countTokens},text,undefined,[],scope);
    assert.equal(text,"这个怎么处理");
    assert.equal(input.hikbotQuote?.attachment?.reading?.detail,"图中设备 A 出现 E42");
    native=true;
  };
  host.control = async (_a,prompt) => {
    const m=JSON.parse(prompt).newMessages[0];
    assert.equal(m.quote.seq,42); assert.equal(m.attachment.reading.state,"read");
    analyzed=true; return empty();
  };
  await w.botCommand(p,{id:"receipt",sender:"owner",session:"owner",unsupported:false,text:"这个怎么处理",
    quoteMessage:{msgType:"image",seqId:42,senderName:"张工",content:JSON.stringify({fileId:"f.png",imageSize:png.length,flag:"BLUE"})}});
  assert.ok(native && analyzed);
});

test('cross-chat coordination attaches a verified staffing reply to the original requester without changing its scope',async t=>{
  const {w,host,p}=await fixture(t);
  const original=addLifecycleTodo(w,p,'staffing-root');
  original.chatId='request';original.action='answer';original.title='下周项目测试支援';original.acceptance=['回告原发起人'];
  original.requestMessageIds=[...original.messageIds];original.answers=[{id:'previous',text:'本周不需要',at:1,questions:[]}];
  const request=w.s.messages.find(m=>m.id===original.messageIds[0])!;request.chatId='request';request.text='下周能协调测试人力吗';
  w.s.chats.push(...['request','staff'].map(id=>({...w.s.chats[0]!,id,kind:'direct' as const})));
  const bridge={...message('bridge','staff'),text:'帮 Alice 的下周需求协调两天支援',senderId:'owner',own:true,seq:2,time:Date.now()-10000};
  const reply={...message('available','staff'),text:'可以两天',senderId:'staffer',seq:3,time:Date.now()-9000};
  w.s.messages.push(bridge,reply);w.s.triaged.push(bridge.id);
  let reviews=0;
  host.reviewTodoIdentity=async(_a,json)=>{
    const x=JSON.parse(json);reviews++;assert.ok(x.messages.some((m:Message)=>m.id===request.id));assert.ok(x.messages.some((m:Message)=>m.id===bridge.id));
    return {sameTodo:true,reason:'本人明确提到同一发起人和下周支援，协调方确认两天'};
  };
  host.control=async(_a,json)=>{
    const x=JSON.parse(json);assert.ok(x.todoCandidates.some((c:TodoRef)=>c.id===original.id));
    if(!x.history.some((m:Message)=>m.id===bridge.id))return {...empty(),contextRequests:[{kind:'around',messageId:reply.id,before:2,after:0}]};
    const item={...draft(reply,'派人测试'),action:'summarize' as const,messageIds:[bridge.id,reply.id],detail:'协调方确认两天'};
    if(!x.existingTodos.some((row:TodoRef)=>row.id===original.id))return {...empty(),items:[item]};
    return {...empty(),items:[{...item,todoId:original.id}]};
  };
  await w.controller.run();
  assert.equal(w.s.todos.length,1);assert.ok(reviews>=1);assert.equal(original.coordinationUpdates?.[0]?.summary,'协调方确认两天');
  assert.deepEqual(original.requestMessageIds,[request.id]);assert.deepEqual(original.acceptance,['回告原发起人']);assert.equal(original.action,'answer');assert.equal(original.chatId,'request');
  assert.deepEqual(new Set(original.messageIds),new Set([request.id,bridge.id,reply.id]));assert.equal(w.s.replies.length,0);
});
type TodoRef={id:string};

test('historical direct coordination retains every source, records a receipt only from the requester exchange and is retry-safe',async t=>{
  const {w,p}=await fixture(t);
  const cards=['request','first','second','third'].map(id=>{
    const card=addLifecycleTodo(w,p,id);card.action='answer';card.chatId=id;card.questions=['几天？'];card.requestMessageIds=[...card.messageIds];
    w.s.chats.push({...w.s.chats[0]!,id,kind:'direct'});w.s.messages.find(m=>m.id===card.messageIds[0])!.chatId=id;return card;
  });
  const root=cards[0]!,final={...message('final','request'),senderId:'owner',own:true,seq:3,text:'一人整周，另一人两天'},ack={...message('ack','request'),seq:4,text:'好的'};
  w.s.messages.push(final,ack);
  const data={requestId:randomUUID(),todoId:root.id,relatedTodoIds:cards.slice(1).map(t=>t.id),messageIds:[...cards.flatMap(t=>t.messageIds),final.id,ack.id],title:'下周支援',detail:'协调已回告',resolution:{messageId:final.id,confirmationId:ack.id,reason:'发起人已收到安排'}};
  await assert.rejects(projectRoute(w,'todos/consolidate-coordination',false,{...data,resolution:{...data.resolution,confirmationId:cards[1]!.messageIds[0]}}),/原发起人/);
  w.s.blockedChatIds=['second'];await assert.rejects(projectRoute(w,'todos/consolidate-coordination',false,data),/归并/);w.s.blockedChatIds=[];
  assert.ok(cards.every(t=>t.state==='pending'));
  await projectRoute(w,'todos/consolidate-coordination',false,data);await projectRoute(w,'todos/consolidate-coordination',false,data);
  assert.equal(root.state,'pending');assert.equal(root.coordinationMerges!.length,1);assert.equal(root.coordinationReceipt!.confirmationId,ack.id);
  assert.deepEqual(root.requestMessageIds,['source-request']);assert.equal(root.messageIds.length,6);assert.ok(cards.slice(1).every(t=>t.consolidatedInto===root.id && t.state==='dismissed'));
  await assert.rejects(projectRoute(w,'todos/consolidate-coordination',false,{...data,title:'不同请求'}),/编号/);assert.equal(w.s.runs.length,0);assert.equal(w.s.replies.length,0);
});

for(const branch of ['contains','different','unavailable'] as const) test(`a disputed conclusion verifies an exact source and the current proposed state: ${branch}`,async t=>{
  const {w,p,host,local,root}=await fixture(t),todo=addLifecycleTodo(w,p,'flagged-resolution');
  const sha='c'.repeat(40),id='origin:'+sha,file='src/dashboard.py',query='interval',bin=join(root,'bin');
  await mkdir(bin);const oldPath=process.env.PATH;t.after(()=>{process.env.PATH=oldPath;});process.env.PATH=bin+delimiter+oldPath;
  await writeNodeCli(bin,"git","#!/usr/bin/env node\nprocess.stdout.write('git@example.test:team/replay.git');");
  await writeNodeCli(bin,"glab",`#!/usr/bin/env node
const endpoint=process.argv.at(-1);
if(endpoint.includes('/repository/files/')) console.log(JSON.stringify({file_path:'${file}',commit_id:'${sha}',encoding:'base64',size:15,content:Buffer.from('interval = 0.5').toString('base64')}));
else if ('${branch}' === 'unavailable') process.exit(1);
else if(endpoint.includes('/repository/branches/')) console.log(JSON.stringify({name:'develop',commit:{id:'d'.repeat(40)}}));
else if(endpoint.includes('/repository/merge_base?')) console.log(JSON.stringify({id:'${branch}'==='contains' ? '${sha}' : 'e'.repeat(40)}));
else console.log(JSON.stringify({default_branch:'develop'}));`);
  local.target={kind:'local',workspaceId:'local',path:root,name:'Replay'};host.projects=async()=>[{id:'local',name:'Replay',path:root}];
  local.activity={checkedAt:Date.now(),sources:{remote:[{id,summary:'新版控制台'}]},unavailable:[]};todo.projectId=local.id;
  todo.progression={phase:"waiting",inputKey:"original",summary:"已排除该看板"};
  todo.questionResolutions=[{text:'是否另一工具？',reason:'仅整数秒',sourceIds:[todo.messageIds[0]!],at:100}];
  const v={id:todo.id,text:todo.questionResolutions[0]!.text,correctsAt:100,projectId:local.id,evidenceId:id,file,query};
  await assert.rejects(projectRoute(w,'todos/check-resolution',false,{...v,correctsAt:99}));await assert.rejects(projectRoute(w,'todos/check-resolution',false,{...v,query:'missing'}));assert.equal(todo.resolutionCheck,undefined);
  await projectRoute(w,'todos/check-resolution',false,v);let calls=0;
  host.reviewOwnerAttention=async(_a,json)=>{
    const {context}=JSON.parse(json);
    assert.equal(context.existingTodos,undefined);
    assert.equal(context.correctionTarget.correctsAt,100);
    assert.equal(context.currentTodo.progression.summary,'已排除该看板');
    assert.equal(context.proposedTodo.progression.summary,context.review.summary);
    return {needed:false,withinScope:true,questionsSupported:true,reviewSupported:true,reason:'原结论已核对，现场版本另行确认'};
  };
  host.control=async(_a,json)=>{
    const x=JSON.parse(json);assert.match(x.resolutionEvidence.summary,/interval = 0.5/);
    assert.equal(x.resolutionEvidence.summary.includes("远端默认分支 develop"),branch==="contains");calls++;
    const result=lifecycleResult(x);if(calls>1)result.lifecycleReview!.followup={kind:'wait',messageIds:todo.messageIds,detail:'来源未知',resolvedQuestions:[{text:v.text,correctsAt:100,sourceIds:[id],reason:'可取0.5；截图归属未知'}]};
    return result;
  };
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;await w.controller.run(undefined,undefined,undefined,event);
  assert.equal(todo.progression.summary,todo.review!.summary);
  assert.equal(calls,2);assert.equal(todo.resolutionCheck,undefined);assert.equal(todo.questionResolutions![0]!.previous?.[0]?.reason,'仅整数秒');assert.equal(todo.questionResolutions![0]!.reason,'可取0.5；截图归属未知');
});

test('similar requests for the same week in different chats stay separate when the independent sources do not match',async t=>{
  const {w,p,host}=await fixture(t),root=addLifecycleTodo(w,p,'original-schedule');
  root.chatId='requester';root.action='answer';
  const origin=w.s.messages.find(m=>root.messageIds.includes(m.id))!;origin.chatId=root.chatId;
  w.s.chats.push(...['requester','second'].map(id=>({...w.s.chats[0]!,id,kind:'direct' as const})));
  const source={...message('another-project','second'),time:Date.now()-10000,senderId:'other',text:'另一个项目也要安排下周测试'};
  const bridge={...source,id:'owner-context',senderId:'owner',own:true,text:'下周的新项目排期',seq:2};w.s.messages.push(source,bridge);w.s.triaged.push(bridge.id);
  let checks=0;host.reviewTodoIdentity=async()=>{checks++;return {sameTodo:false,reason:'原目标的资源安排和这次新项目分属两项交付'};};
  host.control=async(_a,json)=>{
    const x=JSON.parse(json);const item={...draft(source,'other-schedule'),action:'summarize' as const,messageIds:[source.id,bridge.id]};
    return {...empty(),items:[x.validationFeedback.length?item:{...item,todoId:root.id}]};
  };
  await w.controller.run();assert.equal(checks,1);assert.equal(w.s.todos.length,2);assert.deepEqual(root.messageIds,[origin.id]);assert.equal(root.coordinationUpdates,undefined);
});

test("work models route message evidence, lifecycle decisions and reply verification independently", async t => {
  const {w,p,host,root}=await fixture(t);
  const workModels={
    messages:{provider:'test',model:'message-model',reasoningEffort:'high'},
    review:{provider:'review-provider',model:'review-model'},
    replies:{provider:'reply-provider',model:'reply-model',reasoningEffort:'low'},
  };
  host.models=async()=>[
    {provider:'test',id:'test-model',name:'Legacy'},
    ...Object.values(workModels).map(m=>({provider:m.provider,id:m.model,name:m.model,
      reasoning:{efforts:[{id:'low',name:'低'},{id:'high',name:'高'}],defaultEffort:'low'}})),
  ];
  await w.controller.configure({...config,workModels});
  const saved=new Store(root);await saved.load();
  assert.deepEqual(saved.state.projects.find(row=>row.id===p.id)!.controller!.workModels,workModels);
  const calls:{kind:string;model:string;provider:string;effort?:string}[]=[];
  const record=(kind:string,a:WorkProject['assistant'])=>calls.push({kind,model:a.model,provider:a.provider,effort:a.reasoningEffort});
  host.controllerBudget=async a=>{record('budget',a);return 32000;};
  host.control=async(a,json)=>{const input=JSON.parse(json);record(input.mode,a);
    assert.equal(w.controller.currentActivities[0]?.model,input.event?'review-model':'message-model');
    return input.event ? lifecycleResult(input) : empty();};
  host.reviewOwnerAttention=async(a)=>{record('attention',a);return {needed:true,withinScope:true,questionsSupported:true,reviewSupported:true,reason:'原事项范围内'};};
  w.s.messages.push(reviewMessage('model-message'));
  await w.controller.run();
  assert.ok(calls.some(c=>c.kind==='message-turn' && c.model==='message-model' && c.effort==='high'));
  assert.ok(calls.some(c=>c.kind==='budget' && c.model==='message-model'));
  calls.length=0;
  const todo=addLifecycleTodo(w,p,'model-lifecycle');
  reconcileLifecycle(w.s,p,()=>false);
  await w.controller.run(undefined,undefined,undefined,nextLifecycleEvent(p)!);
  assert.ok(calls.some(c=>c.model==='review-model' && c.provider==='review-provider' && c.effort===undefined));
  assert.ok(calls.some(c=>c.kind==='attention' && c.model==='review-model'));
  assert.ok(calls.filter(c=>c.kind==='budget').every(c=>c.model==='review-model'));
  assert.ok(todo.review);
  calls.length=0;
  host.control=async(a,json)=>{record('reply-build',a);return reviewResult(JSON.parse(json));};
  host.verifyReply=async(a)=>{record('reply-verify',a);return supportedReply();};
  w.s.messages.push({...reviewMessage('model-recommendation'),seq:3});
  await w.controller.unanswered.run();
  assert.ok(calls.some(c=>c.kind==='reply-build'));
  assert.ok(calls.some(c=>c.kind==='reply-verify'));
  assert.ok(calls.every(c=>c.model==='reply-model' && c.provider==='reply-provider' && c.effort==='low'));
  assert.equal(w.s.replies.length,1);
  assert.equal(p.assistant.model,'test-model');
  host.control=async a=>{assert.equal(a.model,'test-model');assert.equal(w.controller.activity?.model,a.model);return empty();};
  await w.controller.run('原生主控交互仍使用通用主控模型');
});

test("work model validation rejects unavailable models, efforts and unknown work before saving", async t=>{
  const {w,p}=await fixture(t);
  const before=structuredClone(p.controller);
  await assert.rejects(w.controller.configure({...config,workModels:{review:{provider:'test',model:'missing'}}}),/模型/);
  await assert.rejects(w.controller.configure({...config,workModels:{replies:{provider:'test',model:'test-model',reasoningEffort:'invalid'}}}),/思考等级/);
  for(const workModels of [{unknown:{provider:'test',model:'test-model'}},{review:{model:'test-model'}},{replies:{provider:'test',model:'test-model',extra:true}}])
    await assert.rejects(projectRoute(w,'controller/configure',false,{...config,workModels}));
  assert.deepEqual(p.controller,before);
});

test("legacy configuration falls back for every work and retains existing work model overrides on old client saves", async t=>{
  const {w,p,host}=await fixture(t);
  const {controllerAssistant}=await import('../src/controller-models.js');
  for(const work of ['messages','review','replies'] as const)assert.equal(controllerAssistant(p,work),p.assistant);
  host.models=async()=>[{provider:'test',id:'test-model',name:'Legacy'},{provider:'other',id:'review',name:'Review'}];
  const workModels={review:{provider:'other',model:'review'}};
  await w.controller.configure({...config,workModels});
  await w.controller.configure({...config,preferences:'旧客户端修改习惯'});
  assert.deepEqual(p.controller!.workModels,workModels);
  p.assistant.reasoningEffort='high';
  const review=controllerAssistant(p,'review');
  assert.equal(review.reasoningEffort,undefined);
  assert.equal(review.workspaceId,p.assistant.workspaceId);
  assert.equal(review.path,p.assistant.path);
});

test("work model changes wait for the current reply generation and verification batch", async t=>{
  const {w,p,host}=await fixture(t);
  host.models=async()=>[{provider:'test',id:'test-model',name:'Old'},{provider:'test',id:'new-reply',name:'New'}];
  const entered=deferred(),release=deferred(),seen:string[]=[];
  w.s.messages.push(reviewMessage('work-model-in-flight'));
  host.control=async(a,json)=>{seen.push(a.model);entered.resolve();await release.promise;return reviewResult(JSON.parse(json));};
  host.verifyReply=async(a)=>{seen.push(a.model);return supportedReply();};
  const work=w.controller.unanswered.run();await entered.promise;
  await w.controller.configure({...config,workModels:{replies:{provider:'test',model:'new-reply'}}});
  assert.equal(p.controller!.workModels,undefined);
  release.resolve();await work;
  assert.deepEqual(seen,['test-model','test-model']);
  host.control=async()=>empty();await w.controller.run('应用下次任务配置');
  assert.equal(p.controller!.workModels!.replies!.model,'new-reply');
  seen.length=0;
  host.control=async(a,json)=>{seen.push(a.model);return reviewResult(JSON.parse(json));};
  w.s.messages.push({...reviewMessage('work-model-next-source'),seq:2});
  await w.controller.unanswered.run();
  assert.deepEqual(seen,['new-reply','new-reply']);
});

test("closure fast review uses the selected lifecycle model and capacity",async t=>{
  const {w,p,host,review,todo}=await closureFixture(t);
  p.controller!.workModels={review:{provider:'review',model:'closure-model'}};
  const seen:string[]=[];
  host.controllerBudget=async(a)=>{seen.push(a.model);return 32000;};
  host.reviewClosure=async(a)=>{seen.push(a.model);return {decision:'close',reason:'本人已确认修复且超过静默期',resolutionSeq:2};};
  await review();
  assert.equal(todo.state,'closed');
  assert.ok(seen.length>=2);
  assert.ok(seen.every(m=>m==='closure-model'));
});

// Rolling scheduling regression scenarios from the 2026-11-12 audit.
test("free message slot admits the third chat before the slow chat finishes", {timeout:5000}, async t => {
  const {w,p,host}=await fixture(t);
  p.controller!.messageConcurrency=2;
  const now=Date.now()-10000;
  for(const [i,id] of ["slow","fast","next"].entries()) {
    w.s.chats.push({...w.s.chats[0]!,id,name:id});
    w.s.messages.push({...message(id,id),time:now-i*1000});
  }
  const release=deferred(),entered=deferred();
  const calls:string[]=[];
  let active=0,peak=0;
  host.control=async(_a,prompt)=>{
    const input=JSON.parse(prompt),id=input.newMessages[0].id;
    calls.push(id);active++;peak=Math.max(peak,active);
    if(calls.includes("slow")&&calls.includes("fast"))entered.resolve();
    try {if(id==="slow")await release.promise;return empty();}
    finally {active--;}
  };
  const task=w.controller.drain();
  try {
    await entered.promise;
    for(let n=0;n<100&&!w.s.triaged.includes("fast");n++)await new Promise(r=>setTimeout(r,5));
    assert.ok(w.s.triaged.includes("fast"),"fast chat must have published its result");
    await waitForScheduling(()=>calls.includes("next"));
    assert.ok(calls.includes("next"),"BUG: the third independent chat waits for the slow chat, although one of two message slots is free");
  } finally {release.resolve();await task;}
});

const addSchedulingTodo=(w:Workbench,p:WorkProject,id:string)=>{
  const todo=addLifecycleTodo(w,p,id);todo.chatId=id;
  w.s.messages.find(m=>m.id===todo.messageIds[0])!.chatId=id;
  w.s.chats.push({...w.s.chats[0]!,id,name:id});return todo;
};
test("review pool refills within its captured batch",{timeout:5000},async t=>{
  const {w,p,host}=await fixture(t);p.controller!.reviewConcurrency=2;
  const todos=["slow","fast","next"].map(id=>addSchedulingTodo(w,p,id));
  const state=reconcileLifecycle(w.s,p,()=>false);todos.forEach((todo,i)=>state.pending[todo.id]!.nextAttemptAt=i);
  const entered=deferred(),release=deferred(),third=deferred();const calls:string[]=[];
  host.control=async(_a,json)=>{const input=JSON.parse(json),id=input.event.todoId;calls.push(id);
    if(calls.includes("slow")&&calls.includes("fast"))entered.resolve();
    if(id==="slow")await release.promise;if(id==="next")third.resolve();return lifecycleResult(input);
  };
  const task=w.controller.drain();
  try{await entered.promise;await Promise.race([third.promise,new Promise((_,reject)=>setTimeout(()=>reject(Error("no refill")),300))]);

    assert.ok(!todos[0]!.review);assert.ok(todos[1]!.review);
  }finally{release.resolve();await task;}
});
test("new review arriving after batch capture refills a free slot",{timeout:5000},async t=>{
  const {w,p,host}=await fixture(t);p.controller!.reviewConcurrency=2;
  const todos=["slow","fast"].map(id=>addSchedulingTodo(w,p,id));
  const state=reconcileLifecycle(w.s,p,()=>false);todos.forEach((todo,i)=>state.pending[todo.id]!.nextAttemptAt=i);
  const entered=deferred(),release=deferred(),releaseFast=deferred();const calls:string[]=[];
  host.control=async(_a,json)=>{const input=JSON.parse(json),id=input.event.todoId;calls.push(id);
    if(calls.includes("slow")&&calls.includes("fast"))entered.resolve();
    if(id==="slow")await release.promise;if(id==="fast")await releaseFast.promise;return lifecycleResult(input);
  };
  const task=w.controller.drain();
  try{await entered.promise;const next=addSchedulingTodo(w,p,"arrived-later");reconcileLifecycle(w.s,p,()=>false);releaseFast.resolve();
    for(let n=0;n<100&&!todos[1]!.review;n++)await new Promise(r=>setTimeout(r,5));
    assert.ok(todos[1]!.review);void w.controller.drain();await waitForScheduling(()=>calls.includes(next.id));

    assert.ok(calls.includes(next.id),"new ordinary review waits for the old batch's slow tail");
  }finally{release.resolve();releaseFast.resolve();await task;}
});
test("recommendation pool refills beyond eight entries without waiting for a slow tail",{timeout:5000},async t=>{
  const {w,p,host}=await fixture(t);p.controller!.replyConcurrency=2;
  const now=Date.now()-10000;
  for(let i=0;i<10;i++){const id=i===0?"slow":"reply-"+i;w.s.chats.push({...w.s.chats[0]!,id,name:id});w.s.messages.push({...message(id,id),time:now-i*1000});}
  const release=deferred(),entered=deferred();const calls:string[]=[];
  host.control=async(_a,json)=>{const input=JSON.parse(json),id=input.newMessages[0].id;calls.push(id);if(calls.length===8)entered.resolve();
    if(id==="slow")await release.promise;
    return {...empty(),replyReview:[{messageIds:[id],text:"",confidence:1,reason:"合成场景无需答复",claims:[]}]};
  };
  const task=w.controller.unanswered.run();
  try{await entered.promise;await waitForScheduling(()=>calls.length===10&&w.controller.unanswered.activity.running.length===1);
    assert.equal(calls.length,10,"recommendations must refill beyond eight entries while slow remains active");assert.equal(w.controller.unanswered.activity.running.length,1);assert.equal(w.controller.unanswered.activity.waiting,0);
  }finally{release.resolve();await task;}
});

test("review pool admits the ninth ready event while the first remains slow",{timeout:5000},async t=>{
  const {w,p,host}=await fixture(t);p.controller!.reviewConcurrency=2;
  const todos=Array.from({length:9},(_,i)=>addSchedulingTodo(w,p,i===0?"slow":"todo-"+i));
  const state=reconcileLifecycle(w.s,p,()=>false);todos.forEach((todo,i)=>state.pending[todo.id]!.nextAttemptAt=i);
  const entered=deferred(),release=deferred();const calls:string[]=[];
  host.control=async(_a,json)=>{const input=JSON.parse(json),id=input.event.todoId;calls.push(id);if(calls.length===8)entered.resolve();if(id==="slow")await release.promise;return lifecycleResult(input);};
  const task=w.controller.drain();
  try{await entered.promise;for(let n=0;n<100&&!todos[7]!.review;n++)await new Promise(r=>setTimeout(r,5));
    await waitForScheduling(()=>!!todos[8]!.review);
    assert.equal(calls.length,9,"ninth ready event must not wait for the first eight to settle");assert.equal(todos.filter(t=>t.review).length,8);
  }finally{release.resolve();await task;}
});
test("slow message synchronization releases the shared state mutation queue",{timeout:5000},async t=>{
  const {w,cli}=await fixture(t);const entered=deferred(),release=deferred();let committed=false;
  cli.call=async args=>{if(args[0]==="im"&&args[1]==="chat-list"){entered.resolve();await release.promise;}return {data:[]};};
  const task=w.sync();await entered.promise;
  const mutation=w.serial(async()=>{committed=true;});
  try{await waitForScheduling(()=>committed);assert.equal(committed,true,"network sync must not hold the mutation queue");}
  finally{release.resolve();await task;await mutation;}assert.ok(committed);
});
test("worker startup overlaps different projects within worker capacity",{timeout:5000},async t=>{
  const {w,p,local,host}=await fixture(t);p.controller!.historyImportedAt=0;p.controller!.maxWorkers=3;
  const other=structuredClone(local);other.id=randomUUID();other.target={kind:"local",workspaceId:"second",path:"/example/second",name:"第二项目"};w.s.projects.push(other);
  host.projects=async()=>[{id:"local",path:"/example/test",name:"本地测试"},{id:"second",path:"/example/second",name:"第二项目"}];
  for(const [i,target]of [local,other].entries()){const todo=addSchedulingTodo(w,p,"worker-"+i);todo.projectMatches=[{projectId:target.id,score:1,reason:"合成场景明确项目",messageIds:todo.messageIds}];}
  const release=deferred(),entered=deferred();const calls:string[]=[];
  host.start=async(target,_a,_prompt,_r,created)=>{if(target.kind!=="local")throw Error("local expected");calls.push(target.workspaceId);if(calls.length===1){entered.resolve();await release.promise;}const id=randomUUID();await created(id);return id;};
  const task=w.controller.advance();
  try{await entered.promise;await waitForScheduling(()=>calls.length===2);assert.equal(calls.length,2,"second project startup must overlap the first");}
  finally{release.resolve();await task;}assert.equal(calls.length,2);
});
test("catalog assessment refills a batch slot before the slow batch finishes",{timeout:5000},async t=>{
  const {assessCatalogBatch}=await import("../src/controller-project-catalog.js");
  const {w,p,local,host}=await fixture(t);
  local.profile={summary:"本地职责",fingerprint:"fixture",sources:["README.md"],available:true,updatedAt:Date.now()+1000,understanding:{summary:"测试",responsibilities:["测试"],keywords:["测试"]}};
  const todos=Array.from({length:9},(_,i)=>addSchedulingTodo(w,p,"catalog-"+i));
  const release=deferred(),entered=deferred();const calls:string[][]=[];
  host.assessProjectCatalog=async(_a,input)=>{calls.push(input.todos.map(row=>row.todoId));if(calls.length===1)await release.promise;else entered.resolve();return {reviews:input.todos.map(row=>({todoId:row.todoId,matches:[]}))};};
  const task=assessCatalogBatch(w,p,w.controllerSignal);
  try{await entered.promise;for(let n=0;n<100&&!todos[7]!.catalogReview;n++)await new Promise(r=>setTimeout(r,5));
    await waitForScheduling(()=>!!todos[8]!.catalogReview);
    assert.equal(calls.length,3,"catalog must refill the completed batch slot");assert.equal(todos.filter(t=>t.catalogReview).length,5);assert.ok(todos[8]!.catalogReview);
  }finally{release.resolve();await task;}
});

async function waitForScheduling(ready: () => boolean) {
  for (let n = 0; n < 100 && !ready(); n++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(ready(), "independent ready work did not occupy the free slot");
}

for (const lane of ["messages", "review", "replies"] as const) test(`a lone slow ${lane} task does not hide an idle slot from later arrivals`, {timeout:5000}, async t => {
  const {w,p,host}=await fixture(t);
  p.controller!.messageConcurrency=2;p.controller!.reviewConcurrency=2;p.controller!.replyConcurrency=2;
  const add=(id:string)=>{
    if(lane==="review")return addSchedulingTodo(w,p,id);
    w.s.chats.push({...w.s.chats[0]!,id,name:id});w.s.messages.push({...message(id,id),time:Date.now()-10000});
  };
  add("lone-slow");const entered=deferred(),release=deferred();const seen:string[]=[];
  host.control=async(_a,json)=>{
    const input=JSON.parse(json),id=lane==="review"?input.event.todoId:input.newMessages[0].id;seen.push(id);
    if(id==="lone-slow"){entered.resolve();await release.promise;}
    return lane==="review"?lifecycleResult(input):lane==="replies"?{...empty(),replyReview:[{messageIds:[id],reason:"无须回复",confidence:1}]}:empty();
  };
  const run=()=>lane==="replies"?w.controller.unanswered.run():w.controller.drain();
  const first=run();await entered.promise;add("late-independent");const second=run();
  try{await waitForScheduling(()=>seen.includes("late-independent"));assert.equal(seen.filter(id=>id==="lone-slow").length,1);}
  finally{release.resolve();await Promise.all([first,second]);}
});

test("committed message work releases model capacity before slow postprocessing",{timeout:5000},async t=>{
  const {w,p,host}=await fixture(t);p.controller!.messageConcurrency=1;
  const release=deferred(),seen:string[]=[];let postprocessing=0;
  w.controller.advance=async()=>{postprocessing++;await release.promise;};
  for(let i=0;i<4;i++){const id="postprocess-"+i;w.s.chats.push({...w.s.chats[0]!,id});w.s.messages.push({...message(id,id),time:Date.now()-10000-i});}
  host.control=async(_a,json)=>{seen.push(JSON.parse(json).newMessages[0].id);return empty();};
  const work=w.controller.drain();
  try{await waitForScheduling(()=>postprocessing===4);assert.equal(w.s.triaged.length,4);assert.equal(seen.length,4);assert.equal(w.controller.currentActivities.filter(a=>a.kind==="messages").length,0);}
  finally{release.resolve();await work;}
});

test("sync responses cannot restore data after logout while the network is pending",{timeout:5000},async t=>{
  const {w,cli}=await fixture(t);const entered=deferred(),release=deferred();
  cli.call=async args=>{if(args[1]==="chat-list"){entered.resolve();await release.promise;return {data:[{chatNo:"stale-chat",chatType:"GROUP",lastChatTime:Date.now()}]};}return {data:[]};};
  const before=w.s.chats.map(c=>c.id),work=w.sync();await entered.promise;
  try{await w.logout();assert.equal(w.s.account,undefined);}
  finally{release.resolve();await work;}
  assert.equal(w.s.account,undefined);assert.deepEqual(w.s.chats.map(c=>c.id),before);assert.equal(w.s.messages.length,0);
});

test("a pending automatic send releases the mutation queue and cannot be sent twice",{timeout:5000},async t=>{
  const {w,host,cli}=await fixture(t);w.s.messages.push(reviewMessage("slow-send"));
  host.control=async(_a,json)=>reviewResult(JSON.parse(json),1);host.verifyReply=async()=>supportedReply();
  const entered=deferred(),release=deferred();let sends=0,written=false;
  cli.call=async args=>{if(args[1]==="send"){sends++;entered.resolve();await release.promise;}return {errcode:0};};
  const work=w.controller.unanswered.run();await entered.promise;
  try{await w.serial(async()=>{written=true;});assert.ok(written);await w.flushAutomaticReplies();assert.equal(sends,1);}
  finally{release.resolve();await work;}
  assert.equal(w.s.replies.filter(r=>r.state==="sent").length,1);
});

test("project descriptions refill two slots while another description is slow",{timeout:5000},async t=>{
  const {refreshProjectProfiles}=await import("../src/controller-progression.js");
  const {w,p,host,local,root}=await fixture(t);const projects=[local,structuredClone(local),structuredClone(local)];
  for(const [i,p]of projects.entries()){
    if(i){p.id=randomUUID();w.s.projects.push(p);}const path=join(root,"profile-"+i);await mkdir(path);await writeFile(join(path,"README.md"),"负责测试 "+i);
    p.target={kind:"local",workspaceId:"profile-"+i,path,name:"项目"+i};
  }
  host.projects=async()=>projects.map(p=>({id:p.target.kind==="local"?p.target.workspaceId:"",path:p.target.kind==="local"?p.target.path:"",name:p.name}));
  const release=deferred(),seen:string[]=[];
  host.describeProject=async(_a,description)=>{seen.push(description);if(description.includes("profile-0"))await release.promise;return {summary:"测试",responsibilities:["测试"],keywords:["测试"]};};
  addLifecycleTodo(w,p,"profile-routing");let scored=false;
  host.assessProjectCatalog=async(_a,input)=>{scored=true;return {reviews:input.todos.map(t=>({todoId:t.todoId,matches:[]}))};};
  const work=w.controller.refreshCatalog();
  try{await waitForScheduling(()=>seen.length===3&&scored);assert.ok(!projects[0]!.profile?.understanding);assert.ok(projects[1]!.profile?.understanding);}
  finally{release.resolve();await work;}
});

test("a slow owner model cannot hold publication of an independent message",{timeout:5000},async t=>{
  const {w,host}=await fixture(t);const entered=deferred(),release=deferred();
  host.control=async(_a,json)=>{const input=JSON.parse(json);if(input.mode!=="message-turn"){entered.resolve();await release.promise;}return empty();};
  const owner=w.controller.run("请记录这条本人说明");await entered.promise;
  w.s.messages.push({...message("independent-publish"),time:Date.now()-10000});const messages=w.controller.drain();
  try{await waitForScheduling(()=>w.s.triaged.includes("independent-publish"));}
  finally{release.resolve();await Promise.all([owner,messages]);}
});

test("an active catalog scan accepts newly ready work into its unused slot",{timeout:5000},async t=>{
  const {refreshProjectProfiles}=await import("../src/controller-progression.js");
  const {w,p,host,local,root}=await fixture(t);
  local.target={kind:"local",workspaceId:"local",path:root,name:"本地测试"};
  host.projects=async()=>[{id:"local",path:root,name:"本地测试"}];await writeFile(join(root,"README.md"),"负责测试");
  await refreshProjectProfiles(w);local.profile!.understanding={summary:"测试",responsibilities:["测试"],keywords:["测试"]};
  addLifecycleTodo(w,p,"catalog-slow");const release=deferred(),entered=deferred(),seen:string[]=[];
  host.assessProjectCatalog=async(_a,input)=>{seen.push(...input.todos.map(t=>t.todoId));if(input.todos.some(t=>t.todoId==="catalog-slow")){entered.resolve();await release.promise;}return {reviews:input.todos.map(t=>({todoId:t.todoId,matches:[]}))};};
  const work=w.controller.refreshCatalog();await entered.promise;addLifecycleTodo(w,p,"catalog-late");void w.controller.refreshCatalog();
  try{await waitForScheduling(()=>seen.includes("catalog-late"));assert.equal(seen.filter(id=>id==="catalog-slow").length,1);}
  finally{release.resolve();await work;}
});

test("concurrent worker preparations reserve the configured capacity once",{timeout:5000},async t=>{
  const {w,p,host,local}=await fixture(t);p.controller!.maxWorkers=2;p.controller!.historyImportedAt=0;
  const projects=[local,structuredClone(local),structuredClone(local)];
  for(const [i,project]of projects.entries()){
    if(i){project.id=randomUUID();w.s.projects.push(project);}project.target={kind:"local",workspaceId:"capacity-"+i,path:"/capacity/"+i,name:"容量项目"};
    const todo=addSchedulingTodo(w,p,"capacity-todo-"+i);todo.projectMatches=[{projectId:project.id,score:1,reason:"明确项目",messageIds:todo.messageIds}];
  }
  host.projects=async()=>projects.map(p=>({id:p.target.kind==="local"?p.target.workspaceId:"",path:p.target.kind==="local"?p.target.path:"",name:p.name}));
  const release=deferred();let starts=0;
  host.start=async(_t,_a,_p,_r,created)=>{starts++;await release.promise;const id=randomUUID();await created(id);return id;};
  const one=w.controller.advance(),two=w.controller.advance();
  try{await waitForScheduling(()=>starts===2);assert.equal(w.s.runs.length,2);assert.equal(w.s.todos.filter(t=>t.state==="pending").length,1);}
  finally{release.resolve();await Promise.all([one,two]);}
  assert.equal(starts,2);
});

test("startup focus fills a second configured review slot while the focused model is slow",{timeout:5000},async t=>{
  const {w,p,host}=await fixture(t);p.controller!.reviewConcurrency=2;
  const focused=addSchedulingTodo(w,p,"startup-slow"),other=addSchedulingTodo(w,p,"startup-free-slot");
  contextState(p).todoPriority=[focused.id];const entered=deferred(),release=deferred(),seen:string[]=[];
  host.control=async(_a,json)=>{const input=JSON.parse(json);if(!input.event)return empty();seen.push(input.event.todoId);if(input.event.todoId===focused.id){entered.resolve();await release.promise;}return lifecycleResult(input);};
  const work=w.controller.initialize();await entered.promise;
  try{await waitForScheduling(()=>!!other.review);assert.ok(!focused.review);assert.equal(seen.filter(id=>id===focused.id).length,1);}
  finally{release.resolve();await work;}
});

test('due failed message refills beside a slow chat without ending the drain', {timeout:5000}, async t=>{
  const {w,p,host}=await fixture(t);p.controller!.messageConcurrency=2;
  let now=Date.now();t.mock.method(Date,'now',()=>now);
  for(const [i,id]of ['retry-slow','retry-due'].entries()){
    w.s.chats.push({...w.s.chats[0]!,id,name:id});w.s.messages.push({...message(id,id),time:now-10000-i*1000});
  }
  const release=deferred(),calls:string[]=[];
  host.control=async(_a,json)=>{const id=JSON.parse(json).newMessages[0].id;calls.push(id);
    if(id==='retry-slow')await release.promise;
    if(id==='retry-due'&&calls.filter(x=>x===id).length===1)throw Error('temporary transport failure');
    return empty();
  };
  const work=w.controller.drain();
  try{
    await waitForScheduling(()=>!!contextState(p).messageRetries?.['retry-due']);
    const retry=contextState(p).messageRetries!['retry-due']!;
    void w.controller.drain();await new Promise(r=>setImmediate(r));
    assert.equal(calls.filter(x=>x==='retry-due').length,1,'retry must respect its backoff');
    now=retry.nextAttemptAt+1;void w.controller.drain();
    await waitForScheduling(()=>w.s.triaged.includes('retry-due'));
    assert.ok(!w.s.triaged.includes('retry-slow'));
    assert.equal(calls.filter(x=>x==='retry-due').length,2);
  }finally{release.resolve();await work;}
});

test('due failed review refills beside a slow review in the same drain', {timeout:5000},async t=>{
 const {w,p,host}=await fixture(t);p.controller!.reviewConcurrency=2;
 let now=Date.now();t.mock.method(Date,'now',()=>now);
 const [slow,retry]=['review-retry-slow','review-retry-due'].map(id=>addSchedulingTodo(w,p,id));
 const state=reconcileLifecycle(w.s,p,()=>false);state.pending[slow!.id]!.nextAttemptAt=0;state.pending[retry!.id]!.nextAttemptAt=1;
 const release=deferred(),calls:string[]=[];
 host.control=async(_a,json)=>{const input=JSON.parse(json),id=input.event.todoId;calls.push(id);
  if(id===slow!.id)await release.promise;
  if(id===retry!.id&&calls.filter(x=>x===id).length===1)throw Error('temporary review transport failure');
  return lifecycleResult(input);
 };
 const work=w.controller.drain();
 try{await waitForScheduling(()=>state.pending[retry!.id]!.attempts===1);
  void w.controller.drain();await new Promise(r=>setImmediate(r));assert.equal(calls.filter(x=>x===retry!.id).length,1);
  now=state.pending[retry!.id]!.nextAttemptAt+1;void w.controller.drain();
  await waitForScheduling(()=>!!retry!.review);assert.ok(!slow!.review);
  assert.equal(calls.filter(x=>x===retry!.id).length,2);
 }finally{release.resolve();await work;}
});

test('due failed recommendation refills while another recommendation is slow', {timeout:5000},async t=>{
 const {w,p,host}=await fixture(t);p.controller!.replyConcurrency=2;
 let now=Date.now();t.mock.method(Date,'now',()=>now);
 for(const [i,id]of ['reply-retry-slow','reply-retry-due'].entries()){
  w.s.chats.push({...w.s.chats[0]!,id,name:id});w.s.messages.push({...message(id,id),time:now-10000-i*1000});
 }
 const release=deferred(),calls:string[]=[];
 host.control=async(_a,json)=>{const input=JSON.parse(json),id=input.newMessages[0].id;calls.push(id);
  if(id==='reply-retry-slow')await release.promise;
  if(id==='reply-retry-due'&&calls.filter(x=>x===id).length===1)throw Error('temporary reply transport failure');
  return {...empty(),replyReview:[{messageIds:[id],reason:'本轮无需回复',confidence:1}]};
 };
 const work=w.controller.unanswered.run();
 try{await waitForScheduling(()=>!!p.controller!.replyReview?.checked['reply-retry-due']?.retryAt);
  void w.controller.unanswered.run();await new Promise(r=>setImmediate(r));assert.equal(calls.filter(x=>x==='reply-retry-due').length,1);
  now=p.controller!.replyReview!.checked['reply-retry-due']!.retryAt!+1;void w.controller.unanswered.run();
  await waitForScheduling(()=>calls.filter(x=>x==='reply-retry-due').length===2);
  assert.equal(w.controller.unanswered.activity.running.some(a=>a.messageId==='reply-retry-slow'),true);
 }finally{release.resolve();await work;}
});

test('retry deadline wakes a free message slot without a new poll', {timeout:5000},async t=>{
 const {w,p,host}=await fixture(t);p.controller!.messageConcurrency=2;
 for(const [i,id]of ['timer-slow','timer-retry'].entries()){
  w.s.chats.push({...w.s.chats[0]!,id,name:id});w.s.messages.push({...message(id,id),time:Date.now()-10000-i*1000});
 }
 const release=deferred(),calls:string[]=[];
 host.control=async(_a,json)=>{const id=JSON.parse(json).newMessages[0].id;calls.push(id);if(id==='timer-slow')await release.promise;
  if(id==='timer-retry'&&calls.filter(x=>x===id).length===1)throw Error('temporary timer failure');return empty();};
 const realDelay=(await import('node:timers/promises')).setTimeout;
 t.mock.timers.enable({apis:['setTimeout','Date'],now:Date.now()});
 const work=w.controller.drain();
 const until=async(ready:()=>boolean)=>{for(let n=0;n<300&&!ready();n++)await realDelay(2);assert.ok(ready());};
 try{await until(()=>!!contextState(p).messageRetries?.['timer-retry']);await realDelay(10);assert.equal(calls.filter(x=>x==='timer-retry').length,1);
  t.mock.timers.tick(29999);await realDelay(10);assert.equal(calls.filter(x=>x==='timer-retry').length,1);
  t.mock.timers.tick(1);await until(()=>calls.filter(x=>x==='timer-retry').length===2);
 }finally{release.resolve();t.mock.timers.reset();await work;}
});

test('recommendation deadline releases unresponsive history and rejects its late evidence', {timeout:5000},async t=>{
 const {w,p,host}=await fixture(t);p.controller!.replyConcurrency=1;
 const now=Date.now()-10000;for(const [i,id]of ['history-timeout','history-next'].entries()){
  w.s.chats.push({...w.s.chats[0]!,id,name:id});w.s.messages.push({...message(id,id),time:now-i*1000});
 }
 const release=deferred(),entered=deferred();let deadline:AbortController|undefined;const realTimeout=AbortSignal.timeout.bind(AbortSignal);
 t.mock.method(AbortSignal,'timeout',(ms:number)=>{if(ms!==180000)return realTimeout(ms);const c=new AbortController();deadline??=c;return c.signal;});
 const calls:string[]=[];w.history=async chat=>{if(chat==='history-timeout'){entered.resolve();await release.promise;return[{...message('late-history',chat),time:now}];}return[];};
 host.control=async(_a,json)=>{const input=JSON.parse(json),id=input.newMessages[0].id;calls.push(id);return{...empty(),replyReview:[{messageIds:[id],reason:'无需回复',confidence:1}]};};
 const work=w.controller.unanswered.run();
 try{await entered.promise;deadline!.abort(new DOMException('fixture deadline','TimeoutError'));
  await waitForScheduling(()=>calls.includes('history-next'));
  assert.ok(!w.s.messages.some(m=>m.id==='late-history'));
  assert.ok(p.controller!.replyReview!.checked['history-timeout']!.retryAt);
 }finally{release.resolve();await work;}
 await new Promise(r=>setImmediate(r));assert.ok(!w.s.messages.some(m=>m.id==='late-history'));
});

test('message retrieval deadline releases unresponsive context before the next chat', {timeout:5000},async t=>{
 const {w,p,host}=await fixture(t);p.controller!.messageConcurrency=1;
 const now=Date.now()-10000;for(const [i,id]of ['context-timeout','context-next'].entries()){
  w.s.chats.push({...w.s.chats[0]!,id,name:id});w.s.messages.push({...message(id,id),time:now-i*1000});
 }
 const release=deferred(),entered=deferred();let deadline:AbortController|undefined;const realTimeout=AbortSignal.timeout.bind(AbortSignal);
 t.mock.method(AbortSignal,'timeout',(ms:number)=>{if(ms!==30*60000)return realTimeout(ms);const c=new AbortController();deadline??=c;return c.signal;});
 w.history=async chat=>{if(chat==='context-timeout'){entered.resolve();await release.promise;return[{...message('late-context',chat),time:now}];}return[];};
 host.control=async(_a,json)=>{const input=JSON.parse(json),id=input.newMessages[0].id;return id==='context-timeout'?{...empty(),contextRequests:[{kind:'around',messageId:id,before:1,after:1}]}:empty();};
 const work=w.controller.drain();
 try{await entered.promise;deadline!.abort(new DOMException('fixture deadline','TimeoutError'));
  await waitForScheduling(()=>w.s.triaged.includes('context-next'));assert.ok(!w.s.triaged.includes('context-timeout'));
  assert.equal(w.controller.backgroundActivity!.cancellationPending,true);
 }finally{release.resolve();await work;}
 await new Promise(r=>setImmediate(r));assert.ok(!w.s.messages.some(m=>m.id==='late-context'));
});

test('deadline and cancellation cleanup failures retain timed retries instead of evidence freezes',async()=>{
 const {evidenceRetry}=await import('../src/controller-retries.js');
 for(const text of ['主控回合取证超过 30 分钟，入口保留待处理','前次请求取消仍在收尾，稍后自动重试']){
  let retry:ReturnType<typeof evidenceRetry>|undefined;
  for(let n=0;n<4;n++)retry=evidenceRetry(Error(text),retry,'same-evidence',300000);
  assert.equal(retry!.failureKind,'transient');assert.equal(retry!.blocked,false);
 }
 assert.equal(evidenceRetry(Error('本人提醒超出原事项：业务标题包含超时案例'),undefined,'same',300000).failureKind,'evidence');
});

for(const lane of ['review','replies']as const)test(`retry deadline wakes ${lane} without a new poll`,{timeout:5000},async t=>{
 const {w,p,host}=await fixture(t);p.controller!.reviewConcurrency=2;p.controller!.replyConcurrency=2;
 const slow='wake-slow',retry='wake-retry',now=Date.now();
 if(lane==='review'){[slow,retry].forEach(id=>addSchedulingTodo(w,p,id));const pending=reconcileLifecycle(w.s,p,()=>false).pending;pending[slow]!.nextAttemptAt=0;pending[retry]!.nextAttemptAt=1;}
 else for(const [i,id]of [slow,retry].entries()){w.s.chats.push({...w.s.chats[0]!,id,name:id});w.s.messages.push({...message(id,id),time:now-10000-i*1000});}
 const release=deferred(),calls:string[]=[];
 host.control=async(_a,json)=>{const input=JSON.parse(json),id=lane==='review'?input.event.todoId:input.newMessages[0].id;calls.push(id);if(id===slow)await release.promise;
  if(id===retry&&calls.filter(x=>x===retry).length===1)throw Error('temporary wake failure');
  return lane==='review'?lifecycleResult(input):{...empty(),replyReview:[{messageIds:[id],reason:'无需答复',confidence:1}]};};
 const realDelay=(await import('node:timers/promises')).setTimeout;t.mock.timers.enable({apis:['setTimeout','Date'],now});
 const work=lane==='review'?w.controller.drain():w.controller.unanswered.run();
 const failed=()=>lane==='review'?contextState(p).lifecycle?.pending[retry]?.attempts===1:!!p.controller!.replyReview?.checked[retry]?.retryAt;
 const until=async(ready:()=>boolean)=>{for(let n=0;n<300&&!ready();n++)await realDelay(2);assert.ok(ready());};
 try{await until(failed);await realDelay(10);t.mock.timers.tick((lane==='review'?30000:60000)-1);await realDelay(10);assert.equal(calls.filter(x=>x===retry).length,1);
  t.mock.timers.tick(1);await until(()=>calls.filter(x=>x===retry).length===2);
 }finally{release.resolve();t.mock.timers.reset();await work;}
});

for(const lane of ['messages','review','replies']as const)test(`an idle ${lane} lane wakes its due retry without another lane or poll`,{timeout:5000},async t=>{
 const {w,p,host}=await fixture(t);const id='only-retry',now=Date.now();
 if(lane==='review')addSchedulingTodo(w,p,id);
 else{w.s.chats.push({...w.s.chats[0]!,id,name:id});w.s.messages.push({...message(id,id),time:now-10000});}
 let calls=0;host.control=async(_a,json)=>{const input=JSON.parse(json);calls++;if(calls===1)throw Error('temporary idle failure');return lane==='review'?lifecycleResult(input):lane==='replies'?{...empty(),replyReview:[{messageIds:[id],reason:'无需答复',confidence:1}]}:empty();};
 const realDelay=(await import('node:timers/promises')).setTimeout;t.mock.timers.enable({apis:['setTimeout','Date'],now});
 const work=lane==='replies'?w.controller.unanswered.run():w.controller.drain();
 try{await work;assert.equal(calls,1);
  t.mock.timers.tick((lane==='replies'?60000:30000)-1);await realDelay(10);assert.equal(calls,1);
  t.mock.timers.tick(1);for(let n=0;n<300&&calls<2;n++)await realDelay(2);assert.equal(calls,2,'idle retry must not depend on another completion or supervision');
 }finally{t.mock.timers.reset();}
});

for(const lane of ['messages','review','replies']as const)test(`idle ${lane} retry timer preserves pause and resumes once`,{timeout:5000},async t=>{
 const {w,p,host}=await fixture(t);const id='paused-retry',now=Date.now();
 if(lane==='review')addSchedulingTodo(w,p,id);else{w.s.chats.push({...w.s.chats[0]!,id,name:id});w.s.messages.push({...message(id,id),time:now-10000});}
 let calls=0;host.control=async(_a,json)=>{const input=JSON.parse(json);calls++;if(calls===1)throw Error('temporary pause failure');return lane==='review'?lifecycleResult(input):lane==='replies'?{...empty(),replyReview:[{messageIds:[id],reason:'无需答复',confidence:1}]}:empty();};
 const realDelay=(await import('node:timers/promises')).setTimeout;t.mock.timers.enable({apis:['setTimeout','Date'],now});
 const run=()=>lane==='replies'?w.controller.unanswered.run():w.controller.drain();
 try{await run();w.s.paused=true;t.mock.timers.tick(60000);await realDelay(10);assert.equal(calls,1);
  w.s.paused=false;await run();assert.equal(calls,2);t.mock.timers.tick(60000);await realDelay(10);assert.equal(calls,2);
 }finally{t.mock.timers.reset();}
});

for (const mode of ["explicit","candidate","stale-citation","tail"]) test(`lifecycle reads older develop merges and closes the original todo with persisted evidence; mode=${mode}`,async t=>{
  const candidateAsDiff=mode!=="explicit";
  const {w,p,local,host,root,starts}=await fixture(t);
  const repo=join(root,"repo"),bin=join(root,"bin");await mkdir(repo);await mkdir(bin);
  execFileSync("git",["init","-q"],{cwd:repo});execFileSync("git",["remote","add","origin","git@example.test:team/repo.git"],{cwd:repo});
  local.target={kind:"local",workspaceId:"local",path:repo,name:"本地测试"};
  host.projects=async()=>[{id:"local",name:"本地测试",path:repo}];
  const oldPath=process.env.PATH;process.env.PATH=bin+delimiter+oldPath;t.after(()=>{process.env.PATH=oldPath;});
  const sha="a".repeat(40),head="b".repeat(40),candidateId="gitlab-merge:https://example.test/team/repo/-/merge_requests/1";
  const row={iid:1,web_url:candidateId.slice(13),state:"merged",title:"修复重连",source_branch:"human/reconnect",target_branch:"develop",source_project_id:1,target_project_id:1,merge_commit_sha:sha,merged_at:"2026-11-13T00:00:00Z"};
  const rows={
    ["/merge_requests?scope=all&state=merged&target_branch=develop&order_by=updated_at&sort=desc&per_page=50&page=2&search="+encodeURIComponent("重连")]: [row],
  };
  await writeNodeCli(bin,"glab",`#!/usr/bin/env node
const endpoint=process.argv[5].slice('projects/team%2Frepo'.length);
const rows=${JSON.stringify(rows)};
rows['/merge_requests/1']=${JSON.stringify(row)};
rows['/repository/branches/develop']={name:'develop',commit:{id:'${head}'}};
rows['/repository/merge_base?refs%5B%5D=${sha}&refs%5B%5D=${head}']={id:'${sha}'};
rows['/repository/commits/${sha}/diff?per_page=12']=[{new_path:'src/reconnect.ts',diff:'+reconnect()'}];
if(!rows[endpoint]){process.stderr.write('HTTP 404');process.exit(1);}process.stdout.write(JSON.stringify(rows[endpoint]));
`);
  const todo=addLifecycleTodo(w,p,"merge-completed");todo.projectId=local.id;todo.target=structuredClone(local.target);todo.acceptance=["重连恢复"];w.s.lastSync=Date.now();
  local.activity={checkedAt:Date.now(),version:"observed",unavailable:[],sources:{mergeCandidates:[]}};
  if(mode==="tail")for(let i=0;i<30;i++)w.s.messages.push({...message("closure-tail-"+i),seq:i+2});
  let calls=0;
  host.control=async(_a,json)=>{
    const input=JSON.parse(json);calls++;
    if(!input.retrieval.responses.some((r:any)=>r.request.kind==="mergeHistory"))return {...empty(),contextRequests:[{kind:"mergeHistory",projectId:local.id,query:"重连",offset:50}]};
    if(!input.mergeDiffs.length && !candidateAsDiff)return {...empty(),contextRequests:[{kind:"mergeDiff",projectId:local.id,candidateId}]};
    const loaded=input.mergeDiffs[0];if(loaded)assert.equal(loaded.developMerge.targetHead,head);
    const diff=!loaded || mode==="stale-citation" && !input.validationFeedback.length ? {id:candidateId} : loaded;
    if(mode==="tail" && loaded)assert.equal(input.history.length,31);
    const r=lifecycleResult(input);r.lifecycleReview!.needsAttention=false;r.lifecycleReview!.nextStep="已关闭";
    for(const aspect of ["projects","execution","conflicts"] as const)r.coverage![aspect]={status:"checked",reason:"逐项核对已合入实现和原需求，无剩余义务",sourceIds:[diff.id,todo.id]};
    r.todoTransitions=[{todoId:todo.id,kind:"close",reason:"重连修复已合入 develop，原验收条件全部完成",messageIds:[todo.messageIds[0]!],projectMerge:{diffId:diff.id,criteria:[{text:"重连恢复",reason:"变更实现重连",sourceIds:[diff.id]}]}}];
    return r;
  };
  const event=reconcileLifecycle(w.s,p,()=>false).pending[todo.id]!;
  event.closureChecked={at:Date.now(),reason:"聊天中没有本人解决回复"};
  await w.controller.run(undefined,undefined,undefined,event);
  assert.equal(calls,mode==="stale-citation"?4:3);assert.equal(todo.state,"closed");assert.equal(starts.length,0);
  const copy=new Store(root);await copy.load();assert.equal(copy.state.todos[0]!.closure?.projectMerge?.criteria[0]?.text,"重连恢复");
  reconcileLifecycle(w.s,p,()=>false,Date.now()+86400000);assert.equal(nextLifecycleEvent(p),undefined);
});

for(const lifecycle of [false,true])test(`legacy blocked round deadline resumes once without erasing attempts: lifecycle=${lifecycle}`,async()=>{
 const {resumeRecoverableRetry}=await import('../src/controller-retries.js');
 const retry={attempts:12,sameVersionAttempts:3,blocked:true,failureKind:'evidence' as const,error:'主控回合取证超过 30 分钟，入口保留待处理',nextAttemptAt:999999,recoveryVersion:'decision-evidence-v11'};
 assert.equal(resumeRecoverableRetry(retry,1000,lifecycle),true);
 assert.equal(retry.blocked,false);assert.equal(retry.failureKind,'transient');assert.equal(retry.nextAttemptAt,1000);assert.equal(retry.attempts,12);
 retry.nextAttemptAt=31000;assert.equal(resumeRecoverableRetry(retry,2000,lifecycle),false);assert.equal(retry.nextAttemptAt,31000);
 const evidence={...retry,blocked:true,failureKind:'evidence' as const,error:'取证覆盖检查缺少本轮有效来源'};
 assert.equal(resumeRecoverableRetry(evidence,1000,lifecycle),false);assert.equal(evidence.blocked,true);
});

test('native controller context stays available for memory during HikLink recovery and rejects explicit pause or account changes', async t => {
  const { w, host } = await fixture(t);
  let provider: Parameters<NonNullable<Host['bindControllerContext']>>[1] | undefined;
  host.bindControllerContext = (_id, callback) => { provider = callback; };
  w.controller.sessions.bind('memory-recovery');
  w.s.paused = true; w.s.authRecovery = { nextAttemptAt: Date.now() + 60000 };
  assert.ok((await provider!('请在指定项目安装技能', {limit:100000})).text);
  w.s.authRecovery = undefined;
  await assert.rejects(provider!('请安装技能', {limit:100000}), /账号或主控状态/);
  w.s.authRecovery = { nextAttemptAt: Date.now() + 60000 }; w.s.account!.username = 'other';
  await assert.rejects(provider!('请安装技能', {limit:100000}), /账号或主控状态/);
});

test('controller input is durable before waiting for the model lane and duplicate delivery shares admission', {timeout:30000}, async t=>{
  const {w,host,root}=await fixture(t);
  const entered=deferred(),release=deferred(),persisted=deferred();let calls=0;
  const save=w.store.save.bind(w.store);
  w.store.save=async()=>{
    const admitted=w.s.messages.some(m=>m.id==='durable-second');
    await save();
    if(admitted)persisted.resolve();
  };
  host.control=async()=>{calls++;if(calls===1){entered.resolve();await release.promise;}return empty();};
  const first=w.controller.run('first',undefined,'durable-first');
  await entered.promise;
  const second=w.controller.run('second',undefined,'durable-second');
  const duplicate=w.controller.run('second',undefined,'durable-second');
  assert.equal(second,duplicate);
  await assert.rejects(w.controller.run('conflicting',undefined,'durable-second'),/正文不一致/);
  await persisted.promise;
  const disk={state:JSON.parse(await readFile(join(root,'state.json'),'utf8'))};
  assert.deepEqual(disk.state.messages.filter((m:Message)=>m.id.startsWith('durable-')).map((m:Message)=>m.id),['durable-first','durable-second']);
  assert.equal(calls,1);
  release.resolve();await Promise.all([first,second,duplicate]);
  assert.equal(calls,2);
  await w.controller.run('second',undefined,'durable-second');assert.equal(calls,2);
});

test('outbox persists attempts, keeps chunk order, and does not block unrelated notices or write while idle',async t=>{
  const {w,p,root}=await fixture(t);
  p.bot={channelId:'channel',appId:'bot',mode:'local',state:'online',generation:'outbox-g'};
  const sent:{text:string;key:string}[]=[];let fail=true;
  (w as any).gateways.set(p.id,{stop(){},async send(text:string,key:string){
    const disk={state:JSON.parse(await readFile(join(root,'state.json'),'utf8'))};
    assert.ok(disk.state.channelNotices?.some((n:any)=>n.attempts&&n.nextAttemptAt));
    sent.push({text,key});if(fail&&text.startsWith('A'))throw Error('offline');
  }});
  w.queueControllerNotice('chunks','A'.repeat(4500));w.queueControllerNotice('other','independent');
  await Promise.all([w.flushControllerNotices(),w.flushControllerNotices()]);
  assert.equal(sent.length,2);assert.equal(sent[1]!.text,'independent');
  assert.equal(w.s.channelNotices?.filter(n=>n.state==='pending').length,2);
  await w.flushControllerNotices();assert.equal(sent.length,2);
  fail=false;w.outbox.connected(p.id,'outbox-g');await w.flushControllerNotices();
  assert.equal(sent.length,4);assert.equal(sent[0]!.key,sent[2]!.key);
  assert.equal(sent[2]!.text+sent[3]!.text,'A'.repeat(4500));
  let writes=0;const save=w.store.save.bind(w.store);w.store.save=async()=>{writes++;await save();};
  await w.flushControllerNotices();assert.equal(writes,0);
});

test('outbox revalidates pause and channel generation after persisting an attempt',async t=>{
  const {w,p}=await fixture(t);
  p.bot={channelId:'channel',appId:'bot',mode:'local',state:'online',generation:'old'};
  (w as any).gateways.set(p.id,{stop(){},async send(){assert.fail('stale side effect');}});
  w.queueControllerNotice('pending','payload');
  const save=w.store.save.bind(w.store);let first=true;
  w.store.save=async()=>{await save();if(first){first=false;w.s.paused=true;}};
  await w.flushControllerNotices();assert.equal(w.s.channelNotices![0]!.state,'pending');
  w.s.paused=false;p.bot.generation='new';await w.flushControllerNotices();
  assert.equal(w.s.channelNotices![0]!.state,'cancelled');
});

test('a durable uncompleted controller input resumes from disk through the normal worker',async t=>{
  const {w,host,root}=await fixture(t);
  host.control=async()=>{throw Error('process lost model connection');};
  await assert.rejects(w.controller.run('recover this input',undefined,'recovered-input'),/connection/);
  const disk=new Store(root);await disk.load();w.store.state=disk.state;
  assert.equal(w.s.messages.find(m=>m.id==='recovered-input')?.text,'recover this input');
  assert.ok(!w.s.triaged.includes('recovered-input'));
  let calls=0;host.control=async()=>{calls++;return empty();};
  await w.controller.run();
  assert.equal(calls,1);assert.ok(w.s.triaged.includes('recovered-input'));
  await w.controller.run();assert.equal(calls,1);
});

test('an uncertain notice prevents its remaining chunks from sending after restart',async t=>{
  const {w,p,root}=await fixture(t);
  p.bot={channelId:'channel',appId:'bot',mode:'local',state:'online',generation:'uncertain'};
  let calls=0;
  (w as any).gateways.set(p.id,{stop(){},async send(){calls++;throw Object.assign(Error('no receipt'),{code:'HIKBOT_OUTCOME_UNKNOWN'});}});
  w.queueControllerNotice('chunked','Q'.repeat(4500));await w.flushControllerNotices();
  assert.equal(calls,1);assert.deepEqual(w.s.channelNotices?.map(n=>n.state),['unknown','cancelled']);
  const disk=new Store(root);await disk.load();w.store.state=disk.state;
  w.outbox.connected(p.id,'uncertain');await w.flushControllerNotices();
  assert.equal(calls,1);
});

test("a 503 wait frees a single controller slot but keeps project ownership until recovery", {timeout:5000}, async t => {
  const { w, p, local, host } = await fixture(t);
  p.controller!.maxWorkers = 1;
  p.controller!.historyImportedAt = 0;
  const other = structuredClone(local);
  other.id = randomUUID(); other.target = { kind: "local", workspaceId: "other", path: "/example/other", name: "独立项目" };
  w.s.projects.push(other);
  host.projects = async () => [local, other].map(project => {
    assert.equal(project.target.kind, "local");
    return { id: project.target.workspaceId, path: project.target.path, name: project.name };
  });
  function schedule(name: string, project: WorkProject) {
    const todo = addSchedulingTodo(w, p, name);
    todo.projectMatches = [{ projectId: project.id, score: 1, reason: "明确项目", messageIds: todo.messageIds }];
    return todo;
  }
  const first = schedule("waiting", local);
  await w.controller.advance();
  const run = w.s.runs.find(r => r.id === first.runId)!;
  const gate = w.workerWaits.open(run.sessionId!, () => true)!;
  const parallel = w.workerWaits.open(run.sessionId!, () => false)!;
  assert.equal(gate.park(), false, "concurrent child work retains the slot");
  parallel.close();
  assert.equal(gate.park(), true);
  assert.equal(w.workerWaits.isWaiting(run), true);
  assert.equal(w.workerWaits.occupied(p.id), 0);
  const same = schedule("same-project", local), healthy = schedule("healthy", other);
  await w.controller.advance();
  assert.equal(same.state, "pending"); assert.equal(healthy.state, "running");
  const healthyRun = w.s.runs.find(r => r.id === healthy.runId)!;
  const second = w.workerWaits.open(healthyRun.sessionId!, () => true)!;
  assert.equal(second.park(), false, "only one parked task for a one-worker controller");
  second.close();
  const cancel = new AbortController();
  const cancelled = gate.acquire(cancel.signal);
  cancel.abort(); await assert.rejects(cancelled, { name: "AbortError" });
  let resumed = false;
  const resume = gate.acquire(t.signal).then(() => { resumed = true; });
  assert.equal(resumed, false);
  assert.equal(w.workerWaits.occupied(p.id), 2, "new work must leave the next free slot to a queued recovery");
  healthyRun.state = "done";
  await w.controller.advance();
  await resume;
  assert.equal(w.workerWaits.isWaiting(run), false);
  assert.equal(w.workerWaits.occupied(p.id), 1);
  assert.equal(first.runId, run.id); assert.equal(same.state, "pending");
  gate.close();
});
