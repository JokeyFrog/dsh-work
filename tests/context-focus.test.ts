import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm,readFile} from "node:fs/promises";
import {privateFiles} from "./helpers/private-files.js";
import {tmpdir} from "node:os";
import {join,basename,dirname} from "node:path";
import {Store} from "../src/store.js";
import {assembleContext} from "../src/controller-context.js";
import {workerHandoff} from "../src/worker-handoff.js";

async function fixture(t:any){
  const root=await mkdtemp(join(tmpdir(),"context-focus-"));t.after(()=>rm(root,{recursive:true,force:true}));
  const store=new Store(root),s=store.state;
  s.account={username:"owner",network:"fixture"};
  const target={kind:"local" as const,workspaceId:"local",path:root,name:"算法平台"};
  const project:any={id:"project",name:"算法平台",target,assistant:{...target,provider:"fixture",model:"fixture"},profile:{summary:"算法测试"},createdAt:1,policies:[],botMessages:[],memory:""};
  const controller:any={...project,id:"controller",controller:{enabled:true,since:0,preferences:"",memories:[],context:{sessions:[]}}};
  s.projects=[controller,project];s.chats=[{id:"chat",name:"同事",kind:"direct",latestSeq:1,preview:"",unread:0,lastTime:Date.now()}];
  const message={id:"source",chatId:"chat",senderId:"alice",senderName:"Alice",seq:1,time:Date.now(),own:false,text:"复制算法输入按成员名逐行输出"};s.messages=[message];
  const todo:any={id:"todo",title:"复制算法输入",detail:"单参数算法复制格式需要调整",topic:"copy-input",action:"change",messageIds:[message.id],chatId:"chat",senderId:"alice",senderName:"Alice",projectId:project.id,controllerId:controller.id,target,state:"pending",createdAt:1,steps:[],suggestion:"",needsClarification:true,questions:["改哪个入口？"],acceptance:["复制文本逐行输出"],answers:[{id:"answer",at:2,questions:["改哪个入口？"],text:"只调整执行记录复制算法输入原文，兼容新旧两种参数形式"}]};s.todos=[todo];
  const w:any={store,s,controller:{project:controller},controllerSignal:new AbortController().signal,isTodoBlocked:()=>false};
  const native=()=>assembleContext(s,controller,[message],[],[],{limit:100000,ceiling:100000,complexity:"standard",count:value=>Math.ceil(JSON.stringify(value).length/4)});
  return {w,s,project,controller,todo,message,native};
}

test("native controller keeps the owner's saved answer with its mandatory linked todo",async t=>{
  const {native,todo}=await fixture(t);const input=native();
  assert.deepEqual((input.existingTodos.find((row:any)=>row.id===todo.id) as any).answers,todo.answers);
});

test("native thinking selects the current linked run instead of its obsolete reports",async t=>{
  const {s,todo,native}=await fixture(t);todo.runId="current";
  s.runs=[{id:"old",requestId:"old",todoIds:[todo.id],target:todo.target,state:"done",createdAt:1,result:"OLD_NATIVE_REPORT"},
    {id:"current",requestId:"current",todoIds:[todo.id],target:todo.target,state:"running",createdAt:2}];
  const input=native();assert.deepEqual(input.workHistory.map((r:any)=>r.id),["current"]);
  assert.doesNotMatch(JSON.stringify(input.workHistory),/OLD_NATIVE_REPORT/);
});

test("native thinking does not fill spare context with unrelated todos or execution reports",async t=>{
  const {s,todo,native}=await fixture(t);
  s.todos.push({...todo,id:"other",chatId:"other-chat",messageIds:["other-source"],title:"户外活动",detail:"UNRELATED_TODO_BODY",answers:[]});
  s.runs.push({id:"other-run",requestId:"other-request",todoIds:["other"],target:todo.target,state:"done",createdAt:1,result:"UNRELATED_EXECUTION_REPORT"});
  const input=native();assert.doesNotMatch(JSON.stringify(input.existingTodos),/UNRELATED_TODO_BODY/);assert.doesNotMatch(JSON.stringify(input.workHistory),/UNRELATED_EXECUTION_REPORT/);
});

test("worker brief puts the latest answer first and leaves unrelated deployment prose out",async t=>{
  const {w,todo,project}=await fixture(t);
  project.activity={checkedAt:1,unavailable:[],sources:{remoteRecords:[{id:"deployment-policy",summary:"deployment.md\n"+"UNRELATED_DEPLOYMENT_INSTRUCTIONS ".repeat(3000),document:{path:"deployment.md",commit:"a".repeat(40),excerpt:true,role:"policy"}}]}};
  const {prompt}=await workerHandoff(w,todo,project);
  assert.doesNotMatch(prompt,/UNRELATED_DEPLOYMENT_INSTRUCTIONS/);
  assert.ok(prompt.indexOf(todo.answers[0].text)<prompt.indexOf(todo.questions[0]));
  assert.ok(prompt.length<5000);
});

