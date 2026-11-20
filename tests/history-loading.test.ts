import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ControllerArchive } from "../src/controller-archive.js";
import { ControllerSessions } from "../src/controller-sessions.js";
import type { Workbench } from "../src/workbench.js";
import type { Message } from "../src/types.js";
import { DshHost } from "../src/dsh.js";
import { digest } from "../src/controller-context.js";
import type { ControllerContextState } from "../src/controller-context.js";
import { emptyState } from "../src/store.js";

test("preparing recalled group context keeps source lookups bounded for workbench responsiveness", async t => {
  const root = await mkdtemp(join(tmpdir(), "recall-responsive-"));
  t.after(() => rm(root, {recursive:true,force:true}));
  const state = emptyState();
  state.account = {username:"owner",network:"blue"};
  state.chats = [{id:"group",kind:"group",name:"Regression",latestSeq:2500,lastTime:Date.now(),preview:"",unread:0}];
  let sourceReads = 0;
  state.messages = Array.from({length:2500}, (_,i) => ({
    get id() {
      assert.ok(++sourceReads <= 100000, "background recall repeatedly scans sources and blocks state requests");
      return "m"+i;
    },
    chatId:"group",seq:i,time:Date.now()-10000,text:"device regression",senderId:"peer",senderName:"Peer",own:false,
  }));
  state.todos = Array.from({length:100}, (_,i) => ({id:"t"+i,chatId:"another-group",state:"pending",title:"Device regression",detail:"Check results",
    messageIds:Array.from({length:10}, (_,j)=>"archived-"+i+"-"+j),questions:[],steps:[],acceptance:[],suggestion:"Review"} as any));
  const project:any = {id:"controller",assistant:{path:root},controller:{enabled:true,preferences:"",memories:[],context:{sessions:[]}}};
  state.projects = [project];
  let prepare: (query:string, budget:{limit:number})=>Promise<{text:string}> = async()=>{throw Error("context was not bound");};
  const host = {countTokens:()=>1,bindControllerContext:(_id:string,fn:typeof prepare)=>{prepare=fn;}};
  const manager = new ControllerSessions({s:state,host,controllerSignal: new AbortController().signal} as unknown as Workbench,project);
  const archive = new ControllerArchive(root);
  t.mock.method(archive,"searchMessages",async()=>state.messages.slice(0,60));
  Object.defineProperty(manager,"archive",{get:()=>archive});
  t.mock.method(manager,"history",async()=>[]);
  manager.bind("session");
  const result = JSON.parse((await prepare("device regression",{limit:1000000})).text);
  assert.deepEqual(result.history,[],"unmentioned group messages must retain their existing admission boundary");
  assert.ok(sourceReads < 100000);
});

