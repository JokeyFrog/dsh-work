import { codexRecoveryProjection as recovery } from "../src/codex-recovery.js";
import { recoveryDraft } from "../src/codex-recovery-client.js";
import { cliTodosProjection as todos } from "../src/cli-todos.js";
import assert from "node:assert/strict";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { reduceCodexItem } from "../src/codex-chat-state.js";
import { CodexMirror } from "../src/codex-mirror.js";
import { codexProjectionKey } from "../src/codex-projection-key.js";
import { commandMessage, queuedCodexCommand } from "../src/codex-session-command.js";

test("diff snapshots replace and clear within their own thread and cannot collide with native items", async () => {
  const records: any[] = [];
  const mirror = new CodexMirror({}, {turn:1, step:1}, "run", (_session, type, data) => records.push({type,data}));
  mirror.threadId = "parent";
  const diff = (threadId: string, text: string) => ({method:"turn/diff/updated",params:{threadId,turnId:"T",diff:text}});
  mirror.accept(diff("parent", "initial"));
  mirror.accept(diff("parent", ""));
  mirror.accept(diff("child", "child patch"));
  mirror.accept({method:"item/completed",params:{threadId:"parent",item:{id:"turn-diff:T",type:"fileChange"}}});
  for (const method of ["rawResponseItem/completed", "thread/realtime/outputAudio/delta", "future/transport"])
    mirror.accept({method, params:{threadId:"child",itemId:"ignored"}});
  await mirror.whenIdle();
  const parent = records.filter(row => row.type === "plugin:amr-codex/item");
  assert.equal(parent.length, 2);
  const diffRow = parent.find(row => row.data.itemId === codexProjectionKey(diff("parent", "")));
  assert.equal(diffRow.data.events.length, 1);
  assert.equal(diffRow.data.events.reduce(reduceCodexItem, undefined).item.text, "");
  assert.equal(parent.find(row => row !== diffRow).data.events[0].params.item.id, "turn-diff:T");
  assert.deepEqual(records.filter(row => row.type === "plugin:amr-codex/subagent").map(row => row.data.event), [diff("child", "child patch")]);
  assert.equal(codexProjectionKey({method:"turn/diff/updated",params:{diff:42,turnId:"T"}}), undefined);
});

test("large diff records replay independently in parent and child, including Unicode and empty replacements", () => {
  const records: any[] = [];
  const mirror = new CodexMirror({}, {turn:1, step:1}, "run", (_s, type, data) => records.push({type,data}));
  mirror.threadId = "main";
  for (const threadId of ["main", "child"]) {
    const diff = "+变更😀\n".repeat(2048) + "\ud800";
    mirror.accept({method:"turn/diff/updated",params:{threadId,turnId:"T",diff}});
    mirror.flush();
    const row = records.at(-1).data;
    const event = row.event ?? row.events[0];
    assert.equal(codexProjectionKey(event), "turn-diff:T");
    assert.ok(JSON.stringify(event).length < diff.length / 2);
    const state = reduceCodexItem(undefined, event);
    assert.equal(JSON.parse(gunzipSync(Buffer.from(state.item.gzip, "base64")).toString()), diff);
    const cleared = reduceCodexItem(state, {method:"turn/diff/updated",params:{threadId,turnId:"T",diff:""}});
    assert.equal(cleared.item.text, "");
    assert.equal(cleared.item.gzip, undefined);
  }
  const oversized = "x".repeat(1024 * 1024 + 1);
  mirror.accept({method:"turn/diff/updated",params:{threadId:"main",turnId:"T",diff:oversized}});
  mirror.end();
  const finalEvent = records.at(-1).data.events[0];
  assert.equal(finalEvent.method, "turn/diff/updated");
  assert.equal(reduceCodexItem(undefined, finalEvent).item.text, oversized);
});

test("only a matching durable command invocation can trigger a native action", () => {
  const message = commandMessage({name:"review",target:{type:"uncommittedChanges"}}, "id");
  const session = {snapshotEvents: () => [{type:"command/run",data:{commandId:"id",name:"review"}}]};
  assert.deepEqual(queuedCodexCommand(session, message), {name:"review",target:{type:"uncommittedChanges"}});
  assert.equal(queuedCodexCommand(session,{...message,source:{kind:"user"}}), undefined);
  assert.equal(queuedCodexCommand({snapshotEvents:()=>[]}, message), undefined);
});

test("durable DSH review arguments select the exact app-server review target", () => {
  const message = commandMessage({name:"review",target:{type:"uncommittedChanges"}}, "cmd");
  const replay = (args: string) => queuedCodexCommand({snapshotEvents:() => [
    {type:"command/run",data:{commandId:"cmd",name:"review",args}},
  ]}, message);
  assert.deepEqual(replay(" branch release/v1"), {name:"review",target:{type:"baseBranch",branch:"release/v1"}});
  assert.deepEqual(replay("commit abc123"), {name:"review",target:{type:"commit",sha:"abc123",title:null}});
  assert.deepEqual(replay("custom 行一\n行二"), {name:"review",target:{type:"custom",instructions:"行一\n行二"}});
  for (const args of ["commit", "branch -x", "commit nope", "custom", "unknown x"]) assert.throws(() => replay(args), /用法/);
});

