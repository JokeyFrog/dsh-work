// Audit-only fixture: synthetic native events over the installed DSH Session SDK.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {CodexMirror} from '../src/codex-mirror.js';
import {reduceCodexItem} from '../src/codex-chat-state.js';
const sdk=resolve(process.env.DSH_SDK ?? '.runtime/dsh-sdk/dsh/node_modules');
const {Session,appendPluginRecord}=await import(pathToFileURL(sdk+'/@deepseek-ai/dsh-session/lib/index.js').href);
const data=JSON.parse(await readFile('.runtime/native-chat-compat/native-evidence.json','utf8'));
const boundary=data.history.findIndex((e:any)=>e.type==='plugin:amr-codex/start');
if(boundary<0)throw Error('Run tests/dsh-codex-contract.mjs before generating audit cases');
await mkdir('.runtime/codex-compat-audit',{recursive:true});
const prefix=data.history.slice(0,boundary);
const png='iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGMIaFhAEmIY1TCqYfhqAABUDXAQ1mqW8wAAAABJRU5ErkJggg==';
await writeFile('.runtime/codex-compat-audit/view.png',Buffer.from(png,'base64'));
const started=(item:any)=>({method:'item/started',params:{threadId:'audit-thread',turnId:'audit-turn',item}});
const completed=(item:any)=>({method:'item/completed',params:{threadId:'audit-thread',turnId:'audit-turn',item}});
const wait = { waitId:"d039d396-5b9b-45c6-ba14-efc3c096a982", since:Date.now()-15000, nextAt:Date.now()+3600000, attempt:2, phase:"delay", waiting:true };
const gatewayError = {
  message: 'Reconnecting... 1/5',
  additionalDetails: 'unexpected status 502 Bad Gateway: DSH Responses API 请求失败，请检查模型配置或连接, url: http://127.0.0.1:6217/v1/responses',
  codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: 502 } },
};
const retry = {method:'error',params:{threadId:'audit-thread',error:gatewayError,willRetry:true}};
const finalError = {...gatewayError, message: '模型网关连接失败'};
const mcpFailure = { method: 'mcpServer/startupStatus/updated', params: {
  threadId: 'audit-thread', name: 'fixture-mcp', status: 'failed',
  error: 'MCP startup failed: handshaking with MCP server failed: your session has expired or your credentials have changed.\nPlease reauthenticate.',
} };
const closeReasons: Record<string, object> = {
  'native-failed': {kind:'error',error:{code:'CODEX',message:JSON.stringify(finalError)}},
  'native-stopped': {kind:'aborted',reason:{kind:'user'}},
  'native-exited': {kind:'error',error:{code:'CODEX',message:'Codex CLI 已退出，尚未取得本轮完成回执，请核对执行记录\n{"level":"ERROR","target":"app_server"}'}},
};
const advice = [
 'Skill descriptions were shortened to fit the skills context budget. Codex can still see every skill, but some descriptions are shorter. Disable unused skills or plugins to leave more room for the rest.',
 'Heads up: Long threads and multiple compactions can cause the model to be less accurate. Start a new thread when possible to keep threads small and targeted.',
];
const continuationNotices = [
 ...advice.map(message => ({method:'warning',params:{threadId:'audit-thread',message}})),
 {method:'warning',params:{threadId:'audit-thread',message:'需重新连接模型服务'}},
 {method:'guardianWarning',params:{threadId:'audit-thread',message:'请核对操作权限'}}, mcpFailure,
];
const cases:any={
 'continuation-notices':continuationNotices,
 'warnings':[
  {method:'warning', params:{threadId:'audit-thread', message:'Skill descriptions were shortened to fit the skills context budget.'}},
  mcpFailure, {...mcpFailure, params:{...mcpFailure.params, threadId:null}},
  {...mcpFailure, params:{...mcpFailure.params, error:'Connection timed out'}},
  {...mcpFailure, params:{...mcpFailure.params, threadId:'child'}},
  completed({id:'reply', type:'agentMessage', text:'已读取项目配置，接下来核对服务连接。', phase:'commentary'}),
 ],
 'async-questions':[
  completed({id:'ask',type:'agentMessage',phase:'commentary',delivery:'async',text:'请选择本轮验证范围。',questions:[{title:'验证范围',options:['界面','协议']},{title:'补充要求',options:null}]}),
  {method:'warning',params:{threadId:'audit-thread',message:'核对模型服务设置'}},
  {method:'thread/status/changed',params:{threadId:'child',status:{type:'active',activeFlags:['waitingOnApproval']}}},
  {method:'guardianWarning',params:{threadId:'child',message:'子线程需要审批'}},
  {method:'item/completed',params:{threadId:'child',item:{id:'child-q',type:'agentMessage',delivery:'async',questions:[{title:'子线程问题',options:['子选项']}],text:'子线程进展'}}},
 ],
 'child-wait':[{method:'thread/started',params:{thread:{id:'audit-child',agentNickname:'分析员'}}},{method:'amr/retry503',params:{threadId:'audit-child',turnId:'child-turn',...wait}}],
 'collaboration':[completed({id:'collab',type:'collabAgentToolCall',tool:'spawnAgent',status:'completed',senderThreadId:'audit-thread',receiverThreadIds:['audit-child'],prompt:'AUDIT_COLLAB_TASK',agentsStates:{'audit-child':{status:'completed',message:'AUDIT_COLLAB_RESULT'}}}),
   {method:'thread/started',params:{thread:{id:'audit-child',agentNickname:'分析员'}}},
   {method:'item/completed',params:{threadId:'audit-child',item:{id:'child-answer',type:'agentMessage',text:'AUDIT_CHILD_RESULT'}}},
   {method:'turn/completed',params:{threadId:'audit-child',turn:{status:'completed'}}}],
 'image-view':[completed({id:'image-view',type:'imageView',path:resolve('.runtime/codex-compat-audit/view.png')})],
 'image-generation':[completed({id:'image-generation',type:'imageGeneration',status:'completed',result:png,revisedPrompt:'AUDIT_GENERATED_IMAGE'})],
 'native-error':[{method:'error',params:{threadId:'audit-thread',error:{message:'AUDIT_NATIVE_ERROR',codexErrorInfo:'contextWindowExceeded'},willRetry:false}}],
 'native-recovered':[{method:'error',params:{threadId:'audit-thread',error:{message:'AUDIT_NATIVE_RECOVERED'},willRetry:true}},{method:'turn/completed',params:{threadId:'audit-thread',turn:{id:'recovery-turn',status:'completed'}}}],
 'relay-wait':[{method:'amr/retry503',params:{threadId:'audit-thread',turnId:'audit-turn',...wait}}],
 'relay-continues':[{method:'amr/retry503',params:{threadId:'audit-thread',turnId:'audit-turn',waiting:true}},{method:'amr/retry503',params:{threadId:'audit-thread',turnId:'audit-turn',waiting:false}}],
 'native-retry':[retry],
 'native-failed':[retry,{method:'turn/completed',params:{threadId:'audit-thread',turn:{id:'audit-turn',status:'failed',error:finalError}}}],
 'native-stopped':[retry],
 'native-exited':[retry],
 'plan-stream':[started({id:'plan',type:'plan',text:''}),{method:'item/plan/delta',params:{threadId:'audit-thread',turnId:'audit-turn',itemId:'plan',delta:'AUDIT_PLAN_DRAFT'}}],
 'plan-complete':[completed({id:'plan',type:'plan',text:'AUDIT_PLAN_DRAFT'})],
 'turn-diff-large':[{method:'turn/diff/updated',params:{threadId:'audit-thread',turnId:'turn-1',diff:'+完整行😀\n'.repeat(8192)}}],
 'turn-diff':[
  {method:'turn/diff/updated',params:{threadId:'audit-thread',turnId:'turn-1',diff:'+OLD_SNAPSHOT'}},
  {method:'turn/diff/updated',params:{threadId:'audit-thread',turnId:'turn-1',diff:'diff --git a/demo.ts b/demo.ts\n-code()\n+reviewed()'}},
  {method:'turn/diff/updated',params:{threadId:'child',turnId:'child-turn',diff:'+子线程补丁😀\n'.repeat(512)+'+CHILD_CHANGE'}},
 ],
 'plan-progress':[{method:'turn/plan/updated',params:{threadId:'audit-thread',turnId:'audit-turn',explanation:'AUDIT_PLAN_PROGRESS',plan:[{step:'AUDIT_PLAN_PROGRESS',status:'inProgress'}]}}],
 'mcp-image':[completed({id:'mcp-image',type:'mcpToolCall',server:'fixture',tool:'screenshot',status:'completed',arguments:{},result:{content:[{type:'text',text:'AUDIT_MCP_IMAGE'},{type:'image',mimeType:'image/png',data:png}]},error:null,durationMs:1})],
 'mcp-progress':[started({id:'mcp-progress',type:'mcpToolCall',server:'fixture',tool:'scan',status:'inProgress',arguments:{},result:null,error:null,durationMs:null}),{method:'item/mcpToolCall/progress',params:{threadId:'audit-thread',turnId:'audit-turn',itemId:'mcp-progress',message:'AUDIT_MCP_PROGRESS'}}],
};
const observations:any={};data.auditCases ??= {};
for(const [name,events]of Object.entries(cases)){
 const s=Session.create('audit-'+name,prefix);
 const mirror=new CodexMirror(s,{turn:data.history[boundary].data.turn,step:data.history[boundary].data.step},'audit-'+name,appendPluginRecord);mirror.threadId='audit-thread';
 for(const event of events as any[])mirror.accept(event);await mirror.whenIdle();
 if (name === 'continuation-notices') {
   const {turn, step} = data.history[boundary].data;
   s.append('step/end', {turn, step}); s.append('turn/end', {turn, reason:{kind:'completed'}});
   const next = {turn:turn + 1, step:1};
   s.append('turn/start', {turn:next.turn}); s.append('step/start', next);
   const followup = new CodexMirror(s, next, 'audit-followup', appendPluginRecord);
   followup.threadId = 'audit-thread';
   for (const event of continuationNotices) followup.accept(event);
   await followup.whenIdle();
 }
 if (closeReasons[name]) {
   const {turn, step} = data.history[boundary].data;
   s.append('step/end', {turn, step});
   s.append('turn/end', {turn, reason:closeReasons[name]});
 }
 const history=s.snapshotEvents();
 data.auditCases[name]={history,trace:history.map((event:any)=>({kind:'durable',event}))};
 const itemRecords=history.filter((e:any)=>e.type==='plugin:amr-codex/item');
 let state;for(const record of itemRecords)for(const event of record.data.events)state=reduceCodexItem(state,event);
 observations[name]={itemRecords:itemRecords.length,item:state?.item,status:state?.status};
}
await writeFile('.runtime/native-chat-compat/native-evidence.json',JSON.stringify(data));
await writeFile('.runtime/codex-compat-audit/ui-state-probe.json',JSON.stringify(observations,null,2));
console.log(JSON.stringify(Object.fromEntries(Object.entries(observations).map(([name,value]:any)=>[name,{itemRecords:value.itemRecords,text:value.item?.text,progress:value.item?.message}]))));
