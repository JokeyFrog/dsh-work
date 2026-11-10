import { ProjectMergeQueue } from "../src/project-merge-queue.js";
import { applyLinkedRequest } from "../src/pull-request-tracking.js";
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { randomUUID } from "node:crypto";
import { Workbench } from "../src/workbench.js";
import { Store } from "../src/store.js";
import { Cloud } from "../src/cloud.js";
import { projectRoute } from "../src/project-http.js";
import { applyFollowup } from "../src/controller-followup.js";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { TodoRow } from "../web/todo-row.js";
import { workProgress } from "../src/work-progress.js";
import type { Host, Todo, WorkProject } from "../src/types.js";

async function fixture(t: TestContext) {
  await mkdir(resolve('.runtime'), { recursive: true });
  const root = await mkdtemp(resolve('.runtime/todo-actions-unit-'));
  const host: Host = { available: true, projects: async () => [{ id: 'workspace', path: '/fixture', name: '测试' }], models: async () => [], openWorkspace: async () => 'workspace', triage: async () => [],
    start: async () => { throw new Error('Unexpected worker start'); }, observe: async () => ({ state: 'running' }) };
  const w = new Workbench(new Store(root), { call: async () => { throw new Error('Unexpected external call'); }, login: async () => {}, logout: async () => {}, importToken: async () => {} }, host, new Cloud(root), resolve('.'));
  w.s.account = { username: 'fixture', network: 'blue' }; w.s.owner = 'fixture';
  const project: WorkProject = { id: randomUUID(), name: '测试项目', target: { kind: 'local', workspaceId: 'workspace', path: '/fixture', name: '测试' }, assistant: { name: '助理', workspaceId: 'workspace', path: join(root, 'assistant'), model: 'fixture', provider: 'fixture' }, policies: [], botMessages: [], memory: '', createdAt: 1 };
  const controller: WorkProject = { ...project, id: randomUUID(), controller: { enabled: false, phase: 'idle', since: 1, maxWorkers: 1, intervalSeconds: 30, preferences: '', memories: [], rules: [] } };
  const todo: Todo = { id: 'ordinary', title: '设备测试', detail: '补充设备背景', projectId: project.id, target: project.target, messageIds: ['source'], senderId: 'sender', senderName: '来源', chatId: 'group', action: 'test', state: 'pending', createdAt: 1 };
  w.s.projects = [project, controller]; w.s.todos = [todo];
  const inputs: string[] = [];
  w.controller.run = async text => { inputs.push(text ?? ''); };
  t.after(async () => { w.stop(); await rm(root, { recursive: true, force: true }); });
  return { w, project, controller, todo, inputs };
}

test('failed execution exposes clarification, saves the answer and resumes only a read-only review', async t => {
  const {w,todo,controller,project}=await fixture(t);
  todo.controllerId=controller.id;todo.state='failed';todo.runId='rejected';
  todo.progression={phase:'review',inputKey:'rejected',errorKind:'execution'};
  w.s.runs.push({id:'rejected',projectId:project.id,todoIds:[todo.id],target:todo.target,state:'failed',createdAt:1,requestId:'rejected',
    progression:{phase:'execute',inputKey:'rejected',score:1,reason:'matched'},error:'宿主未接收请求'});
  applyFollowup(w,todo,{kind:'clarify',messageIds:[],questions:['是否继续修复重导冲突？']},[]);
  assert.deepEqual(todo.questions,['是否继续修复重导冲突？']);
  const html=renderToStaticMarkup(createElement(TodoRow,{todo,sourceTime:undefined,s:{...w.s,controllerActivities: [], workProgress:workProgress(w.s),hostAvailable:true,cloudConnected:false,botAuthenticated:true,mode:'fixture',arch:'test',downloads:[]},
    run:async()=>{},busy:false,selected:false,disabled:false,onSelect:()=>{},onExecute:()=>{}}));
  assert.match(html,/>回答澄清<\/button>/);
  await projectRoute(w,'controller/clarify',false,{id:todo.id,questions:todo.questions,answer:'同意在任务分支修复',requestId:randomUUID()});
  assert.equal(todo.state,'pending');assert.equal(todo.progression.phase,'review');
  assert.equal(todo.answers?.[0]?.questions[0],'是否继续修复重导冲突？');
  assert.equal(w.s.runs.length,1);assert.equal(w.s.runs[0]?.state,'failed');
});