test("separate parent and child warnings survive replay, without credentials or extraneous payload fields", () => {
  const records: any[] = [];
  const mirror = new CodexMirror({}, {turn:1,step:0}, "run", (_s,type,data)=>records.push({type,data}), ["test-credential"]);
  mirror.threadId = "main";
  mirror.accept({method:"warning",params:{threadId:null,message:"first test-credential",challenge:"private challenge"}});
  mirror.accept({method:"autoApprovalReview/strictReviewRequired",params:{threadId:"main",turnId:"one",startedAtMs:42}});
  mirror.accept({method:"guardianWarning",params:{threadId:"child",message:"child warning"}});
  mirror.accept({method:"mcpServer/startupStatus/updated",params:{threadId:"child",name:"service",status:"failed",error:"startup failure"}});
  mirror.accept({method:"mcpServer/startupStatus/updated",params:{threadId:"child",name:"service",status:"ready"}});
  const parent = records.filter(r=>r.type.endsWith("/item"));
  const child = records.filter(r=>r.type.endsWith("/subagent"));
  assert.equal(new Set(parent.map(r=>r.data.itemId)).size, 2);
  assert.equal(child.length, 2);
  assert.equal(reduceCodexItem(undefined, child[1].data.event).item.text, "service · startup failure");
  assert.doesNotMatch(JSON.stringify(records), /test-credential|private challenge/);
  assert.match(JSON.stringify(records), /\[redacted\]/);
});

test("async items cannot displace the DSH settlement for a preceding final answer", () => {
  const records: any[] = [];
  const mirror = new CodexMirror({}, {turn:1,step:0}, "run", (_s,type,data)=>records.push({type,data}));
  for (const [id,delivery] of [["final",null],["question","async"]]) mirror.accept({method:"item/completed",params:{
    threadId:"main",item:{type:"agentMessage",id,phase:"final_answer",text:"identical",delivery},
  }});
  mirror.settle({seq:10,time:1,data:{message:{id:"dsh",content:[{type:"text",text:"identical"}]}}});
  const settlement = records.find(r=>r.data.events?.some((e:any)=>e.method==="amr/settled"));
  assert.equal(settlement.data.itemId, "final");
});

test("goals survive the next plan and CLI selection and clear when changing native thread", () => {
  let state = todos.init();
  const apply = (type:string, data:object) => { state = todos.apply(state, {type:"plugin:amr-codex/"+type,data}); };
  const link = {threadId:"parent",sessionId:"dsh",manual:true};
  const goal = {objective:"Review",status:"paused",tokenBudget:20,tokensUsed:4,timeUsedSeconds:2};
  apply("start", {}); apply("thread", link);
  apply("item", {events:[{method:"thread/goal/updated",params:{threadId:"parent",goal}}]});
  apply("start", {});
  assert.equal(todos.wire.view(state)?.goal?.status, "paused");
  apply("subagent", {event:{method:"thread/goal/cleared",params:{threadId:"child"}}});
  apply("selection",{harness:"dsh"}); assert.equal(todos.wire.view(state),null);
  apply("selection",{harness:"codex"}); assert.deepEqual(todos.wire.view(state)?.goal, goal);
  apply("item", {events:[{method:"thread/goal/cleared",params:{threadId:"parent"}}]});
  assert.equal(state.goal,null);
  apply("goal-snapshot", {threadId:"parent",goal});
  apply("thread", {...link,threadId:"fork"});
  assert.equal(state.goal,null);
});

test("an empty goal clear on resume adds no timeline row but a real clear still shows", () => {
  const cleared = {method:"thread/goal/cleared",params:{threadId:"T"}};
  assert.equal(reduceCodexItem(undefined, cleared).item.type, undefined);
  const set = reduceCodexItem(undefined, {method:"thread/goal/updated",params:{threadId:"T",goal:{objective:"Review",status:"active"}}});
  assert.equal(reduceCodexItem(set, cleared).item.text, "目标已清除");
});

