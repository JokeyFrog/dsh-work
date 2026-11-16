import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Store } from "../src/store.js";
import { Workbench } from "../src/workbench.js";
import { Cloud } from "../src/cloud.js";
import { ControllerInbox } from "../src/controller-inbox.js";
import { ControllerOutbox } from "../src/controller-outbox.js";
import { DshHost } from "../src/dsh.js";
import { pendingMessages } from "../src/work-progress.js";
import { evidenceAspects, evidenceCoverageSchema, type ControllerResult } from "../src/controller-schema.js";
import type { Host } from "../src/types.js";

const decision = (): ControllerResult => ({
  answer: "已核对合成问题", items: [], memories: [],
  coverage: evidenceCoverageSchema.parse(Object.fromEntries(evidenceAspects.map(key =>
    [key, { status: "not_needed", reason: "合成问题已提供所需事实", sourceIds: [] }]))),
});
const deferred = () => {
  let resolve!: () => void;
  return { promise: new Promise<void>(r => { resolve = r; }), resolve: () => resolve() };
};
async function until(predicate: () => boolean) {
  const end = Date.now() + 2000;
  while (!predicate()) {
    if (Date.now() > end) throw Error("合成运行未在期限内到达预期状态");
    await new Promise(r => setTimeout(r, 2));
  }
}
async function fixture(t: any) {
  const root = await mkdtemp(join(tmpdir(), "controller-runtime-"));
  const records: { seq: number; role: "assistant" | "record"; text: string }[] = [];
  const host: Host = {
    available: true, projects: async () => [],
    models: async () => [{ provider: "test", id: "model", name: "Model" }],
    openWorkspace: async () => "controller-workspace", triage: async () => [],
    countTokens: value => Math.ceil((typeof value === "string" ? value : JSON.stringify(value)).length / 4) + 8,
    control: async () => decision(), start: async () => "unused", observe: async () => ({ state: "done" }),
  };
  const cli = { call: async () => ({ data: [] }), login: async () => {}, logout: async () => {}, importToken: async () => {} };
  const w = new Workbench(new Store(root), cli, host, new Cloud(root), resolve("."));
  await w.init(); w.s.account = { username: "owner", network: "blue" }; w.s.owner = "owner";
  const p = await w.controller.configure({ provider: "test", model: "model", enabled: true,
    intervalSeconds: 30, maxWorkers: 1, preferences: "", rules: [] });
  p.controller!.since = 0;
  p.bot = { channelId: "channel", appId: "bot", mode: "local", state: "online", generation: "g1" };
  const channel = { projectId: p.id, appId: "bot", generation: "g1", receivedAt: Date.now() };
  const sent: { text: string; key: string }[] = [];
  (w as any).gateways.set(p.id, { stop() {}, async send(text: string, key: string) { sent.push({ text, key }); } });
  const native = () => {
    p.chatSessionId = "native-session";
    w.controller.sessions.bind(p.chatSessionId);
    host.controllerHistory = async () => [];
    host.createControllerSession = async (_assistant, id) => id;
    host.summarizeController = async () => "合成会话交接";
    host.controllerRecord = async (_id, text) => { records.push({ seq: records.length, role: "record", text }); };
    host.controllerRecords = async (_id, afterSeq) => ({ afterSeq: records.at(-1)?.seq ?? afterSeq,
      records: records.filter(record => record.seq > afterSeq) });
    host.controllerChat = async (_assistant, _id, text) => { records.push({ seq: records.length, role: "assistant", text: "合成答复：" + text }); };
  };
  t.after(async () => {
    await w.stop();
    await Promise.allSettled([(w.controller as any).maintenance, (w.controller as any).messageBatch,
      (w.controller as any).publication].filter(Boolean));
    await rm(root, { recursive: true, force: true });
  });
  return { w, p, host, root, channel, sent, records, native };
}