test('report format variants recover real questions even after the model repair service failed', async t=>{
  const {w,todo,project,controller}=await fixture(t);
  todo.controllerId=controller.id;todo.state='failed';todo.runId='report';todo.action='change';
  todo.progression={phase:'review',inputKey:'report',errorKind:'report'};
  const question='协议如何升版？', polite='请确认协议如何升版？';
  const result='AMR_RESULT\n'+JSON.stringify({status:'ready',summary:'已定位旧正则',questions:[question],sourceQuestions:[polite],
    questionItems:[{id:'Q1',text:question,sourceText:polite}],nextStep:'确认后继续',evidence:['schema.py'],
    checks:[{criterion:'编码正确',passed:true,evidence:['schema.py','tests passed']}]});
  w.s.runs.push({id:'report',projectId:project.id,todoIds:[todo.id],target:todo.target,state:'done',createdAt:1,requestId:'report',result,
    progression:{phase:'execute',inputKey:'report',score:1,reason:'matched'},reportRepair:{state:'failed',error:'503'},
    delivery:{path:'/fixture/task',branch:'codex/work-task',targetBranch:'develop',remote:'https://example.test/task.git',state:'prepared',checks:[]}});
  const {repairProgressionReport}=await import('../src/controller-followup.js');
  await repairProgressionReport(w,todo,w.controllerSignal);
  assert.equal(todo.state,'pending');assert.equal(todo.progression.phase,'waiting');
  assert.deepEqual(todo.questions,[question]);assert.deepEqual(todo.sourceQuestions,[question]);
  assert.equal(w.s.runs[0]?.result,result);assert.equal(w.s.runs[0]?.delivery?.state,'prepared');
  await projectRoute(w,'controller/clarify',false,{id:todo.id,questions:[question],answer:'新建协议草稿后人工发布'});
  assert.equal(todo.answers?.length,1);assert.equal(todo.progression.evidencePending,true);
  assert.equal(w.s.runs.length,1);
});

test('recovering a confirmed project investigation replaces stale ownership questions without contacting the source', async t => {
  const {w, todo, project, controller} = await fixture(t);
  todo.controllerId = controller.id;
  todo.confirmedProject = {id:project.id, action:todo.action};
  todo.state = 'failed';
  todo.runId = 'preview-investigation';
  todo.questions = ['用例库属于哪个项目？'];
  todo.progression = {phase:'review', inputKey:'preview', errorKind:'report'};
  const question = '预览区要保留双栏对比吗？';
  const result = 'AMR_RESULT\n' + JSON.stringify({status:'ready', summary:'已在项目找到预览实现', questions:[question],
    questionItems:[{id:'layout', text:question, sourceText:'请确认预览布局。'}],
    nextStep:'确认展示方式', evidence:['preview.ts'], checks:[]});
  w.s.runs.push({id:todo.runId, projectId:project.id, todoIds:[todo.id], target:todo.target, state:'done', createdAt:1,
    requestId:'preview', result, progression:{phase:'investigate', inputKey:'preview', score:1, reason:'已确认归属'}});
  const {repairProgressionReport} = await import('../src/controller-followup.js');
  await repairProgressionReport(w, todo, w.controllerSignal);
  assert.equal(todo.progression.phase, 'waiting');
  assert.deepEqual(todo.questions, [question]);
  assert.deepEqual(todo.sourceQuestions, []);
  assert.deepEqual(todo.questionItems, [{id:'layout', text:question}]);
  assert.equal(todo.confirmedProject.id, project.id);
  assert.equal(w.s.runs.length, 1);
  assert.deepEqual(w.s.replies, []);
});