test("a later failed follow-up preserves the original goal, confirmed operations and remaining plan", () => {
  const message = (text: string) => ({type:"user/message",data:{source:{kind:"user"},content:[{type:"text",text}]}});
  const item = (method: string, params: object) => ({type:"plugin:amr-codex/item",data:{turn:1,events:[{method,params}]}});
  const state = [
    {type:"turn/start",data:{turn:1}}, message("完成项目验收"),
    {type:"plugin:amr-codex/start",data:{turn:1}},
    item("turn/plan/updated",{plan:[{step:"读取清单",status:"completed"},{step:"核对剩余版本",status:"inProgress"}]}),
    item("item/completed",{item:{type:"commandExecution",id:"receipt-a",command:"cat checklist",status:"completed",exitCode:0}}),
    item("item/started",{item:{type:"fileChange",id:"pending-b",changes:[{path:"result.txt"}]}}),
    {type:"turn/end",data:{turn:1,reason:{kind:"completed"}}},
    {type:"turn/start",data:{turn:2}}, message("请继续"),
    {type:"plugin:amr-codex/start",data:{turn:2}},
    {type:"turn/end",data:{turn:2,reason:{kind:"aborted",reason:{kind:"user"}}}},
  ].reduce(recovery.apply, recovery.init());
  assert.deepEqual(state.openSteps, ["核对剩余版本"]);
  assert.deepEqual(state.completed.map(row => row.id), ["receipt-a"]);
  assert.deepEqual(state.pending.map(row => row.id), ["pending-b"]);
  const draft = recoveryDraft(state);
  for (const value of ["完成项目验收","请继续","receipt-a","pending-b","核对剩余版本","用户主动停止"]) {
    assert.ok(draft.includes(value), value);
  }
  const shortDraft = recoveryDraft({ ...state, latestRequest: state.goal, completed: [], pending: [], openSteps: [] });
  assert.deepEqual(shortDraft.split("\n"), ["原任务目标", "完成项目验收", "从中断处继续：用户主动停止。先核对已执行的操作，只完成剩余步骤。"]);
});

test("native terminal interaction keeps the stdin Codex wrote, in the parent and in a child", async () => {
  const records: any[] = [];
  const mirror = new CodexMirror({}, {turn:1, step:1}, "run", (_s, type, data) => records.push({type, data}));
  mirror.threadId = "main";
  mirror.accept({method:"item/started",params:{threadId:"main",item:{id:"cmd",type:"commandExecution",command:"npm init",source:"unifiedExecStartup"}}});
  mirror.accept({method:"item/commandExecution/terminalInteraction",params:{threadId:"main",turnId:"T",itemId:"cmd",processId:"p",stdin:"y\n"}});
  mirror.accept({method:"item/commandExecution/terminalInteraction",params:{threadId:"main",turnId:"T",itemId:"cmd",processId:"p",stdin:"\n"}});
  mirror.accept({method:"item/completed",params:{threadId:"main",item:{id:"cmd",type:"commandExecution",aggregatedOutput:"ok",exitCode:0}}});
  mirror.accept({method:"item/commandExecution/terminalInteraction",params:{threadId:"child",turnId:"T",itemId:"cmd",processId:"p",stdin:"n\n"}});
  await mirror.whenIdle();
  const parent = records.filter(row => row.type === "plugin:amr-codex/item" && row.data.itemId === "cmd").flatMap(row => row.data.events);
  const state = parent.reduce(reduceCodexItem, undefined);
  assert.deepEqual(state.item.stdin, ["y\n", "\n"]);
  assert.equal(state.item.aggregatedOutput, "ok");
  const child = records.filter(row => row.type === "plugin:amr-codex/subagent").at(-1);
  assert.deepEqual(reduceCodexItem(undefined, child.data.event).item.stdin, ["n\n"]);
});

test("user-level configuration notices stay out of the conversation while real warnings remain", () => {
  const records: any[] = [];
  const mirror = new CodexMirror({}, {turn:1, step:1}, "run", (_s, type, data) => records.push({type, data}));
  mirror.threadId = "main";
  mirror.accept({method:"warning",params:{threadId:"main",message:"Codex is ignoring 2 unrecognized configuration settings. Check for typos or deprecated settings.\n  user (C:\\Users\\dev\\.codex\\config.toml): `disable_response_storage` is ignored."}});
  mirror.accept({method:"warning",params:{threadId:"main",message:"Configured service tier `priority` is not advertised as supported for model `EB-DeepSeek-Flash` and will be omitted from requests."}});
  mirror.accept({method:"warning",params:{threadId:"main",message:"真实提醒"}});
  mirror.flush();
  const warnings = records.filter(row => row.type === "plugin:amr-codex/item")
    .flatMap(row => row.data.events).filter((event: any) => event.method === "amr/warning");
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].params.text, "真实提醒");
});

test("terminal input in transcripts is redacted and bounded", () => {
  let state: any;
  state = reduceCodexItem(state, { method: "item/commandExecution/terminalInteraction", params: { itemId: "cmd", stdin: "Authorization: Bearer fixture-secret\n" } });
  for (let index = 0; index < 1000; index++) state = reduceCodexItem(state, { method: "item/commandExecution/terminalInteraction", params: { itemId: "cmd", stdin: "y" } });
  assert.equal(JSON.stringify(state.item.stdin).includes("fixture-secret"), false);
  assert.ok(state.item.stdin.length <= 64);
  assert.ok(state.item.stdin.join("").length <= 4096);
});

test("only user-level configuration notices are hidden", () => {
  const records: any[] = [];
  const mirror = new CodexMirror({}, {turn:1, step:1}, "run", (_s, type, data) => records.push({type, data}));
  mirror.threadId = "main";
  mirror.accept({method:"warning",params:{threadId:"main",message:"Codex is ignoring 1 unrecognized configuration settings.\n  project (E:\\repo\\.codex\\config.toml): `bad_key` is ignored."}});
  mirror.flush();
  assert.equal(records.filter(row => row.type === "plugin:amr-codex/item").length, 1);
});