import {retrieveControllerRound} from "../src/controller-retrieval.js";
import {evidenceAspects} from "../src/controller-schema.js";
const result=()=>({answer:"已核对",handoff:"当前事项的证据已核对",items:[],memories:[],coverage:Object.fromEntries(evidenceAspects.map(key=>[key,{status:"not_needed",reason:"合成场景不涉及该方面",sourceIds:[]}]))});
function retrieval(w:any,project:any,control:any){
  w.packageRoot=process.cwd();
  w.host={control,reviewOwnerAttention:async()=>({needed:false,withinScope:true,questionsSupported:true,reviewSupported:true,reason:'合成场景核对当前已读证据'}),countTokens:(value:any)=>Math.ceil(JSON.stringify(value).length/4),controllerBudget:async()=>100000};
  w.localProjects=async()=>[{id:"local",name:project.name,path:project.target.path}];
  w.history=async()=>[];w.processMessages=async(_messages:any,action:any)=>action();w.controller.reportOutputFor=()=>()=>{};
}
const event=(todo:any)=>({id:"event",todoId:todo.id,kind:"todo_changed" as const,version:"fixture",createdAt:1,attempts:0,nextAttemptAt:1});

test("controller reads project document bodies only after selecting their index entry",async t=>{
  const {w,project,controller,message}=await fixture(t);
  const body="COPY_FORMAT_DOCUMENT_BODY ".repeat(150);
  project.activity={checkedAt:1,version:"v1",unavailable:[],sources:{remoteRecords:[{id:"doc",summary:body,document:{path:"copy-format.md",commit:"a".repeat(40),excerpt:true}}]}};
  let calls=0;retrieval(w,project,async(_a:any,json:string)=>{
    const input=JSON.parse(json);calls++;
    if(calls===1)return {...result(),contextRequests:[{kind:"project",id:project.id}]};
    if(calls===2){
      assert.equal(input.projectEvidenceCandidates[0].items[0].id,"doc");
      assert.doesNotMatch(JSON.stringify(input),/COPY_FORMAT_DOCUMENT_BODY/);
      return {...result(),contextRequests:[{kind:"projectEvidence",projectId:project.id,evidenceId:"doc"}]};
    }
    assert.equal(input.projectActivities[project.id].sources.remoteRecords[0].summary,body);return result();
  });
  await retrieveControllerRound(w,controller,[message],w.controllerSignal);assert.equal(calls,3);
});

test("a cited project index entry is read before resolving a lifecycle question",async t=>{
  const {w,project,controller,todo}=await fixture(t);
  project.activity={checkedAt:1,unavailable:[],sources:{remoteRecords:[{id:"doc",summary:"unread body",document:{path:"policy.md",commit:"a".repeat(40),excerpt:true,role:"policy"}}]}};
  let calls = 0;
  retrieval(w,project,async(_a:any,json:string)=>{
    const input=JSON.parse(json);
    if (++calls === 1) assert.equal(input.projectActivities[project.id].sources.remoteRecords,undefined);
    else assert.equal(input.projectActivities[project.id].sources.remoteRecords[0].summary,"unread body");
    return {...result(),lifecycleReview:{todoId:todo.id,summary:"核对事项",nextStep:"等待证据",needsAttention:false,followup:{kind:"wait",projectEvidenceIds:["doc"],messageIds:["source"]}}};
  });
  await retrieveControllerRound(w,controller,[],w.controllerSignal,event(todo));
  assert.equal(calls,2);
});

test("current run is preloaded once; historical execution reports require an explicit read",async t=>{
  const {w,s,todo,project,controller}=await fixture(t);todo.runId="current";
  s.runs=[{id:"current",todoIds:[todo.id],target:todo.target,requestId:"current",state:"done",createdAt:2,result:"CURRENT_REPORT"},
    {id:"old",todoIds:[todo.id],target:todo.target,requestId:"old",state:"done",createdAt:1,result:"OLD_REPORT_BODY"}];
  let calls=0;retrieval(w,project,async(_a:any,json:string)=>{
    const input=JSON.parse(json);calls++;
    if(calls===1){assert.deepEqual(input.workHistory.map((r:any)=>r.id),["current"]);assert.doesNotMatch(JSON.stringify(input),/OLD_REPORT_BODY/);return {...result(),contextRequests:[{kind:"run",id:"old"}]};}
    assert.equal(input.workHistory.find((r:any)=>r.id==="old").result,"OLD_REPORT_BODY");return {...result(),lifecycleReview:{todoId:todo.id,summary:"已核对当前和旧回执",nextStep:"等待后续",needsAttention:false}};
  });
  await retrieveControllerRound(w,controller,[],w.controllerSignal,event(todo));assert.equal(calls,2);
});