test('clarification cannot bypass uncertain runs, delivery publication or changed questions',async t=>{
  const {w,todo,project}=await fixture(t);
  todo.state='failed';todo.runId='barrier';todo.questions=['当前问题？'];
  todo.progression={phase:'review',inputKey:'barrier',errorKind:'uncertain'};
  const run={id:'barrier',projectId:project.id,todoIds:[todo.id],target:todo.target,state:'unknown' as const,createdAt:1,requestId:'barrier'};
  w.s.runs.push(run);
  await assert.rejects(projectRoute(w,'controller/clarify',false,{id:todo.id,answer:'继续'}),/执行需核对/);
  w.s.runs[0]!.state='done';
  for(const state of ['validating','publishing','submitted','failed'] as const){
    w.s.runs[0]!.delivery={path:'/fixture/task',branch:'codex/work-task',targetBranch:'develop',remote:'https://example.test/task.git',state,checks:[]};
    await assert.rejects(projectRoute(w,'controller/clarify',false,{id:todo.id,answer:'继续'}),/执行需核对/);
  }
  delete w.s.runs[0]!.delivery;
  await assert.rejects(projectRoute(w,'controller/clarify',false,{id:todo.id,questions:['旧问题？'],answer:'继续'}),/问题已更新/);
  assert.equal(todo.answers,undefined);assert.equal(w.s.runs.length,1);
});

test('ordinary todo can supply information directly without enabling or resuming followup', async t => {
  const { w, todo, controller, inputs } = await fixture(t);
  await projectRoute(w, 'controller/clarify', false, { id: todo.id, answer: '设备 A，完成条件是重连通过' });
  assert.equal(todo.controllerId, controller.id);
  assert.equal(todo.autoAdvance, undefined);
  assert.equal(todo.followupAction, undefined);
  assert.deepEqual(todo.requestMessageIds, ['source']);
  assert.equal(todo.requestAction, 'test');
  assert.deepEqual(inputs, []);
  assert.match(todo.answers![0]!.text, /设备 A/);
  todo.autoAdvance = false;
  await projectRoute(w, 'controller/clarify', false, { id: todo.id, answer: '追加背景' });
  assert.equal(todo.autoAdvance, false);
});

test('ordinary association explicitly confirms project and delegates, preserving original request', async t => {
  const { w, todo, project, controller } = await fixture(t);
  await projectRoute(w, 'controller/associate', false, { id: todo.id, targetProjectId: project.id });
  assert.equal(todo.controllerId, controller.id);
  assert.equal(todo.autoAdvance, true);
  assert.equal(todo.followupAction, 'test');
  assert.equal(todo.confirmedProject?.id, project.id);
  assert.deepEqual(todo.requestMessageIds, ['source']);
  todo.messageIds.push('supplement');
  await w.associateControllerTodo(todo.id, project.id);
  assert.deepEqual(todo.requestMessageIds, ['source']);
});

test('stale, foreign-controller and invalid submissions cannot enroll or delegate an item', async t => {
  const { w, todo, project, controller, inputs } = await fixture(t);
  await assert.rejects(projectRoute(w, 'controller/clarify', false, { id: todo.id, answer: ' ' }));
  assert.equal(todo.controllerId, undefined);
  for (const state of ['running', 'done', 'dismissed'] as const) {
    todo.state = state;
    await assert.rejects(projectRoute(w, 'controller/clarify', false, { id: todo.id, answer: '补充' }));
    await assert.rejects(w.associateControllerTodo(todo.id, project.id));
  }
  todo.state = 'pending'; todo.controllerId = 'another';
  await assert.rejects(projectRoute(w, 'controller/clarify', false, { id: todo.id, answer: '补充' }));
  await assert.rejects(w.associateControllerTodo(todo.id, project.id));
  delete todo.controllerId; w.s.projects = [project];
  await assert.rejects(projectRoute(w, 'controller/clarify', false, { id: todo.id, answer: '补充' }));
  await assert.rejects(w.associateControllerTodo(todo.id, project.id));
  w.s.projects.push(controller);
  await assert.rejects(w.associateControllerTodo(todo.id, controller.id));
  assert.equal(todo.autoAdvance, undefined);
  assert.equal(inputs.length, 0);
});

