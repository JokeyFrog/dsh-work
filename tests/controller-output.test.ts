import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attentionNotice, channelChunks, newTodoNotice, progressNotice } from '../src/controller-output.js';
import { controllerResultSchema } from '../src/controller-schema.js';
import { Store } from '../src/store.js';

test('Markdown progress keeps decisions and next steps without routing internals', () => {
  const text=progressNotice('检查 [组件]', '等待补充信息', '已定位失败位置', '回答后继续', ['预期值是多少？','是否保持现有兼容行为？']);
  assert.match(text,/^\*\*检查 \\\[组件\\\]\*\*/);
  assert.ok(text.includes('**需要确认**\n\n- 预期值是多少？\n- 是否保持现有兼容行为？'));
  assert.ok(text.endsWith('**下一步：** 回答后继续'));
  assert.ok(!progressNotice('任务','已验证').includes('需要确认'));
});

test('large intakes show a short list and an exact count of remaining new todos', () => {
  assert.equal(newTodoNotice(['任务一','任务二','任务三','任务四']),
    '**新增待办（4 项）**\n\n- 任务一\n- 任务二\n- 任务三\n\n其余 1 项见工作台「待办事项」。');
});

test('gateway chunks preserve paragraphs and Unicode without truncating explicit detail requests', () => {
  const input='**结论**\n\n'+('一段说明😀'.repeat(180)+'\n\n').repeat(8)+'**需要确认**\n\n- 请决定下一步。';
  const chunks=channelChunks(input);
  assert.ok(chunks.length>1);
  assert.equal(chunks.map(c=>c.text).join(''),input);
  for(const c of chunks){assert.ok(c.text.length<=3000);assert.equal(Buffer.from(c.text).toString('utf8'),c.text);}
  assert.ok(chunks.at(-1)!.text.includes('请决定下一步'));
});

test('long code blocks close and reopen with their language in each gateway frame', () => {
  const code=Array.from({length:260},(_,i)=>`const value${i} = ${i};`).join('\n');
  const chunks=channelChunks('```ts\n'+code+'\n```');
  assert.ok(chunks.length>1);
  for(const c of chunks){assert.ok(c.text.startsWith('```ts\n'));assert.ok(c.text.endsWith('```'));assert.ok(c.text.length<=3000);}
  const restored=chunks.map(c=>c.text.slice(6,-3).replace(/\n$/,'')).join('');
  assert.equal(restored,code);
});

test('upgrade cancels unsent DSH inputs and continuation chunks without deleting local history or sent receipts', async t => {
  const root=await mkdtemp(join(tmpdir(),'controller-output-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const store=new Store(root);
  const notice=(id:string,text:string,state:'pending'|'queued'='pending')=>({id,text,state,projectId:'p',appId:'bot',generation:'g',native:false,createdAt:Date.now()});
  store.state.channelNotices=[
    notice('g:conversation:s:1:0','我 · DSH\n私有输入'),
    notice('g:conversation:s:1:16000','私有续段'),
    notice('g:conversation:s:2:0','我 · DSH\n已经入队的旧输入','queued'),
    notice('g:conversation:s:2:16000','仍未发出的续段'),
    notice('g:conversation:s:3:0','主控\n正常答复'),
    notice('g:conversation:s:4:0','**进展**\n\n事项复核','queued'),
    notice('g:conversation:s:4:2800','消息流水续段'),
    notice('g:conversation:s:5:0','主控记录\n旧工作日志'),
    notice('g:conversation:s:3:2800','**进展**\n\n答复的续段'),
  ];
  await store.save();await store.load();await store.load();
  assert.deepEqual(store.state.channelNotices!.map(n=>n.state),['cancelled','cancelled','queued','cancelled','pending','queued','cancelled','cancelled','pending']);
  assert.deepEqual(store.state.channelNotices!.map(n=>n.text),['','','我 · DSH\n已经入队的旧输入','','主控\n正常答复','**进展**\n\n事项复核','','','**进展**\n\n答复的续段']);
});

test('owner notices lead with the concrete issue and contact, then context and the decision', () => {
  const attention = {summary:'回归验收版本待确认。', counterpart:'张工',
    reason:'张工反馈两个在测版本的字段定义不同。已核对报告，验收口径尚未统一。', action:'请确认按哪个版本验收，以及是否补跑旧版用例。'};
  assert.equal(attentionNotice(attention), '**回归验收版本待确认。**\n\n对接用户：张工\n\n张工反馈两个在测版本的字段定义不同。已核对报告，验收口径尚未统一。\n\n**待你决策**\n\n请确认按哪个版本验收，以及是否补跑旧版用例。');
  assert.equal(controllerResultSchema.safeParse({answer:'',items:[],memories:[],ownerAttention:attention}).success,true);
  for (const field of ['summary','counterpart','reason','action']) {
    const incomplete = {...attention};
    Reflect.deleteProperty(incomplete,field);
    assert.equal(controllerResultSchema.safeParse({answer:'',items:[],memories:[],ownerAttention:incomplete}).success,false);
  }
});
