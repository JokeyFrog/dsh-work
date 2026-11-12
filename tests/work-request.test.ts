import test from "node:test";
import assert from "node:assert/strict";
import { loadSnapshot, WorkbenchConnectionError } from "../web/ui.js";

test("state client retains complete data across 304, merges removals and starts each new view without a delta base",async t=>{
  const calls:RequestInit[]=[];
  const replies=[
    new Response(JSON.stringify({account:{username:"owner"},todos:[{id:"t"}],lastError:"old"}),{headers:{ETag:'"one"'}}),
    new Response(null,{status:304}),
    new Response(JSON.stringify({changed:{paused:true},removed:["lastError"]}),{headers:{ETag:'"two"',"X-Hikwork-Patch":"1"}}),
    new Response(JSON.stringify({account:{username:"owner"},todos:[],messages:[]}),{headers:{ETag:'"three"'}}),
  ];
  t.mock.method(globalThis,"fetch",async(_url:unknown,init:RequestInit)=>{calls.push(init);return replies.shift()!;});
  const first=await loadSnapshot("todos");
  assert.equal((await loadSnapshot("todos",first)),first);
  const next=await loadSnapshot("todos",first);
  assert.deepEqual(next.value.todos,[{id:"t"}]);assert.equal(next.value.paused,true);assert.equal(next.value.lastError,undefined);
  const other=await loadSnapshot("messages",next);assert.deepEqual(other.value.todos,[]);
  assert.equal(new Headers(calls[3]!.headers).get("If-None-Match"),null);
  assert.ok(calls.every(c=>c.cache==="no-store"));
});

test("read timeout becomes a recoverable connection message",async t=>{
  t.mock.method(globalThis,"fetch",async()=>{throw new DOMException("timeout","TimeoutError");});
  await assert.rejects(loadSnapshot("todos"),e=>e instanceof WorkbenchConnectionError && /保留/.test(e.message));
});