test('an answer is acknowledged and bound to the displayed questions while the model is busy', async t => {
  const { w, todo } = await fixture(t);
  todo.questions = ['导入是否只生成草稿？','未提交前是否可覆盖？'];
  w.controller.run = () => new Promise(() => {});
  const fields = {id:todo.id, answer:'两个都同意', requestId:randomUUID()};
  await Promise.race([
    projectRoute(w,'controller/clarify',false,fields),
    new Promise((_, reject) => setTimeout(() => reject(Error('waited for the model')),500)),
  ]);
  const saved = new Store(w.store.root); await saved.load();
  assert.deepEqual(saved.state.todos[0]?.answers?.[0]?.questions,todo.questions);
  assert.equal(saved.state.todos[0]?.answers?.[0]?.text,fields.answer);
  todo.state='running';
  await projectRoute(w,'controller/clarify',false,fields);
  assert.equal(todo.answers?.length,1);
});

test('restart recovers a queued answer from the old form onto its original todo exactly once', async t=>{
  const {w,todo,controller}=await fixture(t);
  todo.controllerId=controller.id;todo.questions=["是否保留草稿？","是否统一提交？"];todo.progression={phase:"waiting",inputKey:"old"};
  const m={id:randomUUID(),chatId:"bot:"+controller.id,senderId:"fixture",senderName:"fixture",own:false,seq:1,time:1,
    text:"补充待办 "+todo.id+"（"+todo.title+"）的回答：\n两个都同意"};
  w.s.messages.push(m,{...m,id:"foreign",senderId:"other"});
  await w.store.save();const copy=new Store(w.store.root);await copy.load();await copy.load();
  assert.equal(copy.state.todos[0]!.answers?.length,1);
  assert.deepEqual(copy.state.todos[0]!.answers?.[0],{id:m.id,at:1,text:"两个都同意",questions:todo.questions});
  assert.deepEqual(copy.state.triaged,[m.id]);assert.equal(copy.state.todos[0]!.progression?.evidencePending,true);
});

