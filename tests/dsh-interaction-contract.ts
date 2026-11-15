import { mkdir,writeFile,readFile,mkdtemp,rm } from 'node:fs/promises';
import { resolve,join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { DshCodexBridge } from '../src/dsh-codex-bridge.js';
import { CodexHarness } from '../src/codex-harness.js';
const mode=process.argv[2]??'resolved';
if(!['resolved','completed'].includes(mode))throw Error('Use resolved or completed');
const folder=resolve('.runtime/always-on/interaction-'+mode);await mkdir(folder,{recursive:true});
const sdk=resolve('.runtime/dsh-sdk/dsh/node_modules');
const load=(name:string)=>import(pathToFileURL(join(sdk,'@deepseek-ai',name,'lib/index.js')).href);
const req=createRequire(join(sdk,'../package.json'));
const output=join(folder,'native-loop.mjs');
await build({stdin:{contents:`export {ReactLoopAgent} from ${JSON.stringify(join(sdk,'@deepseek-ai/dsh-agent-loop/src/agent.ts'))};export {inboxProjectionDefinition} from ${JSON.stringify(join(sdk,'@deepseek-ai/dsh-agent-loop/src/inbox.ts'))};`,resolveDir:resolve('.')},bundle:true,write:true,outfile:output,format:'esm',platform:'node',plugins:[{name:'sdk-only',setup(b){b.onResolve({filter:/^@deepseek-ai\//},args=>({path:req.resolve(args.path),external:true}));}}]});
const {Context}=await load('cordis');
const {Session,SessionStore,appendPluginRecord}=await load('dsh-session');
const {AgentRegistry,emitAgentEvent,modelSelectionProjectionDefinition:modelProjection}=await load('dsh-agent');
const llm=await load('dsh-llm');
const {ReactLoopAgent,inboxProjectionDefinition:inboxProjection}=await import(pathToFileURL(output).href);
const {SystemPrompt}=await load('dsh-system-prompt');const {ToolsService}=await load('dsh-tools');const {NativeToolExecutor}=await load('dsh-tool-executor-native');const {UserQuestionService}=await load('dsh-user-questions');
const temporary=await mkdtemp(join(tmpdir(),'native-resolved-audit-'));const cwd=join(temporary,'project'),home=join(temporary,'home');await mkdir(cwd);await mkdir(home);
const executable=join(folder,'codex.mjs'),rpc=join(folder,'rpc.jsonl');await writeFile(rpc,'');
await writeFile(executable,`#!/usr/bin/env node
import {createInterface} from 'node:readline';import {appendFileSync} from 'node:fs';
const send=m=>process.stdout.write(JSON.stringify(m)+'\\n');let timer;
createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);appendFileSync(${JSON.stringify(rpc)},JSON.stringify(m)+'\\n');if(m.id===undefined||!m.method)return;
if(m.method==='thread/start'){send({id:m.id,result:{thread:{id:'fixture-thread'}}});return;}
if(m.method==='turn/start'){
 send({id:m.id,result:{turn:{id:'fixture-turn'}}});send({method:'turn/started',params:{threadId:'fixture-thread',turn:{id:'fixture-turn'}}});
 setTimeout(()=>send({id:'native-question',method:'item/tool/requestUserInput',params:{threadId:'fixture-thread',turnId:'fixture-turn',itemId:'q',isBlocking:false,questions:[{id:'mode',header:'Mode',question:'Choose mode',isOther:false,isSecret:false,options:[{label:'A',description:'A'}]}]}}),10);
 if(${JSON.stringify(mode)}==='resolved')setTimeout(()=>send({method:'serverRequest/resolved',params:{threadId:'fixture-thread',requestId:'native-question'}}),60);
 timer=setTimeout(()=>{send({method:'item/completed',params:{threadId:'fixture-thread',turnId:'fixture-turn',item:{id:'answer',type:'agentMessage',phase:'final_answer',text:'PARENT_CONTINUED'}}});send({method:'turn/completed',params:{threadId:'fixture-thread',turn:{id:'fixture-turn',status:'completed'}}});},350);return;
}
if(m.method==='turn/interrupt'){clearTimeout(timer);send({id:m.id,result:{}});send({method:'turn/completed',params:{threadId:'fixture-thread',turn:{id:'fixture-turn',status:'interrupted'}}});return;}
send({id:m.id,result:{}});
});`,{mode:0o700});
const prior=process.env.AMR_CODEX_BIN;process.env.AMR_CODEX_BIN=executable;
const ctx=new Context();new SystemPrompt(ctx,{includeHarnessIdentity:false,includeRuntimeContext:false});const tools=new ToolsService(ctx);tools.setExecutor(new NativeToolExecutor(ctx));new UserQuestionService(ctx);
let asked=false,signalAborted=false;
ctx.on('user-questions/request',async (request:any)=>{asked=true;return new Promise((_r,reject)=>{request.signal.addEventListener('abort',()=>{signalAborted=true;reject(Error('Native request resolved independently; no user interaction'));},{once:true});});});
ctx.provide('llm',{
 prepareCall:async()=>{throw new llm.LlmError('fixture adapter','NO_ADAPTER');},
 listConfigurableProviders:()=>[{provider:'fixture',settingsNs:'models',settingsPath:['providers','fixture']}],
 resolveCallConfig:async(v:any)=>v,resolveModelInfo:async()=>({context:{contextWindow:131072},inputModalities:['text']}),
 stream:(request:any)=>ctx.waterfall('llm/stream',request,()=>{throw Error('Unexpected DSH model fallback');}),
});
ctx.provide('settings',{describe:()=>[{ns:'models',value:{providers:{fixture:{api:'openai-responses',baseURL:'http://127.0.0.1:1/v1'}}}}]});ctx.provide('credentials',{resolve:async()=>undefined});ctx.provide('workingDirectory',{ensure:async()=>cwd});ctx.provide('agentLoop',{config:{maxParallelToolCalls:{get:()=>1}}});
const session=Session.create('resolved-interaction');let modelState=modelProjection.init(),inboxState=inboxProjection.init();
ctx.on('session/event',(s:any,e:any)=>{if(s!==session)return;modelState=modelProjection.apply(modelState,e);inboxState=inboxProjection.apply(inboxState,e);});
const sessions=new SessionStore(ctx);sessions.flush=async()=>{};const leave=sessions.enter(session);await sessions.announce(session);const agents=new AgentRegistry(ctx);
const agent=new ReactLoopAgent(ctx,session.id,{provider:'fixture',model:'fixture'},session,{modelSelection:()=>modelState,inbox:()=>inboxState},0,new AbortController().signal);const detach=agents.enter(agent);await agents.announce(agent,'startup');ctx.provide('workspaceRegistry',{list:()=>[{id:'project',sessionIds:[session.id]}]});
const harness=new CodexHarness({home});const bridge=new DshCodexBridge(ctx,folder,llm.isAgentLoopRequest,{...llm,appendRecord:appendPluginRecord,emitAgentEvent},harness);bridge.bind(()=>({harness:'codex',assistant:{provider:'fixture',model:'fixture',name:'Project',path:cwd}}));
let failure:any;
try{
 agent.followup(llm.createUserMessage({source:{kind:'user'},content:[{type:'text',text:'Synthetic parent must continue after native request resolves.'}]}));
 await Promise.race([agent.whenIdle(),new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('RESOLVED_PROBE_TIMEOUT')),6000);timer.unref();})]);
}catch(e){failure=String(e);}
const events=session.snapshotEvents();const result={asked,signalAborted,userAction:false,turnEnd:events.findLast((e:any)=>e.type==='turn/end'),assistantMessages:events.filter((e:any)=>e.type==='assistant/message'),rpc:(await readFile(rpc,'utf8')).trim().split('\n').map(x=>JSON.parse(x)),failure};
await writeFile(join(folder,'result.json'),JSON.stringify(result,null,2));
bridge.dispose();agent.cancel({kind:'disposed'});await agent.whenIdle();detach();await agent.scope.dispose();leave();await ctx.fiber.dispose();
if(prior===undefined)delete process.env.AMR_CODEX_BIN;else process.env.AMR_CODEX_BIN=prior;await new Promise(r=>setTimeout(r,100));await rm(temporary,{recursive:true,force:true});

assert.equal(result.failure,undefined);assert.equal(result.asked,true);assert.equal(result.signalAborted,true);
assert.equal(result.turnEnd?.data.reason.kind,'completed');assert.equal(result.assistantMessages.length,1);
assert.equal(result.rpc.filter(e=>e.method==='turn/interrupt').length,0);
console.log(JSON.stringify({result:'PASS',mode,nativeSdk:true,finalAnswerPreserved:true,spuriousInterrupts:0}));
