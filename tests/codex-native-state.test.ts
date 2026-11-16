import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexHarness } from "../src/codex-harness.js";
import { codexInteraction } from "../src/codex-interactions.js";
import { CodexMirror } from "../src/codex-mirror.js";

test("persistent native runs isolate child completion, child approvals and stale controls", async (t) => {
  const root=await mkdtemp(join(tmpdir(),"codex-state-")), executable=join(root,"codex.mjs"), log=join(root,"rpc.jsonl");
  await writeFile(executable,`#!/usr/bin/env node
import {createInterface} from 'node:readline';import {appendFileSync} from 'node:fs';
const send=m=>process.stdout.write(JSON.stringify(m)+'\\n');let turn=0;
appendFileSync(${JSON.stringify(log)},JSON.stringify({args:process.argv.slice(2),ambient:process.env.AMR_CODEX_FIXTURE_AMBIENT})+'\\n');
createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line);appendFileSync(${JSON.stringify(log)},JSON.stringify(m)+'\\n');
 if(m.id===undefined||!m.method)return;
 if(m.method==='turn/start'){
  const id='parent-'+(++turn);send({id:m.id,result:{turn:{id}}});
  send({method:'turn/started',params:{threadId:'parent',turn:{id}}});
  send({method:'turn/started',params:{threadId:'child',turn:{id:'child-turn'}}});
  send({method:'item/completed',params:{threadId:'child',turnId:'child-turn',item:{id:'child-answer',type:'agentMessage',text:'CHILD_RESULT'}}});
  send({method:'turn/completed',params:{threadId:'child',turn:{id:'child-turn',status:'completed'}}});
  send({id:'child-question-'+turn,method:'mcpServer/elicitation/request',params:{threadId:'child',turnId:'child-turn'}});
  setTimeout(()=>{
   send({method:'item/completed',params:{threadId:'parent',turnId:id,item:{id:'answer-'+turn,type:'agentMessage',text:'PARENT_RESULT'}}});
   send({method:'turn/completed',params:{threadId:'parent',turn:{id,status:'completed'}}});
  },50);return;
 }
 send({id:m.id,result:m.method==='thread/start'?{thread:{id:'parent'}}:{}});
});`,{mode:0o700});
  const previous=process.env.AMR_CODEX_BIN,ambient=process.env.AMR_CODEX_FIXTURE_AMBIENT;
  process.env.AMR_CODEX_BIN=executable;process.env.AMR_CODEX_FIXTURE_AMBIENT="native-config-value";
  const harness=new CodexHarness();
  t.after(async()=>{harness.dispose();if(previous===undefined)delete process.env.AMR_CODEX_BIN;else process.env.AMR_CODEX_BIN=previous;if(ambient===undefined)delete process.env.AMR_CODEX_FIXTURE_AMBIENT;else process.env.AMR_CODEX_FIXTURE_AMBIENT=ambient;await new Promise(r=>setTimeout(r,100));await rm(root,{recursive:true,force:true});});
  let answered=0;
  const run=async()=>{
    let finish!: (r:any)=>void;const done=new Promise<any>(resolve=>{finish=resolve;});
    const control=await harness.start({id:"native",sessionId:"stable",root,cwd:root,model:{model:"fixture",baseURL:"https://unused.invalid",headers:{}},prompt:"fixture",images:[],
      message(){throw Error("presentation failed");},notification(){throw Error("presentation failed");},
      request:async(_method,_params,signal)=>{await new Promise(r=>setTimeout(r,80));assert.equal(signal.aborted,false,"parent completion must not abort a native child interaction");answered++;return {action:"accept",content:{}};},
      finished:async outcome=>{finish(outcome);},
    });return {control,done};
  };
  const first=await run();assert.equal((await first.done).result,"PARENT_RESULT");await first.control.settled;
  const second=await run();first.control();await assert.rejects(first.control.steer("stale"));
  await second.control.steer("native steering");assert.equal((await second.done).result,"PARENT_RESULT");await second.control.settled;
  await new Promise(r=>setTimeout(r,100));assert.equal(answered,2);
  const entries=(await readFile(log,"utf8")).trim().split("\n").map(line=>JSON.parse(line));
  assert.equal(entries.filter(e=>e.method==="initialize").length,1);
  assert.equal(entries.filter(e=>e.method==="thread/start").length,1);
  assert.equal(entries.filter(e=>e.method==="turn/interrupt").length,0);
  assert.equal(entries.find(e=>e.method==="turn/steer").params.expectedTurnId,"parent-2");
  assert.equal(entries[0].ambient,"native-config-value");
  assert.ok(!JSON.stringify(entries[0].args).includes("features."));
  assert.ok(!JSON.stringify(entries).includes("dynamicTools"));
  harness.release("stable");
});

