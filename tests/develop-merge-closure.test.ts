import test from "node:test";
import assert from "node:assert/strict";
import { validateTodoTransitions, applyTodoTransition } from "../src/controller-closure.js";
import { controllerResultSchema } from "../src/controller-schema.js";
import type { Message, Todo, State } from "../src/types.js";
import type { Workbench } from "../src/workbench.js";
import type { MergeDiff } from "../src/project-activity.js";

function scenario() {
  const now=Date.now();
  const message={id:"source",chatId:"chat",senderId:"alice",time:now-1000,text:"修复重连",seq:1,own:false} as Message;
  const todo={id:"todo",state:"pending",controllerId:"controller",projectId:"project",chatId:"chat",senderId:"alice",messageIds:[message.id],acceptance:["重连恢复"],autoAdvance:true} as Todo;
  const diff:MergeDiff={id:"diff",projectId:"project",candidateId:"merge",revision:"a".repeat(40),excerpt:"+reconnect()",
    developMerge:{url:"https://example.test/team/repo/-/merge_requests/1",sourceBranch:"fix/reconnect",targetBranch:"develop",commit:"a".repeat(40),targetHead:"b".repeat(40),mergedAt:new Date(now-500).toISOString()}};
  const s={account:{username:"owner"},todos:[todo],runs:[],messages:[message],replies:[],lastSync:now} as unknown as State;
  const w={s,controller:{project:{id:"controller"}},isTodoBlocked:()=>false} as unknown as Workbench;
  const checked={status:"checked",reason:"已核对",sourceIds:[diff.id]};
  const result=controllerResultSchema.parse({answer:"已合入并完成",items:[],memories:[],coverage:Object.fromEntries(
    ["conversation","history","todos","projects","execution","preferences","attachments","conflicts"].map(key=>[key,checked])),
    todoTransitions:[{todoId:todo.id,kind:"close",reason:"原验收条件完成且已合入 develop",messageIds:[message.id],projectMerge:{diffId:diff.id,criteria:[{text:"重连恢复",reason:"差异实现重连",sourceIds:[diff.id]}]}}]});
  return {w,s,todo,diff,message,result,now,validate:()=>validateTodoTransitions(w,result,[...s.messages],new Set([todo.id]),now,undefined,[diff])};
}

for(const state of ["pending","failed","tracking","done"] as const) test(`completed develop branch closes ${state} without a chat resolution or seven-day wait`,()=>{
  const f=scenario();f.todo.state=state;
  const [transition]=f.validate();applyTodoTransition(f.todo,transition!.decision,transition!.actor,f.now);
  assert.equal(f.todo.state,"closed");assert.equal(f.todo.closure?.projectMerge?.diffId,f.diff.id);
  assert.equal(f.todo.messageIds[0],f.message.id);assert.equal(f.todo.transitions?.length,1);
});

for(const kind of ["no-diff","other-project","other-target","missing-criteria","wrong-criteria","extra-criteria","unknown-source","questions","notification","feedback","running","queued","unknown","sync","image","paused","unverified-delivery"] as const)
  test(`merge closure keeps work open with ${kind}`,()=>{
    const f=scenario();
    if(kind==="no-diff")delete f.diff.developMerge;
    if(kind==="other-project")f.diff.projectId="other";
    if(kind==="other-target")f.diff.developMerge!.targetBranch="main" as "develop";
    if(kind==="missing-criteria")f.todo.acceptance=[];
    if(kind==="wrong-criteria")f.todo.acceptance=["生产部署通过"];
    if(kind==="extra-criteria")f.todo.acceptance!.push("业务复测通过");
    if(kind==="unknown-source")f.result.todoTransitions![0]!.projectMerge!.criteria[0]!.sourceIds.push("unread");
    if(kind==="questions")f.todo.questions=["复测结果？"];
    if(kind==="notification")f.todo.deploymentNotice={messageId:f.message.id,quote:"上线后通知"};
    if(kind==="feedback")f.todo.feedbackOnly=true;
    if(["running","queued","unknown"].includes(kind))f.s.runs.push({id:"run",todoIds:[f.todo.id],state:kind} as State["runs"][number]);
    if(kind==="sync")f.s.lastSync=f.now-600000;
    if(kind==="image")f.message.attachment={key:"image",source:"im",kind:"image",name:"error.png",size:1,fileId:"file"};
    if(kind==="paused")f.todo.autoAdvance=false;
    if(kind==="unverified-delivery")f.todo.pullRequest={url:f.diff.developMerge!.url,branch:"fix/reconnect",targetBranch:"develop",commit:f.diff.revision};
    assert.throws(f.validate);assert.equal(f.todo.state,"pending");assert.equal(f.todo.closure,undefined);
  });

test("merge closure rejects a known but unread later conversation and an absent original source",()=>{
  const f=scenario();f.s.messages.push({...f.message,id:"later",seq:2,time:f.now,text:"仍然断连"});
  assert.throws(()=>validateTodoTransitions(f.w,f.result,[f.message],new Set([f.todo.id]),f.now,undefined,[f.diff]),/完整读取/);
  f.todo.messageIds.push("missing-original");assert.throws(f.validate,/完整读取/);
});