test('merge confirmation creates one native conversation in the opened DSH project', async t => {
  const {w, todo, project, controller} = await fixture(t);
  controller.controller!.enabled = true; todo.controllerId = controller.id;
  const mr = {url:'https://git.example.test/team/work/-/merge_requests/1', branch:'feature',
    targetBranch:'develop', commit:'a'.repeat(40), state:'open' as const, deployments:[]};
  applyLinkedRequest(todo, mr);
  const starts: unknown[][] = [];
  w.host.start = async (...args) => {
    starts.push(args);
    await args[4]('merge-session');
    return 'merge-session';
  };
  w.merges = new ProjectMergeQueue(w, async () => {}, async () => 'open');
  const request = {id:todo.id, requestId:randomUUID(), projectId:project.id, ...todo.pullRequest!};
  await projectRoute(w, 'todos/confirm-merge', false, request);
  await w.merges.tick();
  assert.equal(starts.length, 1, 'confirmation must start a DSH conversation instead of directly merging the repository');
  assert.equal(workProgress(w.s).runningTodos, 1);
  assert.equal(workProgress(w.s).pendingTodos, 0);
  assert.deepEqual(starts[0]![0], project.target);
  assert.deepEqual(starts[0]![1], project.assistant);
  assert.match(String(starts[0]![2]), /feature/);
  assert.match(String(starts[0]![2]), new RegExp(mr.commit));
  assert.match(String(starts[0]![2]), /允许.*解决冲突/);
  assert.match(String(starts[0]![2]), /独立工作(?:副本|树)/);
  assert.doesNotMatch(String(starts[0]![2]), /如版本变化、冲突.*停止|只允许合入此提交/);
  assert.equal(todo.mergeApprovals![0]!.sessionId, 'merge-session');
  await projectRoute(w, 'todos/confirm-merge', false, request);
  await w.merges.tick();
  assert.equal(starts.length, 1);
  const copy = new Store(w.store.root); await copy.load(); w.store.state = copy.state;
  await w.merges.tick();
  assert.equal(starts.length, 1, 'restart must observe the saved conversation without recreating it');
  const restored = w.s.todos[0]!;
  assert.equal(restored.mergeApprovals![0]!.sessionState, 'running');
  applyLinkedRequest(restored, {...mr, commit:'b'.repeat(40)});
  assert.equal(workProgress(w.s).runningTodos, 1, 'the original merge session remains active across a changed head');
  await assert.rejects(projectRoute(w, 'todos/confirm-merge', false,
    {...request, requestId:randomUUID(), commit:'b'.repeat(40)}), /核对先前/);
  w.host.observe = async () => ({state:'done', result:'已完成'});
  await w.merges.tick();
  assert.equal(restored.state, 'tracking', 'conversation completion alone is not proof of a merge');
  assert.equal(restored.mergeApprovals![0]!.sessionState, 'done');
  assert.equal(workProgress(w.s).runningTodos, 0);
  assert.equal(workProgress(w.s).pendingTodos, 1);
});

test('different approved merge conversations in the same project start in parallel and resume without duplicates', async t => {
  const {w, todo, project, controller} = await fixture(t);
  controller.controller!.enabled = true; todo.controllerId = controller.id;
  const mr = {url:'https://git.example.test/team/work/-/merge_requests/1', branch:'feature-one',
    targetBranch:'develop', commit:'a'.repeat(40), state:'open' as const, deployments:[]};
  applyLinkedRequest(todo, mr);
  const other: Todo = {...todo, id:'other-merge', title:'另一个分支'};
  applyLinkedRequest(other, {...mr, url:mr.url.replace('/1','/2'), branch:'feature-two', commit:'b'.repeat(40)});
  w.s.todos.push(other);
  const starts: string[] = [];
  w.host.start = async (_, __, ___, requestId, created) => {
    starts.push(requestId); const session = 'merge-' + requestId; await created(session); return session;
  };
  w.merges = new ProjectMergeQueue(w, async () => {}, async () => 'open');
  await projectRoute(w, 'todos/confirm-merge', false,
    {id:todo.id, requestId:randomUUID(), projectId:project.id, ...todo.pullRequest!});
  await w.merges.tick();
  assert.equal(starts.length, 1);
  w.s.runs.push({id:'other-work',requestId:'other-work',todoIds:['unrelated'],projectId:project.id,target:project.target,state:'running',createdAt:1});
  await projectRoute(w, 'todos/confirm-merge', false,
    {id:other.id, requestId:randomUUID(), projectId:project.id, ...other.pullRequest!});
  await w.merges.tick();
  assert.equal(starts.length, 2, 'both approved branches must start while the first session is still running');
  assert.equal(workProgress(w.s).runningTodos, 2);
  const copy = new Store(w.store.root); await copy.load(); w.store.state = copy.state;
  w.merges = new ProjectMergeQueue(w, async () => {}, async () => 'open');
  await Promise.all([w.merges.tick(), w.merges.tick()]);
  assert.equal(starts.length, 2, 'restart and overlapping ticks only observe each saved session');
  assert.equal(w.s.todos.filter(t => t.mergeApprovals?.at(-1)?.sessionState === 'running').length, 2);
});