test("native approval choices return the original Codex decisions and permission scopes", async () => {
  let label="规则",questions:any[]=[];
  const agent={ctx:{userQuestions:{ask:async(request:any)=>{questions=request.questions;return {answers:[{id:questions[0].id,selected:[label]}]};}}}};
  const signal=new AbortController().signal;
  const amendment={acceptWithExecpolicyAmendment:{execpolicy_amendment:["git","status"]}};
  label="应用规则 1";
  assert.deepEqual(await codexInteraction(agent,"item/commandExecution/requestApproval",{availableDecisions:[amendment,"cancel"],command:"git status",cwd:"/fixture"},signal),{decision:amendment});
  label="本会话允许";
  assert.deepEqual(await codexInteraction(agent,"item/permissions/requestApproval",{permissions:{network:{enabled:true}}},signal),{permissions:{network:{enabled:true}},scope:"session"});
  label="拒绝";
  assert.deepEqual(await codexInteraction(agent,"item/permissions/requestApproval",{permissions:{network:{enabled:true}}},signal),{permissions:{},scope:"turn"});
});

test("MCP form answers retain arrays, enum values, booleans and numeric validation", async () => {
  let attempts=0;
  const agent={ctx:{userQuestions:{ask:async(request:any)=>{
    attempts++;
    const field=(id:string)=>request.questions.find((q:any)=>q.id===id);
    assert.equal(field("regions").multiSelect,true);
    assert.deepEqual(field("regions").options.map((o:any)=>o.label),["华东 (east)","华西 (west)"]);
    return {answers:[
      {id:"scopes",selected:["read","write"]},
      {id:"regions",selected:["华东 (east)","华西 (west)"]},
      {id:"mode",selected:["正式 (prod)"]},
      {id:"enabled",selected:["否"]},
      {id:"optionalScopes",selected:[]},
      {id:"retries",selected:[],custom:attempts===1?"NaN":"2"},
    ]};
  }}}};
  const response=await codexInteraction(agent,"mcpServer/elicitation/request",{mode:"form",message:"选择本次权限",requestedSchema:{type:"object",required:["scopes","regions","mode","enabled","retries"],properties:{
    scopes:{type:"array",items:{type:"string",enum:["read","write"]},minItems:1},
    regions:{type:"array",items:{anyOf:[{const:"east",title:"华东"},{const:"west",title:"华西"}]},minItems:1},
    mode:{type:"string",oneOf:[{const:"prod",title:"正式"},{const:"test",title:"测试"}]},
    enabled:{type:"boolean"},retries:{type:"integer",minimum:0,maximum:3},
    optionalScopes:{type:"array",items:{type:"string",enum:["read","write"]},minItems:1},
    defaultScopes:{type:"array",items:{type:"string",enum:["read","write"]},minItems:1,default:["read"]},
  }}},new AbortController().signal);
  assert.equal(attempts,2,"invalid numeric input must be corrected before returning accept");
  assert.deepEqual(response,{action:"accept",content:{scopes:["read","write"],regions:["east","west"],mode:"prod",enabled:false,retries:2,defaultScopes:["read"]}});
});

test("presentation log failure never throws into Codex and native child records stay separate", () => {
  const records:any[]=[];
  const mirror=new CodexMirror({}, {turn:1,step:1},"fixture",(_s,type,data)=>{records.push({type,data});});
  mirror.threadId="parent";
  mirror.accept({method:"item/completed",params:{threadId:"child",item:{id:"child",type:"agentMessage",text:"CHILD"}}});
  assert.equal(records.at(-1).type,"plugin:amr-codex/subagent");
  const broken=new CodexMirror({}, {turn:1,step:1},"broken",()=>{throw Error("disk full");});
  assert.doesNotThrow(()=>{broken.accept({method:"item/completed",params:{item:{id:"answer",type:"agentMessage",text:"OK"}}});broken.end();});
  assert.equal(broken.healthy,false);
});
