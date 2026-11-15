// Installed DSH runtime, isolated in-memory session and synthetic model. No live account or requests.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const sdk=process.argv[2]??'/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules';
const load=name=>import(pathToFileURL(join(sdk,'@deepseek-ai',name,'lib/index.js')));
const {Context}=await load('cordis');
const {Session}=await load('dsh-session');
const {AgentModel}=await load('dsh-agent');
const {TokenMeter}=await load('dsh-token-meter');
const {BasicCompactionEngine}=await load('dsh-compaction-basic');
const {createUserMessage,createAssistantMessage}=await load('dsh-llm');
await mkdir('.runtime/controller-context',{recursive:true});
const root=await mkdtemp(resolve('.runtime/controller-context/sdk-contract-'));
try {
  const ctx=new Context();
  ctx.provide('sessionProjections',{register(){}});
  ctx.provide('llm',{resolveModelInfo:async()=>({context:{contextWindow:131072}}),stream:async function*(){yield {type:'text-delta',text:'用户目标：验证重连；保留串口日志；待确认设备编号。'};yield {type:'finish',reason:{kind:'stop'}};}});
  const meter=new TokenMeter(ctx);
  const engine=new BasicCompactionEngine(ctx,{auto:false,headroomTokens:4096,maxTokens:1024});
  const session=Session.create('contract-session');
  for(let turn=1;turn<=8;turn++) {
    session.append('turn/start',{turn});
    session.append('step/start',{turn,step:1});
    session.append('user/message',createUserMessage({source:{kind:'user'},content:[{type:'text',text:('验证重连，保留串口日志；待确认设备编号。').repeat(50)}]}),{surfaceOp:'append'});
    session.append('assistant/message',{turn,step:1,stream:[],message:createAssistantMessage({source:{kind:'model',provider:'fixture',model:'fixture'},content:[{type:'text',text:'第二方案：先确认设备编号再测试。'}]})},{surfaceOp:'append'});
    session.append('step/end',{turn,step:1});
    session.append('turn/end',{turn,reason:{kind:'completed'}});
  }
  const rawCount=session.snapshotEvents().length, before=JSON.stringify(session.deriveMessages()).length;
  ctx.provide('sessions',{flush:async()=>{}});
  let selectionState={pending:null,lastUsed:null};
  const model=new AgentModel(()=>selectionState,session,{provider:'fixture',model:'fixture'});
  const agent={model,id:session.id,ctx:{tools:{restrict(){},guard(){}}},session,options:{provider:'fixture',model:'fixture'},runMaintenance:async fn=>fn(new AbortController().signal)};
  const result=await engine.compactNow(agent,new AbortController().signal);
  assert.ok(result);assert.ok(JSON.stringify(session.deriveMessages()).length<before);
  assert.ok(session.snapshotEvents().length>rawCount);assert.ok(session.snapshotEvents().some(e=>e.type==='compaction/summary'));
  const persisted=join(root,'session.json');await writeFile(persisted,JSON.stringify({header:session.header,events:session.snapshotEvents()}));
  const disk=JSON.parse(await readFile(persisted,'utf8'));const resumed=Session.create(session.id,disk.events,disk.header);
  assert.deepEqual(resumed.deriveMessages(),session.deriveMessages());
  await build({entryPoints:['src/dsh.ts'],outfile:join(root,'host.mjs'),bundle:true,platform:'node',format:'esm',packages:'external'});
  const {DshHost}=await import(pathToFileURL(join(root,'host.mjs')));
  const selectedBefore=session.snapshotEvents().length;
  const selectedHost=new DshHost({on(){},llm:{resolveCallConfig:async value=>value},sessionController:{
    rename:async()=>{},agents:{resolveAgent:async()=>({agent})}}},root,resolve('.'));
  await selectedHost.ensureControllerSession({provider:'fixture',model:'new-model'},session.id,async()=>assert.fail('must reuse'));
  const selected=session.snapshotEvents().slice(selectedBefore).find(e=>e.type==='model/selection');
  assert.deepEqual(selected.data,{provider:'fixture',model:'new-model'});
  selectionState={pending:selected.data,lastUsed:null};
  assert.equal(model.current().model,'new-model');
  model.select({provider:'fixture',model:'fixture'});
  selectionState={pending:{provider:'fixture',model:'fixture'},lastUsed:null};
  const handlers=new Map();
  const host=new DshHost({tokenMeter:meter,on:(name,fn)=>handlers.set(name,fn),agentPresets:{serviceFor:(_agent,name)=>{assert.equal(name,'compaction');return engine;}},llm:{resolveModelInfo:async()=>({context:{contextWindow:131072}})},sessionController:{agents:{}},sessionQuery:{observeSession:async()=>({events:resumed.snapshotEvents(),[Symbol.dispose](){}})}},root,resolve('.'));
  const history=await host.controllerHistory(session.id);
  assert.equal(history.filter(e=>e.input).length,8);
  assert.ok(history.some(e=>e.role==='summary'));assert.ok(history.every(e=>e.time>0));
  const countBeforeDisplay=resumed.snapshotEvents().length;
  const transcript=await host.controllerTranscript(session.id);
  assert.equal(transcript.filter(e=>e.role==='user').length,8);
  assert.equal(transcript.filter(e=>e.role==='assistant').length,8);
  assert.ok(transcript[0].text.includes('保留串口日志'));
  assert.equal(resumed.snapshotEvents().length,countBeforeDisplay,'continuous display never appends history to the active model session');
  host.bindControllerContext(session.id,async()=>({text:'{"preferences":"保留串口日志","checkpoint":"第二方案"}',limit:10000}));
  const admitted=await handlers.get('agent/pre-step')({agent:{...agent,session:resumed},signal:new AbortController().signal},async()=>({kind:'enter',messages:[createUserMessage({source:{kind:'user'},content:[{type:'text',text:'按第二方案继续'}]})]}));
  for(const message of admitted.messages) resumed.append('user/message',message,{surfaceOp:'append'});
  assert.match(JSON.stringify(resumed.deriveMessages()),/保留串口日志/);
  assert.equal((await host.controllerHistory(session.id)).filter(e=>e.input).length,8);
  // Drive the actual controllerChat request ID through the native pre-step boundary.
  const turnAgent = {...agent,session:resumed}, scopes = [];
  let relayPrompts = 0;
  const service = {
    agents:{resolveAgent:async()=>({agent:turnAgent})},
    async prompt({requestId,content}) {
      const turn = 100 + ++relayPrompts;
      resumed.append('turn/start',{turn});
      const message = createUserMessage({source:{kind:'user',rpcId:requestId},content});
      const decision = await handlers.get('agent/pre-step')({agent:turnAgent,signal:new AbortController().signal},
        async()=>({kind:'enter',messages:[message]}));
      assert.equal(decision.messages[0].content[0].text,'合入这两个分支');
      assert.match(decision.messages.at(-1).content[0].text,/work-one.*work-two/);
      for (const input of decision.messages) resumed.append('user/message',input,{surfaceOp:'append'});
      resumed.append('turn/end',{turn,reason:{kind:'completed'}});
      handlers.get('session/event')(resumed,{type:'turn/end',data:{turn,reason:{kind:'completed'}}});
    },
  };
  const relayHost = new DshHost({tokenMeter:meter,on:(name,fn)=>handlers.set(name,fn),
    agentPresets:{serviceFor:()=>engine},llm:{resolveModelInfo:async()=>({context:{contextWindow:131072}}),resolveCallConfig:async x=>x},
    sessionController:service},root,resolve('.'));
  relayHost.bindControllerContext(session.id, async (_query,available)=>{
    scopes.push(available.hikbot);
    return {text:JSON.stringify(available.hikbot ? ['work-one','work-two'] : []),limit:10000};
  });
  await relayHost.controllerChat({model:'fixture',provider:'fixture'},session.id,'合入这两个分支',new AbortController().signal,'binding',{generation:'binding',receivedAt:2200});
  assert.deepEqual(scopes,[{generation:'binding',receivedAt:2200}]);
  const stableScope = {generation:'binding',receivedAt:2200,messageId:'persisted-hikbot-question'};
  await relayHost.controllerChat({model:'fixture',provider:'fixture'},session.id,'合入这两个分支',new AbortController().signal,'binding',stableScope);
  const promptCount = relayPrompts;
  const coldNative = Session.create(session.id, JSON.parse(JSON.stringify(resumed.snapshotEvents())), resumed.header);
  let flushedReplay = false;
  const restoredRelay = new DshHost({on(){},sessions:{flush:async()=>{flushedReplay=true;}},sessionController:{
    agents:{resolveAgent:async()=>({agent:{session:coldNative}})},prompt(){assert.fail('completed native input must not be submitted again');},
  }},root,resolve('.'));
  await restoredRelay.controllerChat({model:'fixture',provider:'fixture'},session.id,'合入这两个分支',new AbortController().signal,'binding',stableScope);
  assert.equal(relayPrompts,promptCount); assert.ok(flushedReplay);
  const localDecision = await handlers.get('agent/pre-step')({agent:turnAgent,signal:new AbortController().signal},
    async()=>({kind:'enter',messages:[createUserMessage({source:{kind:'user'},content:[{type:'text',text:'本机新对话'}]})]}));
  assert.equal(scopes.at(-1),undefined);
  assert.doesNotMatch(localDecision.messages.at(-1).content[0].text,/work-one/);
  const short=Session.create('unicode-budget');
  short.append('user/message',createUserMessage({source:{kind:'user'},content:[{type:'text',text:'中'.repeat(18000)}]}),{surfaceOp:'append'});
  assert.ok(Buffer.byteLength(JSON.stringify(short.deriveMessages()))>48000);
  assert.ok(meter.measure(short).totalTokens<48000);
  new DshHost({tokenMeter:meter,on:(name,fn)=>handlers.set(name,fn),
    llm:{resolveModelInfo:async()=>({context:{contextWindow:500000}})},
    agentPresets:{serviceFor:()=>({compactIfNeeded(){assert.fail('byte count must not cause needless native compaction');}})},
    sessionController:{agents:{}}},root,resolve('.')).bindControllerContext(short.id,async()=>({text:'{}',limit:48000}));
  await handlers.get('agent/pre-step')({agent:{...agent,id:short.id,session:short},signal:new AbortController().signal},async()=>({kind:'enter',messages:[createUserMessage({source:{kind:'user'},content:[{type:'text',text:'继续'}]})]}));
  const evidence='设备编号事实。'.repeat(6000);
  assert.ok(Buffer.byteLength(evidence)>84940);
  let called=0;
  const extraction=new DshHost({tokenMeter:meter,on(){},llm:{resolveModelInfo:async()=>({context:{contextWindow:500000}}),stream:async function*(){
    called++;yield {type:'text-delta',text:'{"answer":"token contract","items":[],"memories":[],"projectMatches":[]}'};yield {type:'finish',reason:{kind:'stop'}};
  }}},root,resolve('.'));
  assert.equal(extraction.countTokens(evidence),meter.estimateMessage(createUserMessage({source:{kind:'user'},content:[{type:'text',text:evidence}]})));
  await extraction.control({provider:'fixture',model:'fixture'},JSON.stringify({evidence}),new AbortController().signal);
  assert.equal(called,1);
  const identityHost=new DshHost({tokenMeter:meter,on(){},llm:{resolveModelInfo:async()=>({context:{contextWindow:500000}}),stream:async function*(){
    yield {type:'text-delta',text:'{"sameTodo":false,"reason":"原规则问题与新技能接线目标独立"}'};yield {type:'finish',reason:{kind:'stop'}};
  }}},root,resolve('.'));
  const identity=await identityHost.reviewTodoIdentity({provider:'fixture',model:'fixture'},JSON.stringify({currentTodo:{title:'CLAUDE.md 禁止项'},proposedItem:{title:'技能触发接线'}}),new AbortController().signal);
  assert.equal(identity.sameTodo,false);assert.match(identity.reason,/目标独立/);
  const syntaxHost = text => new DshHost({tokenMeter:meter,on(){},llm:{resolveModelInfo:async()=>({context:{contextWindow:500000}}),stream:async function*(){
    yield {type:'text-delta',text};yield {type:'finish',reason:{kind:'stop'}};
  }}},root,resolve('.'));
  const recovered = await syntaxHost('{"sameTodo":false,"reason":"原目标已核对"').reviewTodoIdentity({provider:'fixture',model:'fixture'},'{}',new AbortController().signal);
  assert.equal(recovered.sameTodo,false);
  assert.equal(JSON.parse(await readFile(resolve('.runtime/model-responses/latest.json'),'utf8')).formatRecovery,'missing-final-object-end');
  for (const incomplete of ['{"sameTodo":false,"reason":"unfinished', '{"sameTodo":false,"reason":', '{"sameTodo":false,"reason":["x"', '{"sameTodo":false,"reason":"x",'])
    await assert.rejects(syntaxHost(incomplete).reviewTodoIdentity({provider:'fixture',model:'fixture'},'{}',new AbortController().signal),SyntaxError);
  await assert.rejects(syntaxHost('{"sameTodo":false').reviewTodoIdentity({provider:'fixture',model:'fixture'},'{}',new AbortController().signal),/reason/);
  const {Config:ModelConfig,apply:applyModels}=await load('dsh-llm-pi-ai');
  const {default:SessionController}=await load('dsh-api-session-controller');
  let adapter;
  applyModels({fiber:{},inject(){},on(){},waterfall:(_event,_request,headers)=>headers,get:name=>name==='credentials'?{resolve:async()=>({value:'fixture-key'})}:undefined,
    logger:{warn(){},error(){}},llm:{registerConfigurableProviders:()=>({replace(){}}),registerModelDiscovery(){},
      registerAdapter:(_routes,value)=>{adapter=value;return {replace(){}};}}},
    ModelConfig({providers:{fixture:{api:'openai-responses',baseURL:'https://fixture.invalid/v1',apiKeyEnv:'FIXTURE_API_KEY',transport:'sse',
      models:[64000,32768].map(maxTokens=>({id:'configured-'+maxTokens,contextWindow:1000000,maxTokens,
        reasoningEfforts:maxTokens===64000?{low:'low',high:'high'}:false}))},
      'anthropic-fixture':{api:'anthropic-messages',baseURL:'https://fixture.invalid',apiKeyEnv:'FIXTURE_API_KEY',
        models:[{id:'configured-anthropic',contextWindow:131072,maxTokens:32768,reasoningEfforts:false}]}}}));
  const originalFetch=globalThis.fetch, wireLimits=[], wireEfforts=[];
  let anthropicCalls=0;
  globalThis.fetch=async(url,options)=>{
    const requestUrl=typeof url?.url==='string'?url.url:String(url);
    if(new URL(requestUrl).pathname==='/v1/messages') {
      assert.equal(new URL(requestUrl).origin,'https://fixture.invalid');
      const request=JSON.parse(options?.body ?? await url.text());anthropicCalls++;
      assert.match(JSON.stringify(request.system),/JSON.*DSML/,'Anthropic routes must receive the system JSON protocol');
      assert.ok(!request.tools?.length,'DSML is response data, never an executable tool declaration');
      const dsml='<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="todo">\n<｜｜DSML｜｜ parameter name="id" string="true">fixture-wire-todo</｜｜DSML｜｜ parameter>\n</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>';
      if(anthropicCalls===2) {
        assert.match(JSON.stringify(request.messages),/fixture-anthropic-evidence/);
        assert.match(JSON.stringify(request.messages),/fixture-wire-todo/);
      }
      const text=anthropicCalls===1 ? dsml : JSON.stringify({answer:'读取原事项',items:[],memories:[],contextRequests:[{kind:'todo',id:'fixture-wire-todo'}]});
      const events=[
        {type:'message_start',message:{id:'msg_anthropic',type:'message',role:'assistant',model:'configured-anthropic',content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:100,output_tokens:0}}},
        {type:'content_block_start',index:0,content_block:{type:'text',text:''}},
        {type:'content_block_delta',index:0,delta:{type:'text_delta',text}},
        {type:'content_block_stop',index:0},
        {type:'message_delta',delta:{stop_reason:'end_turn',stop_sequence:null},usage:{output_tokens:20}},
        {type:'message_stop'},
      ];
      return new Response(events.map(e=>'event: '+e.type+'\ndata: '+JSON.stringify(e)+'\n\n').join(''),{headers:{'Content-Type':'text/event-stream'}});
    }
    assert.equal(String(url),'https://fixture.invalid/v1/responses');
    const request=JSON.parse(options.body);wireLimits.push(request.max_output_tokens);wireEfforts.push(request.reasoning?.effort);
    const systemText=request.instructions ?? (request.input ?? []).filter(item=>['system','developer'].includes(item.role))
      .flatMap(item=>typeof item.content==='string'?[item.content]:item.content.map(block=>block.text ?? '')).join('\n');
    assert.match(systemText,/JSON.*DSML/,'structured JSON instructions must reach the actual provider wire at system priority');
    const text='{"answer":"configured output","items":[],"memories":[]}';
    const part={type:'output_text',text,annotations:[]};
    const item={id:'msg_fixture',type:'message',phase:'final_answer',role:'assistant',status:'completed',content:[part]};
    const commentary={id:'msg_commentary',type:'message',phase:'commentary',role:'assistant',status:'completed',content:[{type:'output_text',text:text+' preparing final answer',annotations:[]}]};
    const events=[
      {type:'response.created',response:{id:'resp_fixture',status:'in_progress',output:[]}},
      {type:'response.output_item.added',output_index:0,item:{...commentary,status:'in_progress',content:[]}},
      {type:'response.output_text.delta',output_index:0,content_index:0,delta:commentary.content[0].text},
      {type:'response.output_item.done',output_index:0,item:commentary},
      {type:'response.output_item.added',output_index:1,item:{...item,status:'in_progress',content:[]}},
      {type:'response.content_part.added',output_index:1,content_index:0,part:{...part,text:''}},
      {type:'response.output_text.delta',output_index:1,content_index:0,delta:text},
      {type:'response.output_text.delta',output_index:1,content_index:0,delta:text},
      {type:'response.output_text.done',output_index:1,content_index:0,text},
      {type:'response.content_part.done',output_index:1,content_index:0,part},
      {type:'response.output_item.done',output_index:1,item},
      {type:'response.completed',response:{id:'resp_fixture',status:'completed',output:[commentary,item],usage:{input_tokens:100,output_tokens:20,total_tokens:120}}},
    ];
    return new Response(events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join(''),{headers:{'Content-Type':'text/event-stream'}});
  };
  try {
    const selection = {provider:'fixture',model:'configured-64000'};
    const llm = {listProviders:()=>[{id:'fixture',name:'Fixture'}],listModels:p=>adapter.listModels(p),
      resolveModelInfo:(p,m)=>adapter.resolveModel(p,m),stream:request=>adapter.stream(request)};
    const configuredHost=new DshHost({tokenMeter:meter,on(){},llm,
      sessionController:{modelCatalog:()=>SessionController.prototype.modelCatalog.call({ctx:{llm,agentDefaultModel:{currentSelection:()=>selection}}})}},root,resolve('.'));
    const models=await configuredHost.models();
    assert.deepEqual(models.find(m=>m.id===selection.model).reasoning.efforts.map(e=>e.id),['low','high']);
    assert.equal(models.find(m=>m.id==='configured-32768').reasoning,undefined);
    for(const maxTokens of [64000,32768]) {
      const assistant={provider:'fixture',model:'configured-'+maxTokens,reasoningEffort:'high'};
      assert.equal(await configuredHost.controllerBudget(assistant),700000-maxTokens-2048);
      assert.equal((await configuredHost.control(assistant,'{}',new AbortController().signal)).answer,'configured output');
    }
    assert.deepEqual(wireLimits,[64000,32768]);
    assert.deepEqual(wireEfforts,['high',undefined]);
    const corrected=await configuredHost.control({provider:'anthropic-fixture',model:'configured-anthropic'},
      '{"source":"fixture-anthropic-evidence"}',new AbortController().signal);
    assert.deepEqual(corrected.contextRequests,[{kind:'todo',id:'fixture-wire-todo'}]);
    assert.equal(anthropicCalls,2,'the real Anthropic adapter must retain the same one-correction bound');
    console.log('PASS: installed Anthropic Messages adapter sends the system JSON protocol and corrects a normally finished DSML candidate once, retaining evidence and zero tools');
  } finally {globalThis.fetch=originalFetch;}
  const worker=Session.create('investigation-token-contract');
  worker.append('user/message',createUserMessage({source:{kind:'user'},content:[{type:'text',text:evidence}]}),{surfaceOp:'append'});
  await mkdir(join(root,'investigation-context'),{recursive:true});
  await writeFile(join(root,'investigation-context',worker.id+'.json'),JSON.stringify({version:1,complexity:'deep'}));
  new DshHost({tokenMeter:meter,on:(name,fn)=>handlers.set(name,fn),llm:{resolveModelInfo:async()=>({context:{contextWindow:500000}})},sessionController:{agents:{}}},root,resolve('.'));
  await handlers.get('agent/pre-step')({agent:{...agent,id:worker.id,session:worker},signal:new AbortController().signal},async()=>({kind:'enter',messages:[]}));
  const budget=JSON.parse(await readFile(join(root,'investigation-context',worker.id+'.json'),'utf8')).budget;
  assert.equal(budget.unit,'tokens');assert.equal(budget.estimated,meter.measure(worker).totalTokens);assert.ok(budget.estimated<budget.limit);
  console.log('PASS: installed DSH compaction, persisted replay, native context, token measurement, DSH reasoning catalog, selected and disabled effort, configured 64000/32768 output on the Responses wire and >85KB evidence; synthetic model only');
} finally {await rm(root,{recursive:true,force:true});}
