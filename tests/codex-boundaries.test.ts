import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {connect} from 'node:net';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {CodexHarness} from '../src/codex-harness.js';
import {codexRelay} from '../src/codex-relay.js';
import {codexInteraction} from '../src/codex-interactions.js';
import {codexQuestionPolicy} from '../src/codex-question.js';
import {CodexMirror} from '../src/codex-mirror.js';
import {reduceCodexItem,codexImages} from '../src/codex-chat-state.js';

test('cancellation during admission prevents submission; cancellation while awaiting ACK interrupts exactly once',async t=>{
 const root=await mkdtemp(join(tmpdir(),'codex-cancel-')),executable=join(root,'codex.mjs'),log=join(root,'rpc.jsonl');
 await writeFile(executable,`#!/usr/bin/env node
import {createInterface} from 'node:readline';import {appendFileSync} from 'node:fs';
const send=m=>process.stdout.write(JSON.stringify(m)+'\\n');
createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);appendFileSync(${JSON.stringify(log)},line+'\\n');if(m.id===undefined||!m.method)return;
if(m.method==='thread/start'){send({id:m.id,result:{thread:{id:'parent'}}});return;}
if(m.method==='turn/start'){setTimeout(()=>{send({id:m.id,result:{turn:{id:'late-turn'}}});send({method:'turn/started',params:{threadId:'parent',turn:{id:'late-turn'}}});},80);return;}
if(m.method==='review/start'){
 send({method:'turn/started',params:{threadId:'parent',turn:{id:'reviewer'}}});
 send({method:'turn/completed',params:{threadId:'parent',turn:{id:'reviewer',status:'interrupted'}}});
 setTimeout(()=>{
  send({id:m.id,result:{turn:{id:'review-parent'},reviewThreadId:'parent'}});
  send({method:'item/completed',params:{threadId:'parent',turnId:'review-parent',item:{type:'exitedReviewMode',id:'review',review:'canonical review'}}});
  send({method:'turn/completed',params:{threadId:'parent',turn:{id:'review-parent',status:'completed'}}});
 },20);return;
}
if(m.method==='turn/interrupt')send({method:'turn/completed',params:{threadId:'parent',turn:{id:'late-turn',status:'interrupted'}}});
send({id:m.id,result:{}});});`,{mode:0o700});
 const prior=process.env.AMR_CODEX_BIN;process.env.AMR_CODEX_BIN=executable;
 const harness=new CodexHarness();t.after(async()=>{harness.dispose();if(prior===undefined)delete process.env.AMR_CODEX_BIN;else process.env.AMR_CODEX_BIN=prior;await new Promise(r=>setTimeout(r,100));await rm(root,{recursive:true,force:true});});
 const base={id:'boundary',root,cwd:root,model:{model:'fixture',baseURL:'https://unused.invalid',headers:{}},prompt:'fixture',images:[],message(){}};
 const abort=new AbortController();let outcome:any;
 await assert.rejects(harness.start({...base,signal:abort.signal,threadReady:async()=>{abort.abort();await new Promise(r=>setTimeout(r,10));},finished:async value=>{outcome=value;}}));
 assert.equal(outcome.state,'failed');
 assert.ok(!(await readFile(log,'utf8')).includes('turn/start'));
 const late=new AbortController();
 const control=await harness.start({...base,signal:late.signal,threadReady:async()=>{setTimeout(()=>late.abort(),20);},finished:async value=>{outcome=value;}});
 await control.settled;assert.equal(outcome.state,'failed');
 const requests=(await readFile(log,'utf8')).trim().split('\n').map(line=>JSON.parse(line));
 assert.equal(requests.filter(e=>e.method==='turn/interrupt').length,1);
 assert.equal(requests.find(e=>e.method==='turn/interrupt').params.turnId,'late-turn');
 await t.test('inline review waits for its acknowledged parent even when the internal reviewer ends first', async () => {
   let completedTurn;
   const review = await harness.start({...base,command:{name:"review",target:{type:"uncommittedChanges"}},finished:async (value, turn) => {outcome=value; completedTurn=turn?.id;}});
   await review.settled;
   assert.equal(outcome.state, "done");
   assert.equal(outcome.result, "canonical review");
   assert.equal(completedTurn, "review-parent");
 });
});

