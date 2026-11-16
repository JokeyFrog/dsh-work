import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attentionNotice, channelChunks, newTodoNotice, progressNotice } from '../src/controller-output.js';
import { controllerResultCandidate, controllerResultSchema } from '../src/controller-schema.js';
import { Store } from '../src/store.js';

test('a no-reply model result can omit blank optional text without changing its reason or confidence', () => {
  const value={answer:'',items:[],memories:[],replyReview:[{messageIds:['request'],text:'  ',claims:[],reason:'已答复且没有新增内容',confidence:.42}]};
  const original=structuredClone(value),result=controllerResultSchema.parse(controllerResultCandidate(value));
  assert.equal(result.replyReview![0]!.text,undefined);assert.equal(result.replyReview![0]!.claims,undefined);
  assert.equal(result.replyReview![0]!.reason,value.replyReview[0]!.reason);assert.equal(result.replyReview![0]!.confidence,.42);assert.deepEqual(value,original);
  for(const row of [{...value.replyReview[0],text:'有实际正文'},{...value.replyReview[0],messageIds:[]}])
    assert.equal(controllerResultSchema.safeParse(controllerResultCandidate({...value,replyReview:[row]})).success,false);
});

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

test('owner notices render the need, ordered recommendation and each decision as separate Markdown blocks', () => {
  const attention = {summary:'DDL [版本] 归档待确认', counterpart:'调度同事', need:'按实际版本归档。',
    reason:'环境会升级。\n指纹不能确定版本。', recommendation:['优先按升级事件中的版本归档，避免错归。','核实事件中的版本字段。'],
    action:'是否同意按事件归档？\r\n\n谁能提供事件样例？'};
  assert.equal(attentionNotice(attention), [
    '### DDL \\[版本\\] 归档待确认', '**对接用户**　调度同事', '**需求**　按实际版本归档。',
    '**当前卡点**　环境会升级。  \n指纹不能确定版本。', '**推荐方案**',
    '1. 优先按升级事件中的版本归档，避免错归。\n2. 核实事件中的版本字段。', '**需要你确认**',
    '- 是否同意按事件归档？\n- 谁能提供事件样例？',
  ].join('\n\n'));
  const candidate = {answer:'',items:[],memories:[],ownerAttention:attention};
  assert.equal(controllerResultSchema.safeParse(candidate).success,true);
  for (const field of Object.keys(attention)) {
    const incomplete = {...attention};
    Reflect.deleteProperty(incomplete,field);
    assert.equal(controllerResultSchema.safeParse({...candidate,ownerAttention:incomplete}).success,false);
  }
  for (const recommendation of [[], [' '], ['一','二','三','四']]) {
    assert.equal(controllerResultSchema.safeParse({...candidate,ownerAttention:{...attention,recommendation}}).success,false);
  }
});
