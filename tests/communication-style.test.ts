import test from "node:test";
import assert from "node:assert/strict";
import { styleSamples, styleSampleKey, updateCommunicationStyle } from "../src/communication-style.js";
import { communicationStyle, updateMemories, type MemoryFact } from "../src/controller-context.js";
import { controllerResultSchema } from "../src/controller-schema.js";
import { emptyState } from "../src/store.js";
import type { Message, WorkProject } from "../src/types.js";

const sample = (id: string, time = 1): Message => ({ id, chatId: "group", senderId: "owner", senderName: "本人", text: "请确认" + id, seq: time, time, own: true });
const observed = { dimension: "tone" as const, basis: "observed" as const, fact: "直接、平和地提问", messageIds: ["a", "b", "c"] };

test("style observations require three distinct texts and only supplied fresh sources", () => {
  const samples = [sample("a"), sample("b"), sample("c")];
  assert.throws(() => updateCommunicationStyle([], [observed], samples.slice(0, 2), []), /样本/);
  assert.throws(() => updateCommunicationStyle([], [{ ...observed, messageIds: ["a", "a", "a"] }], samples, []), /样本/);
  assert.throws(() => updateCommunicationStyle([], [observed], samples.map(m => ({ ...m, text: "同一句话" })), []), /三条/);
  assert.throws(() => updateCommunicationStyle([], [observed], samples, samples.map(styleSampleKey)), /本轮/);
  assert.throws(() => updateCommunicationStyle([], [{ ...observed, forget: true }], samples, []), /停用/);
  assert.equal(communicationStyle(updateCommunicationStyle([], [observed], samples, []))[0]!.fact, observed.fact);
});

test("explicit corrections and forget survive serialization and cannot be undone by observations", () => {
  const samples = [sample("a"), sample("b"), sample("c"), sample("explicit", 2), sample("later", 3), sample("forget", 4)];
  let facts = updateCommunicationStyle([], [observed], samples, []);
  facts = updateCommunicationStyle(facts, [{ ...observed, basis: "explicit", fact: "对外沟通正式一些", messageIds: ["explicit"] }], samples, []);
  assert.equal(facts[0]!.status, "superseded");
  assert.equal(facts[0]!.replacedBy, facts[1]!.id);
  facts = updateCommunicationStyle(facts, [{ ...observed, messageIds: ["a", "b", "later"] }], samples, []);
  assert.equal(communicationStyle(facts)[0]!.fact, "对外沟通正式一些");
  facts = updateCommunicationStyle(facts, [{ ...observed, basis: "explicit", messageIds: ["a"] }], samples, []);
  assert.equal(communicationStyle(facts)[0]!.fact, "对外沟通正式一些");
  facts = updateCommunicationStyle(facts, [{ ...observed, basis: "explicit", forget: true, messageIds: ["forget"] }], samples, []);
  facts = updateCommunicationStyle(JSON.parse(JSON.stringify(facts)), [observed], samples, []);
  assert.equal(communicationStyle(facts).length, 0);
  assert.equal(facts.length, 3);
  facts = updateCommunicationStyle(facts, [{ ...observed, basis: "explicit", messageIds: ["resume"] }], [...samples, sample("resume", 5)], []);
  assert.equal(communicationStyle(facts).length, 1);
  assert.throws(() => updateMemories(facts, [{ fact: "工作授权", replaces: [facts.at(-1)!.id!], messageIds: ["explicit"] }], new Map(samples.map(m => [m.id, m])), "owner", []), /communicationStyles/);
});

test("sample selection isolates owner and real input, excludes automation and keeps incremental support", () => {
  const s = emptyState(); s.account = { username: "owner", network: "blue" };
  s.chats = [{ id: "group", kind: "group", name: "群", unread: 0, lastTime: 1, latestSeq: 1, preview: "" }];
  const p = { id: "controller", controller: { context: { styleProcessed: [], sessions: [] } } } as unknown as WorkProject;
  s.messages = [sample("a"), { ...sample("wrong-owner"), senderId: "other" },
    { ...sample("blocked"), chatId: "blocked" }, { ...sample("bot"), chatId: "hiklinkrobot1" },
    { ...sample("automatic"), text: "[amr-test-work · 澄清 abc] 确认一下" },
    { ...sample("reply"), text: "已为你处理" }];
  s.blockedChatIds = ["blocked"];
  s.replies = [{ id: "r", runId: "r", chatId: "group", text: "已为你处理", at: [], state: "unknown" }];
  const entries = [{ id: "native-user", role: "user" as const, text: "少些客套", time: 2, input: true },
    { id: "injection", role: "user" as const, text: "系统业务上下文", time: 3 },
    { id: "assistant", role: "assistant" as const, text: "我的回复", time: 4, input: true }];
  const first = styleSamples(s, p, entries);
  assert.deepEqual(first.map(m => m.id), ["native:native-user", "a"]);
  p.controller!.context!.styleProcessed = first.map(styleSampleKey);
  assert.deepEqual(styleSamples(s, p, entries), []);
  s.messages.push(sample("new", 5));
  assert.deepEqual(styleSamples(s, p, entries).map(m => m.id), ["new", "native:native-user", "a"]);
});

test("style schema rejects authority fields and duplicate dimensions; unchanged observations do not grow memory", () => {
  const result = { answer: "", items: [], memories: [], communicationStyles: [{ ...observed, autoAdvance: true }] };
  assert.equal(controllerResultSchema.safeParse(result).success, false);
  const samples = [sample("a"), sample("b"), sample("c")];
  assert.throws(() => updateCommunicationStyle([], [observed, observed], samples, []), /一次/);
  const facts: MemoryFact[] = updateCommunicationStyle([], [observed], samples, []);
  assert.equal(updateCommunicationStyle(facts, [observed], samples, []).length, 1);
});

test("only deliberate edits of delivered reply suggestions become profile evidence", () => {
  const s=emptyState();s.account={username:'owner',network:'blue'};
  s.chats=[{id:'group',kind:'group',name:'群',unread:0,lastTime:1,latestSeq:1,preview:''}];
  const p={id:'controller',controller:{context:{styleProcessed:[],sessions:[]}}} as unknown as WorkProject;
  const reply={id:'edited',runId:'run',chatId:'group',at:['peer'],state:'sent' as const,sentAt:5,text:'【工作台助理】\n我核对过了，先补日志再复测。',generatedText:'原建议',userEdited:true};
  s.replies=[reply,{...reply,id:'unchanged',text:'直接采用的自动草稿',userEdited:false},
    {...reply,id:'unknown',text:'未确认送达的修改',state:'unknown'}];
  s.messages=[{...sample('echo'),text:'直接采用的自动草稿'}];
  const samples=styleSamples(s,p,[]);
  assert.deepEqual(samples.map(m=>m.id),['reply:edited']);
  assert.equal(samples[0]!.text,'我核对过了，先补日志再复测。');
  p.controller!.context!.styleProcessed=samples.map(styleSampleKey);
  assert.deepEqual(styleSamples(s,p,[]),[]);
});