test('relay survives malformed unauthenticated and authenticated URLs',async t=>{
 const relay=await codexRelay({model:'fixture',baseURL:'https://unused.invalid',headers:{}},new AbortController().signal);t.after(relay.close);
 for(const auth of ['',`Authorization: Bearer ${relay.token}\r\n`]){
  const response=await new Promise<string>((resolve,reject)=>{
   const socket=connect(Number(new URL(relay.url).port),'127.0.0.1',()=>socket.write(`GET http://[ HTTP/1.1\r\nHost: localhost\r\n${auth}Connection: close\r\n\r\n`));
   let data='';socket.on('data',chunk=>data+=chunk);socket.on('end',()=>resolve(data));socket.on('error',reject);
  });assert.match(response,auth?/400/:/403/);
 }
 assert.equal((await fetch(relay.url+'/bad')).status,403);
});

test('relay pins old and newly arriving child requests to their parent turn snapshot',async t=>{
 const seen:any[]=[];const servers=await Promise.all(['A','B'].map(async name=>{
  const server=createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;seen.push({name,auth:req.headers.authorization,body});res.end('{}');});
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close();});
  return {model:'fixture',baseURL:`http://127.0.0.1:${(server.address() as any).port}/v1`,headers:{Authorization:`Bearer ${name}`}};
 }));
 const relay=await codexRelay(servers[0]!,new AbortController().signal);t.after(relay.close);
 const post=async(thread:string,turn:string,parent?:string,parentTurn?:string)=>{
  const response=await fetch(relay.url+'/responses',{method:'POST',headers:{Authorization:'Bearer '+relay.token,'thread-id':thread,'x-codex-turn-metadata':JSON.stringify({thread_id:thread,turn_id:turn,parent_thread_id:parent,parent_turn_id:parentTurn})},body:'{"model":"fixture","native":"unchanged"}'});assert.equal(response.status,200);await response.text();
 };
 relay.updateModel(servers[0]!,'parent');await post('parent','a');await post('child','child-a','parent','a');
 relay.updateModel(servers[1]!,'parent');await post('parent','b');await post('child','child-a','parent','a');await post('late-child','late-a','parent','a');await post('grandchild','grandchild-a','child','child-a');
 assert.deepEqual(seen.map(r=>r.name),['A','A','B','A','A','A']);
 assert.ok(seen.every(r=>r.auth===`Bearer ${r.name}`&&r.body==='{"model":"fixture","native":"unchanged"}'));
});

test('native questions retain privacy and closed options; approval shows network and permission scopes',async()=>{
 let request:any,custom='synthetic';
 const agent={ctx:{userQuestions:{ask:async(r:any)=>{request=r;return {answers:[{id:r.questions[0].id,selected:[],custom}]};}}}};
 const signal=new AbortController().signal;
 assert.deepEqual(await codexInteraction(agent,'item/tool/requestUserInput',{questions:[{id:'token',question:'secret',isSecret:true,isOther:false}]},signal),{answers:{token:{answers:['synthetic']}}});
 assert.deepEqual(codexQuestionPolicy(request.questions[0].id),{id:'token',secret:true,other:false});
 await assert.rejects(codexInteraction(agent,'item/tool/requestUserInput',{questions:[{id:'choice',question:'closed',isOther:false,options:[{label:'A'}]}]},signal),/允许的选项/);
 await codexInteraction(agent,'item/commandExecution/requestApproval',{networkApprovalContext:{host:'fixture.test',protocol:'https'},additionalPermissions:{network:{enabled:true}}},signal);
 assert.match(request.questions[0].detail,/fixture.test/);assert.match(request.questions[0].detail,/https/);assert.match(request.questions[0].detail,/additionalPermissions/);
});

test('native question defaults close offered options while explicit opt-in and free text remain usable',async()=>{
 const signal=new AbortController().signal;
 for(const isOther of [undefined,false,true]){
  const question={id:'choice',header:'Choice',question:'Choose A',options:[{label:'A'}],...(isOther===undefined?{}:{isOther})};
  let custom:string|undefined='not-offered',selected:string[]=[];
  const agent={ctx:{userQuestions:{ask:async(r:any)=>{
   assert.deepEqual(codexQuestionPolicy(r.questions[0].id),{id:'choice',secret:false,other:isOther===true});
   return {answers:[{id:r.questions[0].id,selected,custom}]};
  }}}};
  const run=()=>codexInteraction(agent,'item/tool/requestUserInput',{questions:[question]},signal);
  if(isOther===true)assert.deepEqual(await run(),{answers:{choice:{answers:['not-offered']}}});
  else await assert.rejects(run(),/允许的选项/);
  custom=undefined;selected=['A'];assert.deepEqual(await run(),{answers:{choice:{answers:['A']}}});
  selected=['not-offered'];await assert.rejects(run(),/允许的选项/);
 }
 const free={ctx:{userQuestions:{ask:async(r:any)=>({answers:[{id:r.questions[0].id,selected:[],custom:'SYNTHETIC_SECRET'}]})}}};
 assert.deepEqual(await codexInteraction(free,'item/tool/requestUserInput',{questions:[{id:'text',question:'Text without options',isSecret:true}]},signal),{answers:{text:{answers:['SYNTHETIC_SECRET']}}});
});