test('closed projects and a changed review prevent the merge conversation from starting', async t => {
  const {w, todo, project, controller} = await fixture(t);
  controller.controller!.enabled = true; todo.controllerId = controller.id;
  const mr = {url:'https://git.example.test/team/work/-/merge_requests/1', branch:'feature',
    targetBranch:'develop', commit:'a'.repeat(40), state:'open' as const, deployments:[]};
  applyLinkedRequest(todo, mr);
  let inspected = 0;
  w.merges = new ProjectMergeQueue(w, async () => {}, async () => {
    inspected++;
    applyLinkedRequest(todo, {...mr, commit:'b'.repeat(40)});
    return 'open';
  });
  w.host.projects = async () => [];
  await projectRoute(w, 'todos/confirm-merge', false,
    {id:todo.id, requestId:randomUUID(), projectId:project.id, ...todo.pullRequest!});
  await w.merges.tick();
  assert.equal(inspected, 0);
  assert.equal(todo.mergeApprovals![0]!.state, 'queued');
  w.host.projects = async () => [{id:'workspace', path:'/fixture', name:'测试'}];
  todo.mergeApprovals![0]!.retryAt = 0;
  await w.merges.tick();
  assert.equal(inspected, 1);
  assert.equal(todo.mergeApprovals![0]!.state, 'rejected');
  assert.equal(todo.mergeApprovals![0]!.sessionId, undefined);
});

test('merge stays on the original todo, waits for human approval, then requires actual post-merge checks', async t=>{
  const {w,todo,project,controller}=await fixture(t);
  const mr={url:"https://git.example.test/team/work/-/merge_requests/1",branch:"codex/work-fix",targetBranch:"develop",
    commit:"a".repeat(40),state:"open" as const,deployments:[]};
  const merged={...mr,state:"merged" as const,mergeCommit:"b".repeat(40),productionReceipt:"deployment"};
  todo.controllerId=controller.id;controller.controller!.enabled=true; applyLinkedRequest(todo,mr);
  const target={projectId:project.id,url:mr.url,branch:mr.branch,targetBranch:mr.targetBranch,commit:mr.commit};
  const request={id:todo.id,requestId:randomUUID(),...target};
  let sends=0,checks=0,fail=true;
  w.host.start=async(_,__,___,____,created)=>{sends++;await created("merge-session");return "merge-session";};
  w.host.observe=async()=>({state:"done"});
  w.merges=new ProjectMergeQueue(w,async(_,__,sha,___,____,check)=>{
    assert.equal(sha,merged.mergeCommit); checks++;
    await check("target tests",!fail);if(fail)throw Error("验证未通过：target tests");
  },async()=>"open");
  await w.merges.tick();assert.equal(sends,0);assert.equal(checks,0);
  await assert.rejects(projectRoute(w,"todos/confirm-merge",false,{...request,commit:merged.mergeCommit}));
  assert.equal(todo.mergeApprovals,undefined);
  await Promise.all([1,2].map(()=>projectRoute(w,"todos/confirm-merge",false,request)));
  await w.merges.tick();assert.equal(sends,1);assert.equal(todo.mergeApprovals!.length,1);assert.equal(todo.mergeApprovals![0]!.state,"sent");
  assert.equal(todo.state,"tracking");assert.equal(checks,0);
  applyLinkedRequest(todo,merged); await w.merges.tick(); await w.merges.tick();assert.equal(todo.state,"tracking");
  assert.equal(todo.mergeVerification?.state,"failed");assert.equal(checks,1);
  fail=false;
  await projectRoute(w,"todos/retry-merge-validation",false,{id:todo.id,commit:merged.mergeCommit});
  await w.merges.tick();assert.equal(checks,2);assert.equal(sends,1);assert.equal(todo.state,"done");
  applyLinkedRequest(todo,{...merged,productionReceipt:undefined});assert.equal(todo.state,"done");
  applyLinkedRequest(todo,{...merged,mergeCommit:"c".repeat(40)});assert.equal(todo.state,"tracking");
});

