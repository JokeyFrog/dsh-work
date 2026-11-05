import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { randomUUID } from "node:crypto";
import { Workbench } from "../src/workbench.js";
import { Store } from "../src/store.js";
import { Cloud } from "../src/cloud.js";
import { projectRoute } from "../src/project-http.js";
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