test('arbitrary native forms accept complete JSON after correcting missing additional properties',async()=>{
 for(const constraint of [
  {$schema:'https://json-schema.org/draft/2020-12/schema',dependentRequired:{source:['target']}},
  {$schema:'http://json-schema.org/draft-07/schema#',dependencies:{source:['target']}},
  {required:['source','target']},
 ]){
  let attempts=0;
  const schema={type:'object',required:['source'],properties:{source:{type:'string'}},additionalProperties:{type:'string'},...constraint};
  const content={source:'fixture-source',target:'fixture-target'};
  const agent={ctx:{userQuestions:{ask:async(r:any)=>{
   assert.ok(++attempts<=2,'a valid corrected answer must not loop');
   assert.deepEqual(r.questions.map((q:any)=>q.id),['elicitation']);
   assert.ok(r.questions[0].detail.includes(JSON.stringify(schema,null,2)));
   if(attempts===2)assert.match(r.questions[0].detail,/target/);
   return {answers:[{id:'elicitation',selected:[],custom:JSON.stringify(attempts===1?{source:content.source}:content)}]};
  }}}};
  assert.deepEqual(await codexInteraction(agent,'mcpServer/elicitation/request',{mode:'openai/form',requestedSchema:schema},new AbortController().signal),{action:'accept',content});
  assert.equal(attempts,2);
 }
});

test('nested and compositional MCP schemas validate the complete object before acceptance',async()=>{
 const signal=new AbortController().signal;let attempts=0;
 const agent={ctx:{userQuestions:{ask:async(r:any)=>({answers:r.questions.map((q:any)=>({id:q.id,selected:[],custom:++attempts===1?'{}':'{"port":443}'}))})}}};
 const nested=await codexInteraction(agent,'mcpServer/elicitation/request',{mode:'form',requestedSchema:{type:'object',required:['config'],properties:{config:{type:'object',required:['port'],properties:{port:{type:'integer',minimum:1}},additionalProperties:false}}}},signal);
 assert.deepEqual(nested,{action:'accept',content:{config:{port:443}}});assert.equal(attempts,2);
 attempts=0;
 const composite=await codexInteraction(agent,'mcpServer/elicitation/request',{mode:'form',requestedSchema:{type:'object',allOf:[{required:['port'],properties:{port:{type:'integer',minimum:1}}}],unevaluatedProperties:false}},signal);
 assert.deepEqual(composite,{action:'accept',content:{port:443}});assert.equal(attempts,2);
});

test('native plan/progress events survive mirroring and raster previews exclude unsafe media',()=>{
 const records:any[]=[];const mirror=new CodexMirror({}, {turn:1,step:1},'run',(_s,_type,data)=>records.push(data));
 mirror.accept({method:'turn/plan/updated',params:{threadId:'parent',turnId:'a',plan:[{step:'Inspect',status:'inProgress'}]}});mirror.flush();
 const record=records.find(r=>r.itemId==='turn-plan:a');assert.ok(record);
 let plan=reduceCodexItem(undefined,record.events[0]);assert.match(plan.item.text,/Inspect/);
 plan=reduceCodexItem(undefined,{method:'item/plan/delta',params:{itemId:'draft',delta:'draft plan'}});assert.equal(plan.item.text,'draft plan');
 const progress=reduceCodexItem(undefined,{method:'item/mcpToolCall/progress',params:{itemId:'tool',message:'reading 50%'}});assert.equal(progress.item.progress,'reading 50%');
 assert.equal(codexImages({type:'mcpToolCall',result:{content:[{type:'image',mimeType:'image/svg+xml',data:'PHN2Zz4='}]}}).length,0);
 assert.equal(codexImages({type:'mcpToolCall',result:{content:[{type:'image',mimeType:'image/png',data:'aGVsbG8='}]}}).length,1);
});