test("HikBot acceptance persists the complete input before a crash and redelivery consumes it once", async t => {
  const { w, p, root } = await fixture(t);
  const save = w.store.save.bind(w.store);
  let crashed = false;
  w.store.save = async () => { await save(); if (!crashed) { crashed = true; throw Error("crash after first durable admission"); } };
  const inbound = { id: "accepted-input", session: "owner", sender: "owner", text: "请核对合成问题", unsupported: false };
  await assert.rejects(w.onBotMessage(p.id, inbound), /crash after first durable admission/);
  const snapshot = JSON.parse(await readFile(join(root, "state.json"), "utf8"));
  assert.equal(snapshot.messages.filter((m: any) => m.text === inbound.text).length, 1, "receiving must never persist a receipt without its input");
  w.store.save = save;
  const disk = new Store(root); await disk.load(); w.store.state = disk.state;
  let calls = 0; w.host.control = async () => { calls++; return decision(); };
  await w.onBotMessage(p.id, inbound); await w.onBotMessage(p.id, inbound);
  assert.equal(calls, 1);
  assert.equal(w.s.triaged.length, 1);
});

test("a receipt-only legacy crash is recovered from HikBot redelivery instead of acknowledged away", async t => {
  const { w, p } = await fixture(t);
  p.botMessages.push({ id: "bot:legacy-input", state: "unknown", receivedAt: Date.now() });
  let calls = 0; w.host.control = async () => { calls++; return decision(); };
  await w.onBotMessage(p.id, { id: "legacy-input", sender: "owner", session: "owner", text: "旧版中断的合成输入", unsupported: false });
  assert.equal(calls, 1);
  assert.equal(w.s.messages.length, 1);
});

test("accepted direct inputs survive history retention and literal assistant markers until processed", async t => {
  const { w, p, channel, root } = await fixture(t);
  const old = Date.now() - 16 * 86400000;
  await assert.rejects(new ControllerInbox(w).submit("【工作台助理】请解释 [HikWork · 合成标记]", { ...channel, receivedAt: old },
    "accepted-outside-history-window", async () => { throw Error("interrupted input"); }));
  assert.equal(pendingMessages(w.s, { controllerId: p.id, since: Date.now() }).length, 1);
  p.controller!.enabled = false;
  w.inbox.sync = async () => {};
  await w.sync();
  assert.ok(w.s.lastSync, "the retention pass must actually complete");
  const disk = new Store(root); await disk.load(); w.store.state = disk.state;
  w.controller.project!.controller!.enabled = true;
  await w.controller.run();
  assert.ok(w.s.triaged.includes("accepted-outside-history-window"));
});

test("a recovered direct input cannot commit or notify a newly rebound HikBot generation", async t => {
  const { w, p, host, channel } = await fixture(t);
  await assert.rejects(new ControllerInbox(w).submit("旧通道合成输入", channel, "old-generation", async () => { throw Error("crash before execution"); }));
  const entered = deferred(), release = deferred();
  host.control = async () => { entered.resolve(); await release.promise; return { ...decision(), items: [{
    topic: "old-generation", title: "旧通道任务", detail: "合成任务", action: "investigate", messageIds: ["old-generation"],
    steps: ["核对"], suggestion: "读取合成证据", needsClarification: false,
  }] }; };
  const run = w.controller.run();
  try { await entered.promise; p.bot = { ...p.bot!, generation: "g2" }; release.resolve();
    await assert.rejects(run, /通道|状态/);
    assert.equal(w.s.triaged.includes("old-generation"), false);
    assert.equal(w.s.todos.length, 0);
    assert.equal(w.s.channelNotices?.filter(n => n.generation === "g2").length ?? 0, 0);
  } finally { release.resolve(); await run.catch(() => {}); }
});

