import test from "node:test";
import assert from "node:assert/strict";
import { emptyState } from "../src/store.js";
import { workSnapshot } from "../src/work-snapshot.js";
import { createSnapshotResponder } from "../src/work-snapshot.js";
import { createServer } from "node:http";

test("Work transfers only page data while retaining todo source evidence and active status", () => {
  const state = emptyState();
  state.account={username:"owner",network:"blue"};
  state.projects=[{id:"p",controller:{enabled:true,memories:[],context:{sessions:Array.from({length:1500},(_,i)=>({id:"s"+i,startedAt:i,checkpoint:{summary:"history".repeat(1000)}})),messageRetries:{raw:"private"},lifecycle:{pending:{one:{todoId:"t",nextAttemptAt:1}}}}}} as any];
  state.messages=Array.from({length:5000},(_,i)=>({id:"m"+i,text:"message".repeat(100),time:i,chatId:"c",seq:i} as any));
  state.todos=[{id:"t",messageIds:["m1"]} as any];
  state.channelNotices=[{state:"pending",text:"private".repeat(1000)} as any,{state:"queued",text:"sent"} as any];
  const before=JSON.stringify(state);
  const snapshot=workSnapshot(state,"todos");
  assert.equal(snapshot.controllerHistoryCount,1500);
  assert.deepEqual(snapshot.messages.map(m=>m.id),["m1"]);
  assert.equal(snapshot.projects[0]!.controller!.context!.sessions.length,0);
  assert.equal(snapshot.projects[0]!.controller!.context!.messageRetries,undefined);
  assert.equal(snapshot.channelNotices![0]!.text,"");
  assert.ok(JSON.stringify(snapshot).length<10000);
  assert.equal(JSON.stringify(state),before,"the UI projection must never trim persistent evidence");
  assert.equal(workSnapshot(state,"messages").messages.length,0,"chat history is already read through its bounded history request");
});

test("unchanged UI snapshots return no body; owner changes invalidate the response",async t=>{
  let value:any={account:{username:"one"},count:1,obsolete:true};
  const sendSnapshot=createSnapshotResponder();
  const server=createServer((req,res)=>sendSnapshot(req,res,value));
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));t.after(()=>server.close());
  const url="http://127.0.0.1:"+(server.address() as any).port;
  const first=await fetch(url);assert.deepEqual(await first.json(),value);
  assert.equal(first.headers.get("Cache-Control"),"no-store","partial responses must never become a browser's cached full representation");
  const headers={"If-None-Match":first.headers.get("ETag")!};
  const same=await fetch(url,{headers});assert.equal(same.status,304);assert.equal(await same.text(),"");
  value={account:{username:"one"},count:2};
  const delta=await fetch(url,{headers:{...headers,"X-Hikwork-Delta":"1"}});
  assert.equal(delta.headers.get("X-Hikwork-Patch"),"1");assert.deepEqual(await delta.json(),{changed:{count:2},removed:["obsolete"]});
  value={account:{username:"two"},count:1};
  const other=await fetch(url,{headers:{...headers,"X-Hikwork-Delta":"1"}});assert.equal(other.status,200);assert.equal(other.headers.get("X-Hikwork-Patch"),null);
});
