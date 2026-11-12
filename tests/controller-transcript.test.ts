import test from "node:test";
import assert from "node:assert/strict";
import { controllerTranscript, transcriptEntries, controllerSegments } from "../src/controller-transcript.js";
import { DshHost } from "../src/dsh.js";
import type { Workbench } from "../src/workbench.js";

const event = (seq: number, type: string, data: unknown, surfaceOp = "append") => ({seq,type,data,surfaceOp,time:seq});
const user = (text: string, rpcId = "user") => ({source:{kind:"user",rpcId},content:[{type:"text",text}]});
test("historical directory pages keep stable cursors and omit archived checkpoint bodies",()=>{
  const sessions=Array.from({length:100},(_,i)=>({id:"s"+i,startedAt:i,checkpoint:{summary:"large source"}}));
  const w={requireLogin(){},s:{account:{username:"owner"}},controller:{project:{id:"p",controller:{context:{sessions}}}}} as unknown as Workbench;
  let before:string|undefined;const seen:string[]=[];
  do{const page=controllerSegments(w,before);assert.ok(page.sessions.length<=32);seen.push(...page.sessions.map(s=>s.id));before=page.nextBefore;}while(before);
  assert.equal(new Set(seen).size,100);assert.equal(seen.length,100);
  assert.ok(!JSON.stringify(controllerSegments(w)).includes("large source"));
  assert.throws(()=>controllerSegments(w,"foreign"),/历史位置/);
});
test("display retains complete original turns through compaction, records and attachment-only messages", () => {
  const text = "原始长消息😀".repeat(5000);
  const rows = transcriptEntries("old",[
    event(1,"user/message",user(text)),
    event(2,"assistant/message",{message:{content:[{type:"text",text:"完整答复"}]}}),
    event(3,"compaction/summary",{summary:"压缩摘要",shadowedSeqs:[1,2]}),
    event(4,"user/message",user("业务上下文","controller-context:1")),
    event(5,"user/message",{source:{kind:"runtime"},content:[{type:"text",text:"内部指令"}]}),
    event(6,"user/message",user("工作进展","amr-record:1")),
    event(7,"user/message",{source:{kind:"user"},content:[{type:"image",attachment:{}}]}),
    event(8,"user/message",user("投影"),"replace"),
  ]);
  assert.deepEqual(rows.map(r=>r.id),["old:1","old:2","old:6","old:7"]);
  assert.equal(rows[0]!.text,text);
  assert.equal(rows[2]!.role,"record");assert.equal(rows[3]!.attachments,true);
  const internal=transcriptEntries("legacy",[event(1,"user/message",user("工作台通知（已核对事实）：\n完整后台提示"))]);
  assert.equal(internal[0]!.role,"internal");assert.equal(internal[0]!.text,"工作台通知（已核对事实）：\n完整后台提示");
});

test("continuous transcript preserves all segments including an empty active session and flags read failures",async()=>{
  const project = {id:"p",createdAt:0,chatSessionId:"empty",controller:{context:{sessions:[{id:"old",startedAt:1},{id:"unavailable",startedAt:2},{id:"empty",startedAt:3}]}}};
  const w = {requireLogin(){},s:{account:{username:"owner"}},controller:{project},host:{controllerTranscript:async(id:string)=>{
    if(id==="unavailable")throw Error("private path");
    return id==="old" ? transcriptEntries(id,[event(1,"user/message",user("历史仍在"))]) : [];
  }}} as unknown as Workbench;
  const result = await controllerTranscript(w);
  assert.equal(result.segments.length,2);assert.equal(result.segments[0]!.entries[0]!.text,"历史仍在");
  assert.equal(result.activeSessionId,"empty");assert.ok(result.segments[1]!.error);
  assert.ok(!JSON.stringify(result).includes("private path"));
  w.host.controllerTranscript=async()=>{w.s.account=undefined;return [];};
  await assert.rejects(controllerTranscript(w),/账号或主控已变化/);
});

test("history pages stay bounded across rotations and retain every original message exactly once",async()=>{
  const sessions=Array.from({length:5},(_,i)=>({id:"s"+i,startedAt:i}));
  const project={id:"p",createdAt:0,chatSessionId:"empty",controller:{context:{sessions:[...sessions,{id:"empty",startedAt:6}]}}};
  const w={requireLogin(){},s:{account:{username:"owner"}},controller:{project},host:{controllerTranscript:async(id:string)=>id==="empty" ? [] : Array.from({length:50},(_,i)=>({id:id+":"+i,role:"user",text:i===25 ? "整条超长消息".repeat(20000) : "完整原文".repeat(100),time:i,attachments:false}))}} as unknown as Workbench;
  let before: {sessionId:string;entryId?:string}|undefined;const seen:string[]=[];
  for(let page=0;page<40;page++){
    const result=await controllerTranscript(w,{before,excludeSessionId:"empty"});
    const rows=result.segments.flatMap(s=>s.entries);
    assert.ok(rows.length<=40);
    assert.ok(rows.length===1 || rows.reduce((n,e)=>n+e.text.length,0)<=64000);
    seen.push(...rows.map(e=>e.id));
    if(!result.hasMore)break;
    assert.ok(result.nextBefore);before=result.nextBefore;
    // A newly appended segment must not move an existing cursor.
    if(page===0)project.controller.context.sessions.push({id:"later",startedAt:7});
  }
  assert.equal(new Set(seen).size,250);assert.equal(seen.length,250);
  await assert.rejects(controllerTranscript(w,{before:{sessionId:"foreign"}}),/历史位置/);
  await assert.rejects(controllerTranscript(w,{excludeSessionId:"foreign"}),/主控分段/);
});

test("native transcript cache invalidates late archived replies, releases observations and retries failures",async()=>{
  const hooks=new Map<string,Function>();let reads=0,disposes=0,fail=false;
  const events=[event(1,"user/message",user("历史"))];
  const host=new DshHost({on:(name:string,fn:Function)=>hooks.set(name,fn),sessionQuery:{observeSession:async()=>{
    reads++;if(fail)throw Error("retry");return {events,[Symbol.dispose](){disposes++;}};
  }}},"unused","unused");
  await host.controllerTranscript("old");await host.controllerTranscript("old");assert.equal(reads,1);assert.equal(disposes,1);
  events.push(event(2,"assistant/message",{message:{content:[{type:"text",text:"轮换后才结束的回复"}]}}));
  hooks.get("session/event")!({id:"old"},{type:"assistant/message",data:{}});
  assert.equal((await host.controllerTranscript("old")).length,2);assert.equal(reads,2);
  fail=true;await assert.rejects(host.controllerTranscript("other"));fail=false;
  await host.controllerTranscript("other");assert.equal(disposes,3);
});

test("a complete forty-segment display page stays cached between history refreshes",async()=>{
  let reads=0;
  const host=new DshHost({on(){},sessionQuery:{observeSession:async()=>{
    reads++;return {events:[event(1,"user/message",user("原始对话"))],[Symbol.dispose](){}};
  }}},"unused","unused");
  for(let pass=0;pass<2;pass++)for(let i=0;i<40;i++)await host.controllerTranscript("page-"+i);
  assert.equal(reads,40,"refreshing a full page must not evict the same page's oldest segment repeatedly");
});