test("recovered HikBot questions retain interaction context and persist their reply for delivery", async t => {
  const { w, p, host, root, channel, sent, native } = await fixture(t); native();
  await w.syncControllerConversation();
  w.s.channelNotices = [{ id: "previous", projectId: p.id, appId: "bot", generation: "g1", state: "queued",
    text: "先前已发送的合成提醒", createdAt: channel.receivedAt - 1000 }];
  await assert.rejects(new ControllerInbox(w).submit("这个怎么处理", channel, "recover-question", async () => { throw Error("crash before execution"); }));
  const disk = new Store(root); await disk.load(); w.store.state = disk.state;
  let chats = 0; const chat = host.controllerChat!;
  host.controllerChat = async (...args) => { chats++; await chat(...args); };
  const contexts: any[] = [];
  host.control = async (_assistant, input) => { contexts.push(JSON.parse(input)); return decision(); };
  await w.controller.run(); await w.flushControllerNotices();
  assert.equal(chats, 1);
  assert.equal(contexts[0].mode, "interaction");
  assert.ok(contexts[0].hikbotHistory.some((row: any) => row.text === "先前已发送的合成提醒"));
  assert.ok(w.s.triaged.includes("recover-question"));
  assert.deepEqual(sent.map(row => row.text), ["合成答复：这个怎么处理"]);
  await w.controller.run(); await w.flushControllerNotices();
  assert.equal(chats, 1); assert.equal(sent.length, 1);
});

test("native progress persists without HikBot and remains addressed to its original session across rebinding", async t => {
  const { w, p, host, native } = await fixture(t); native(); p.bot = undefined;
  const writes: { session: string; text: string; key: string }[] = [];
  host.controllerRecord = async (session, text, key) => { writes.push({ session, text, key }); };
  w.recordControllerProgress("native-progress", "原生进展");
  assert.equal(w.s.channelNotices?.length, 1);
  p.bot = { channelId: "new", appId: "new-bot", mode: "local", state: "online", generation: "g2" };
  p.chatSessionId = "rotated-session";
  await w.flushControllerNotices(); await w.flushControllerNotices();
  assert.deepEqual(writes.map(row => [row.session, row.text]), [["native-session", "原生进展"]]);
  assert.equal(w.s.channelNotices![0]!.state, "queued");
});

test("an answered native question is not regenerated when extraction fails and resumes from disk", async t => {
  const { w, p, host, root, sent, native } = await fixture(t); native();
  await w.syncControllerConversation();
  let chats = 0; const chat = host.controllerChat!;
  host.controllerChat = async (...args) => { chats++; await chat(...args); };
  host.control = async () => { throw Error("extraction unavailable after native completion"); };
  const inbound = { id: "answered-before-crash", session: "owner", sender: "owner", text: "已经回答的合成问题", unsupported: false };
  await assert.rejects(w.onBotMessage(p.id, inbound), /extraction unavailable/);
  const disk = new Store(root); await disk.load(); w.store.state = disk.state;
  host.control = async () => decision();
  await w.controller.run(); await w.flushControllerNotices();
  assert.equal(chats, 1);
  assert.deepEqual(sent.map(row => row.text), ["合成答复：已经回答的合成问题"]);
  assert.equal(w.controller.project!.botMessages[0]!.state, "processed");
});

test("native HikBot request identity survives a missing local completion receipt", async t => {
  const { root, p, channel } = await fixture(t);
  const events: any[] = [];
  const session = { snapshotEvents: () => events };
  const host = new DshHost({ on() {}, sessions: { flush: async () => {} },
    sessionController: { agents: { resolveAgent: async () => ({ agent: { session } }) } } }, root, resolve("."));
  let prompts = 0;
  (host as any).ask = async (_assistant: unknown, _text: string, _signal: AbortSignal, _id: string, requestId: string) => {
    prompts++;
    events.push({ seq: 0, type: "turn/start", data: { turn: 1 } },
      { seq: 1, type: "user/message", data: { source: { kind: "user", rpcId: requestId } } },
      { seq: 2, type: "turn/end", data: { turn: 1, reason: { kind: "completed" } } });
  };
  const scope = { generation: channel.generation, receivedAt: channel.receivedAt, messageId: "stable-native-question" };
  await host.controllerChat(p.assistant, "native", "合成问题", new AbortController().signal, channel.generation, scope);
  await host.controllerChat(p.assistant, "native", "合成问题", new AbortController().signal, channel.generation, scope);
  assert.equal(prompts, 1, "native acceptance is the durable authority when the local receipt was not saved");
});