test('a lost merge response never repeats automatically, externally merged work resumes after restart',async t=>{
  const {w,todo,project,controller}=await fixture(t);
  const mr={url:"https://git.example.test/team/work/-/merge_requests/7",branch:"feature",targetBranch:"develop",commit:"a".repeat(40),state:"open" as const,deployments:[]};
  todo.controllerId=controller.id;controller.controller!.enabled=true;applyLinkedRequest(todo,mr);
  let calls=0,checks=0;
  w.host.start=async(_,__,___,____,created)=>{calls++;await created("lost-session");throw Error("lost reply");};
  w.host.observe=async()=>({state:"done"});
  w.merges=new ProjectMergeQueue(w,
    async(_,__,___,____,_____,progress)=>{if(++checks===1)throw Error("fetch failed");await progress("tests",true);},async()=>"open");
  const fields={id:todo.id,requestId:randomUUID(),projectId:project.id,url:mr.url,branch:mr.branch,targetBranch:mr.targetBranch,commit:mr.commit};
  todo.autoAdvance=false;await assert.rejects(projectRoute(w,"todos/confirm-merge",false,fields));
  todo.autoAdvance=true;await projectRoute(w,"todos/confirm-merge",false,fields);await w.merges.tick();
  assert.equal(todo.mergeApprovals![0]!.state,"uncertain");await w.merges.tick();assert.equal(calls,1);
  await assert.rejects(projectRoute(w,"todos/confirm-merge",false,{...fields,requestId:randomUUID()}));
  todo.mergeApprovals![0]!.state="sending"; await w.store.save();
  const copy=new Store(w.store.root);await copy.load();w.store.state=copy.state;
  const restored=w.s.todos[0]!;assert.equal(restored.mergeApprovals![0]!.state,"uncertain");
  applyLinkedRequest(restored,{...mr,state:"merged",mergeCommit:"b".repeat(40)});
  await w.merges.tick();assert.equal(restored.mergeVerification?.state,"queued");
  await w.merges.tick();assert.equal(checks,1);
  restored.mergeVerification!.retryAt=0;await w.merges.tick();
  assert.equal(restored.state,"done");assert.equal(calls,1);assert.equal(checks,2);
});

test("a settled investigation can stay in pending for external repairs without starting another worker",async t=>{
  const {w,todo,controller,inputs}=await fixture(t);
  controller.controller!.enabled=true;todo.controllerId=controller.id;todo.action="investigate";
  todo.state="done";todo.progression={phase:"verified",inputKey:"original result"};
  await projectRoute(w,"todos/track-resolution",false,{id:todo.id});await projectRoute(w,"todos/track-resolution",false,{id:todo.id});
  assert.equal(todo.state,"tracking");assert.equal(todo.progression.inputKey,"original result");
  assert.equal(w.s.runs.length,0);assert.deepEqual(inputs,[]);
  assert.equal(w.s.events.filter(e=>e.title==="原调查继续跟踪项目修复").length,1);
});

test('replays an investigation with empty question metadata and supplies confirmed project identity to the worker', async t => {
  const {w, todo, project} = await fixture(t);
  const {repairProgressionReport} = await import('../src/controller-followup.js');
  const {readProgressionReport} = await import('../src/controller-progression.js');
  const {workerHandoff} = await import('../src/worker-handoff.js');
  const message = {id:'source', chatId:todo.chatId, seq:1, senderId:todo.senderId, senderName:'来源', time:1, text:'核对规则', own:false};
  w.s.messages.push(message);
  todo.confirmedProject = {id:project.id, action:todo.action};
  const prompt = JSON.stringify(await workerHandoff(w,todo,project));
  assert.ok(prompt.includes(project.id) && prompt.includes('/fixture'));
  todo.runId = 'original';
  todo.state = 'failed';
  todo.progression = {phase:'review', inputKey:'original', errorKind:'report'};
  const report = {status:'ready', questions:['目标项目？','哪个版本？'], questionItems:[], sourceQuestions:[],
    nextStep:'核实版本', summary:'已定位实现', evidence:['source.ts'], checks:[]};
  const result = 'AMR_RESULT\n' + JSON.stringify(report);
  w.s.runs.push({id:todo.runId, requestId:'r', todoIds:[todo.id], projectId:project.id, target:project.target,
    state:'done', createdAt:1, progression:{phase:'investigate',inputKey:'original',score:1,reason:'已确认'},result});
  await repairProgressionReport(w,todo,w.controllerSignal);
  assert.deepEqual(todo.progression.evidence,report.evidence);
  assert.deepEqual(todo.questions,report.questions);
  assert.equal(new Set(todo.questionItems?.map(q=>q.id)).size,2);
  assert.equal(todo.progression.phase,'waiting');
  assert.equal(w.s.runs.length,1);
  assert.deepEqual(w.s.replies,[]);
  assert.throws(()=>readProgressionReport('AMR_RESULT\n'+JSON.stringify({...report,questionItems:[{id:'one',text:report.questions[0]}]})),/问题标识/);
});