test("scoped project evidence still rejects a changed body before commit",async t=>{
  const {w,project,controller,message}=await fixture(t);project.activity={checkedAt:1,version:"v1",unavailable:[],sources:{remote:[{id:"commit",summary:"copy-format"}]}};
  let calls=0;retrieval(w,project,async()=>{
    if(++calls===1)return {...result(),contextRequests:[{kind:"project",id:project.id}]};
    project.activity.sources.remote[0].summary="changed evidence";return result();
  });
  await assert.rejects(retrieveControllerRound(w,controller,[message],w.controllerSignal),/项目记录已变化/);
});

import {projectActivityContext} from "../src/project-context.js";
import {noticeDeployment} from "../src/deployment-notice.js";

test("focused project evidence preserves newest failed and tied deployment receipts",async t=>{
  const {todo}=await fixture(t);const revision="a".repeat(40);
  const receipt=(id:string,at:string,status:string,summary:string)=>({id,summary,deployment:{environment:"production",revision,status,at}});
  const old=receipt("old","2026-11-09T01:00:00Z","success","old success");
  const good=receipt("new-good","2026-11-10T01:00:00Z","success","new success");
  const bad=receipt("new-failed","2026-11-10T01:00:00Z","failed","FAILURE_DETAIL ".repeat(100));
  const activity=projectActivityContext({checkedAt:1,unavailable:[],sources:{records:[old,good],remoteRecords:[bad]}});
  assert.deepEqual(activity.sources.records?.map(row=>row.id),["new-good"]);
  assert.equal(activity.sources.remoteRecords?.[0]?.summary,bad.summary);
  assert.equal(noticeDeployment(activity,todo,good.id),undefined);
  assert.equal(noticeDeployment(activity,todo,old.id),undefined);
});

test("long worker evidence stays complete and privately readable outside the brief",async t=>{
  const {w,todo,project}=await fixture(t), privateFile=privateFiles(t);const summary="PRIVATE_LONG_REPORT ".repeat(400);
  project.activity={checkedAt:1,unavailable:[],sources:{records:[{id:"report",summary,document:{path:"report.md",commit:"a".repeat(40),excerpt:true}}]}};
  const {prompt,evidenceFiles}=await workerHandoff(w,todo,project);
  assert.doesNotMatch(prompt,/PRIVATE_LONG_REPORT/);
  const saved=await Promise.all(evidenceFiles.map(async path=>({path,row:JSON.parse(await readFile(path,"utf8"))})));
  const path=saved.find(({row})=>row.value?.id==="report")!.path;
  assert.ok(prompt.includes(dirname(path)));
  const index=saved.find(({row})=>Array.isArray(row.value))!.row.value;
  assert.equal(index.find((row:any)=>row.id==="report").path,basename(path));
  assert.equal(JSON.parse(await readFile(path,"utf8")).value.summary,summary);
  await privateFile(path);
});

test("native thinking excludes another conversation's sent replies and project memory",async t=>{
  const {s,controller,native}=await fixture(t);
  s.replies.push({id:"other-reply",runId:"other",chatId:"other-chat",at:["bob"],text:"UNRELATED_SENT_REPLY",state:"sent"});
  controller.controller.memories=[{fact:"UNRELATED_PROJECT_RULE",messageIds:[],scope:"other-project"}];
  const input=native();assert.doesNotMatch(JSON.stringify(input),/UNRELATED_SENT_REPLY|UNRELATED_PROJECT_RULE/);
});

test("current run mutation or removal invalidates a lifecycle evidence round",async t=>{
  for(const removed of [false,true]){
  const {w,s,todo,project,controller}=await fixture(t);
  s.runs=[{id:"current",todoIds:[todo.id],target:todo.target,requestId:"current",state:"done",createdAt:2,result:"CURRENT_REPORT"}];
  retrieval(w,project,async()=>{if(removed)s.runs=[];else s.runs[0]!.result="changed report";return {...result(),lifecycleReview:{todoId:todo.id,summary:"stale",nextStep:"wait",needsAttention:false}};});
  await assert.rejects(retrieveControllerRound(w,controller,[],w.controllerSignal,event(todo)),/执行记录已变化/);
  }
});