test("historical preparation reuses durable revisions and refreshes late turns across manager instances", async t => {
  const root = await mkdtemp(join(tmpdir(), "history-loading-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sessions = Array.from({length:1500}, (_,i) => ({id:"s"+i,startedAt:i,archivedAt:i+1}));
  const project = {assistant:{path:root},controller:{context:{sessions}}};
  const versions = new Map(sessions.map(s=>[s.id,"v1"]));
  let reads=0;
  const host = {
    controllerHistoryVersions:async()=>new Map(versions),
    controllerHistory:async(id:string)=>{reads++;return [{id:id+":1",role:"user",text:versions.get(id),time:1,input:true}];},
  };
  const w = {host} as unknown as Workbench;
  const manager = ()=>new ControllerSessions(w,project as any);
  assert.equal((await manager().history(false)).length,1500);
  assert.equal(reads,1500);
  assert.equal((await manager().history(false)).length,1500);
  assert.equal(reads,1500,"unchanged archived sessions must not be replayed on the next preparation");
  versions.set("s4","v2");
  const rows = await manager().history(false);
  assert.equal(reads,1501);
  assert.equal(rows.find(r=>r.id==="s4:1")!.text,"v2");
  await manager().archive.put("sessions","s4",[{id:"s4:0",role:"user",text:"retained source",time:0}]);
  assert.equal((await manager().history(false)).filter(r=>r.id.startsWith("s4:")).length,2);
  assert.equal(reads,1502,"rewriting source archives invalidates the derived snapshot");
});

test("archive searches preserve original evidence, exclusions and replacements across instances", async t => {
  const root = await mkdtemp(join(tmpdir(), "archive-index-"));
  t.after(() => rm(root,{recursive:true,force:true}));
  const message = (id:string,text:string):Message=>({id,text,chatId:"c",seq:1,time:1,own:false,senderId:"a",senderName:"A"});
  const archive = new ControllerArchive(root);
  await archive.put("messages","one",[message("a","设备缓存 E42"),message("b","归档缓存完整")]);
  assert.deepEqual((await archive.searchMessages("缓存",new Set(["b"]))).map(m=>m.id),["a"]);
  await archive.put("messages","one",[message("a","已修正设备 E43")]);
  assert.equal((await new ControllerArchive(root).searchMessages("缓存",new Set())).length,0);
  assert.equal((await archive.searchMessages("E43",new Set()))[0]!.text,"已修正设备 E43");
  await archive.put("rounds","round",{sourceId:"source",chatId:"c",summary:"缓存调查",todoIds:["t"],time:1});
  assert.equal((await archive.searchRounds("缓存"))[0]!.sourceId,"source");
  assert.equal((await archive.searchMessages("",new Set())).length,0);
  const source=await archive.get("messages","one");
  await writeFile(join(root,".runtime/archive-index.sqlite"),"broken derived index");
  assert.equal((await archive.searchMessages("E43",new Set())).length,1,"damaged derived indexes rebuild from original archives");
  assert.deepEqual(await archive.get("messages","one"),source);
});

test("native revisions distinguish cold file changes and live appends with one persistence listing",async()=>{
  let listings=0,revision="file1",seq=2;
  const host=new DshHost({on(){},sessionPersistence:{list:async()=>{listings++;return [{header:{id:"cold",version:4,createdAt:1},location:{path:"log"},revision}];}},
    sessions:{get:(id:string)=>id==="live"?{header:{createdAt:1},seq}:undefined}},"unused","unused");
  const first=await host.controllerHistoryVersions(["cold","live"]);
  revision="file2";seq=3;
  const next=await host.controllerHistoryVersions(["cold","live"]);
  assert.notEqual(first.get("cold"),next.get("cold"));assert.notEqual(first.get("live"),next.get("live"));assert.equal(listings,2);
});

test("native archival is bounded, keeps recent and unreconciled inputs, and retries busy sessions",async t=>{
  const root=await mkdtemp(join(tmpdir(),"history-archive-"));t.after(()=>rm(root,{recursive:true,force:true}));
  const evidence:any[]=[];
  const checkpoint={id:digest(evidence),digest:digest(evidence),sourceIds:[],summary:"checked",createdAt:1,archive:"source"};
  const sessions:ControllerContextState["sessions"]=Array.from({length:45},(_,i)=>({id:"s"+i,startedAt:1,archivedAt:2,checkpoint}));
  const project:any={chatSessionId:"s44",assistant:{path:root},controller:{context:{sessions,captureSince:0}}};
  const calls:string[]=[];
  const host={controllerHistory:async(id:string)=>id==="s1"?[{id:"s1:1",role:"user",text:"pending input",time:3,input:true}]:[],
    archiveControllerSession:async(id:string)=>{calls.push(id);if(id==="s0")throw Error("active session");return true;}};
  const w={host,s:{account:{username:"owner"},triaged:[],paused:false,
    messages:[{controllerInput:{nativeReply:{sessionId:"s3",state:"pending"}}}],
    channelNotices:[{native:true,sessionId:"s2",state:"pending"}]},controller:{project},controllerSignal:new AbortController().signal,store:{save:async()=>{}}} as unknown as Workbench;
  await new ControllerArchive(root).put("sessions","checkpoint:"+checkpoint.id,evidence);
  await new ControllerSessions(w,project).history();
  assert.equal(calls.length,8);assert.ok(["s1","s2","s3"].every(id=>!calls.includes(id)));assert.ok(calls.every(id=>Number(id.slice(1))<13));
  assert.ok(sessions[0]!.nativeArchiveRetryAt);assert.equal(sessions[1]!.nativeArchivedAt,undefined);
  assert.ok(sessions[4]!.nativeArchivedAt);assert.equal(project.chatSessionId,"s44");
  assert.deepEqual(JSON.parse(await readFile(join(root,"context/sessions",digest("checkpoint:"+checkpoint.id)+".json"),"utf8")),evidence);
});