test('an evidenced wait consumes a report-only failure without another run or reply and keeps monitoring new evidence', async t => {
  const {w, todo, project,controller} = await fixture(t);
  const {advanceTodo,todoInputKey} = await import('../src/controller-progression.js');
  const {prepareAutomaticReply} = await import('../src/automatic-reply.js');
  const {todoStatus} = await import('../web/todo-status.js');
  controller.controller!.enabled = true;
  Object.assign(todo,{controllerId:controller.id,action:'investigate',state:'failed',runId:'original',feedbackOnly:true,
    answers:[{id:'a',text:'已答复',questions:[],at:1}],
    progression:{phase:'review',inputKey:'original',evidencePending:true,errorKind:'report'}});
  const run = {id:'original',requestId:'r',todoIds:[todo.id],projectId:project.id,target:project.target,state:'done' as const,
    createdAt:1,progression:{phase:'execute' as const,inputKey:'original',score:1,reason:'已确认'}};
  w.s.runs.push(run);
  const source = {id:'source',chatId:todo.chatId,seq:1,senderId:todo.senderId,senderName:'来源',time:1,text:'复测中',own:false};
  w.s.messages.push(source);
  w.s.chats.push({id:todo.chatId,name:'来源',kind:'direct',lastTime:1,latestSeq:1,preview:'',unread:0});
  const wait = {kind:'wait' as const,messageIds:['source'],detail:'等待来源复测结果'};
  for (const unsafe of [{errorKind:'execution'}, {errorKind:'uncertain'}, {errorKind:'delivery'}] as const) {
    const copy = structuredClone(todo);
    Object.assign(copy.progression!,unsafe);
    applyFollowup(w,copy,wait,[source]);
    assert.equal(copy.state,'failed');
  }
  applyFollowup(w,todo,{...wait,messageIds:[]},[]);
  assert.equal(todo.state,'failed');
  applyFollowup(w,todo,wait,[source]);
  assert.equal(todo.state,'pending');
  assert.equal(todo.progression?.phase,'waiting');
  assert.equal(todo.progression?.evidencePending,false);
  assert.equal(todo.progression?.errorKind,undefined);
  assert.equal(todo.progression?.waitKey,todoInputKey(todo));
  assert.equal(todoStatus(todo,{...w.s,controllerActivities: [], workProgress:workProgress(w.s),hostAvailable:true,cloudConnected:false,botAuthenticated:true,mode:'fixture',arch:'test',downloads:[]}).label,'等待后续反馈');
  todo.messageIds.push('new');
  assert.equal(await advanceTodo(w,todo),true);
  const proposal = {messageIds:['source'],text:'重复答复',confidence:1,claims:[{text:'重复',sourceIds:['source']}]};
  assert.equal((await prepareAutomaticReply(w,proposal,[source],[source],w.controllerSignal)).suppressed,true);
  assert.deepEqual(w.s.runs,[run]);
  assert.deepEqual(w.s.replies,[]);
});