test("a late native admission ACK cannot complete the next question's watcher", async t => {
  const { root, p, channel } = await fixture(t);
  const ack = deferred(), secondEntered = deferred();
  const handlers = new Map<string, Function>(), events: any[] = [];
  const session = { id: "native", snapshotEvents: () => events };
  const agent = { session, model: { select() {} }, ctx: { tools: { restrict() {}, guard() {} } } };
  let prompts = 0;
  const end = (turn: number) => {
    const event = { seq: events.length, type: "turn/end", data: { turn, reason: { kind: "completed" } } };
    events.push(event); handlers.get("session/event")!(session, event);
  };
  const host = new DshHost({ on(name: string, fn: Function) { handlers.set(name, fn); }, sessions: { flush: async () => {} },
    llm: { resolveCallConfig: async (value: unknown) => value }, sessionController: {
      agents: { resolveAgent: async () => ({ agent }) }, cancel: async () => {},
      async prompt(request: { requestId: string }) {
        const turn = ++prompts;
        events.push({ seq: events.length, type: "turn/start", data: { turn } },
          { seq: events.length + 1, type: "user/message", data: { source: { kind: "user", rpcId: request.requestId } } });
        if (turn === 1) { end(turn); await ack.promise; } else secondEntered.resolve();
      },
    } }, root, resolve("."));
  const scope = (messageId: string) => ({ generation: channel.generation, receivedAt: channel.receivedAt, messageId });
  await host.controllerChat(p.assistant, "native", "first", new AbortController().signal, channel.generation, scope("first"));
  let settled = false;
  const second = host.controllerChat(p.assistant, "native", "second", new AbortController().signal, channel.generation, scope("second"));
  void second.then(() => { settled = true; });
  try {
    await secondEntered.promise; ack.resolve();
    await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r));
    assert.equal(settled, false);
  } finally { ack.resolve(); end(2); await second; }
});

test("cancellation while resolving a native sink prevents a late record append", async t => {
  const { root } = await fixture(t);
  const entered = deferred(), release = deferred(); let appended = 0;
  const host = new DshHost({ on() {}, sessionController: { agents: { resolveAgent: async () => {
    entered.resolve(); await release.promise;
    return { agent: { session: { snapshotEvents: () => [], append: () => { appended++; } } } };
  } } }, sessions: { flush: async () => {} } }, root, resolve("."));
  const abort = new AbortController();
  const write = host.controllerRecord("native", "late record", "stable", abort.signal);
  await entered.promise; abort.abort(); release.resolve();
  await assert.rejects(write); assert.equal(appended, 0);
});

test("a stalled native sink neither blocks unrelated notices nor permits unbounded retries", async t => {
  const { w, p, host, native } = await fixture(t); native();
  const blocked = deferred(), entered = deferred(); let nativeCalls = 0, independent = 0;
  host.controllerRecord = async (_id, _text, _key, signal) => { nativeCalls++; entered.resolve(); await blocked.promise; signal?.throwIfAborted(); };
  const sender = { send: async () => { independent++; } };
  const outbox = new ControllerOutbox(w, () => sender, 20);
  outbox.enqueue("stalled", "挂起的原生记录", true); outbox.enqueue("independent", "独立通知");
  const first = outbox.flush();
  try {
    await entered.promise;
    await until(() => independent === 1);
    const notice = w.s.channelNotices!.find(n => n.native)!;
    await until(() => !!notice.error);
    await first;
    assert.equal(notice.state, "pending"); assert.ok(notice.error);
    const save=w.store.save.bind(w.store);
    // Make publication outlive the old 25ms sleep before the unref'ed native deadline starts.
    w.store.save=async()=>{await new Promise(r=>setTimeout(r,40));await save();};
    for (let i = 0; i < 5; i++) {
      notice.nextAttemptAt = 0; const attempt = outbox.flush();
      let settled=false;
      void attempt.then(()=>{settled=true;},()=>{settled=true;});
      await until(()=>settled); await attempt;
    }
    assert.ok(nativeCalls <= 2, "unacknowledged cancellation must bound abandoned writes");
    assert.equal(independent, 1);
  } finally { blocked.resolve(); await first; }
});