test("reading a todo after its project restores only that todo's checked PR tracking",async t=>{
  const {w,todo,project,controller,message}=await fixture(t);
  project.activity={checkedAt:1,unavailable:[],sources:{},checkedRequestIds:[todo.id,"unrelated"],requests:{[todo.id]:{url:"https://example.invalid/mr/1",state:"merged"},unrelated:{url:"https://example.invalid/mr/2",state:"open",body:"UNRELATED_REQUEST_BODY"}}};
  let calls=0;retrieval(w,project,async(_a:any,json:string)=>{
    const input=JSON.parse(json);calls++;
    if(calls===1)return {...result(),contextRequests:[{kind:"project",id:project.id}]};
    if(calls===2){assert.deepEqual(input.projectActivities[project.id].requests,{});return {...result(),contextRequests:[{kind:"todo",id:todo.id}]};}
    assert.equal(input.projectActivities[project.id].requests[todo.id].state,"merged");
    assert.deepEqual(input.projectActivities[project.id].checkedRequestIds,[todo.id]);
    assert.doesNotMatch(json,/UNRELATED_REQUEST_BODY/);return result();
  });
  await retrieveControllerRound(w,controller,[message],w.controllerSignal);assert.equal(calls,3);
});


test("an index-only todo cannot supply sent replies or project memory to native thinking",async t=>{
  const {s,todo,controller,message}=await fixture(t);
  s.todos=Array.from({length:7},(_,i)=>({...todo,id:`match-${i}`,chatId:`chat-${i}`,projectId:`project-${i}`,
    title:"相同的复制问题",messageIds:[],answers:[]}));
  s.replies.push({id:"hidden",chatId:"chat-6",runId:"old",at:["alice"],state:"sent",text:"EXCLUDED_CHAT_RECEIPT"});
  controller.controller.memories=[{scope:"project-6",fact:"EXCLUDED_PROJECT_MEMORY",messageIds:[message.id]}];
  const context=assembleContext(s,controller,[],[],[],{limit:100000,ceiling:100000,complexity:"standard",count:value=>JSON.stringify(value).length},"复制");
  assert.equal(context.existingTodos.length,6);assert.equal((context.todoCandidates[0] as {id:string}).id,"match-6");
  assert.doesNotMatch(JSON.stringify(context),/EXCLUDED_CHAT_RECEIPT|EXCLUDED_PROJECT_MEMORY/);
});

test("todo previews stay unread and project citations are reconsidered after a real profile read",async t=>{
  const {w,todo,project,controller,message}=await fixture(t);
  for(const kind of ["todo","project"]){
    let calls=0;
    retrieval(w,project,async(_a:any,json:string)=>{
      const input=JSON.parse(json);calls++;
      if(kind==="todo" && calls===1)return {...result(),contextRequests:[{kind:"search",scope:"todos",query:"复制"}]};
      if(kind==="todo")assert.equal(input.todoCandidates[0].id,todo.id);
      if(kind==="project" && calls>1)assert.ok(input.projects.find((row:any)=>row.id===project.id).description);
      const value=result();
      return {...value,coverage:{...value.coverage,[kind==="todo"?"todos":"projects"]:{
        status:"checked",reason:"目录命中",sourceIds:[kind==="todo"?todo.id:project.id]}}};
    });
    if(kind==="todo")await assert.rejects(retrieveControllerRound(w,controller,[message],w.controllerSignal),/未读取的来源/);
    else {const round=await retrieveControllerRound(w,controller,[message],w.controllerSignal);assert.equal(calls,2);assert.ok(round.input.projects.find(row=>row.id===project.id)?.description);}
  }
});

test("review reads the final decision beyond fifteen follow-ups with bounded context", async t => {
  const {w,s,project,controller,todo,message}=await fixture(t);
  s.chats[0]!.kind="group";
  for(let seq=2;seq<=22;seq++) s.messages.push({...message,id:"reply-"+seq,seq});
  retrieval(w,project,async(_a:any,json:string)=>{
    const history=JSON.parse(json).history.map((m:any)=>m.id);
    for(const id of ["source","reply-2","reply-21","reply-22"]) assert.ok(history.includes(id),id);
    assert.equal(history.length,16);
    return {...result(),lifecycleReview:{todoId:todo.id,summary:"已核对定稿",nextStep:"待实施",needsAttention:false}};
  });
  await retrieveControllerRound(w,controller,[],w.controllerSignal,event(todo));
});
