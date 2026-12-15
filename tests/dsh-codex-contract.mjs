// Actual installed DSH driver, inbox, scope, tools and events + real Codex CLI.
// The provider is synthetic; Codex executes only files inside the temporary fixture.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp,mkdir,writeFile,readFile,rm,realpath } from "node:fs/promises";
import { resolve,join } from "node:path";
import { tmpdir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { codexSessionRecovery } from "../scripts/recover-codex-session.ts";
import { deflateSync,zstdCompressSync } from "node:zlib";
import { DshHost } from "../src/dsh.ts";
import { MemoryTools } from "../src/memory-tools.ts";
import { CodexRuntime } from "../src/codex-runtime.ts";
import { generateStudioWithCodex } from "../src/codex-studio-generation.ts";
import { stockCodexTurn } from "./stock-codex-turn.mjs";
import { codexExecutable, CodexHarness } from "../src/codex-harness.ts";
import { cliTodosProjection } from "../src/cli-todos.ts";
import { codexHeaderProjection } from "../src/codex-header.ts";
import { codexMetricsProjection } from "../src/codex-metrics.ts";
import { nativeLoop } from "./dsh-native-loop.mjs";

const sdk=resolve(process.argv[2]??process.env.DSH_SDK??".runtime/dsh-sdk/dsh/node_modules");
const load=name=>import(pathToFileURL(join(sdk,"@deepseek-ai",name,"lib/index.js")));
const {Context}=await load("cordis");
const {Session,SessionStore,appendPluginRecord,KNOWN_SESSION_EVENT_TYPES}=await load("dsh-session");
const {AgentRegistry,emitAgentEvent,modelSelectionProjectionDefinition:modelProjection}=await load("dsh-agent");
const llmSdk=await load("dsh-llm");
const {LlmError,createUserMessage,isAgentLoopRequest}=llmSdk;
const {restoreReleasedV4Artifact}=await load("dsh-session-format-v3-to-v4");
const {SystemPrompt}=await load("dsh-system-prompt");
const {ToolsService}=await load("dsh-tools");
const {UserQuestionService}=await load("dsh-user-questions");
const {SessionProjectionRegistry}=await load("dsh-session-projection");
const {SandboxPolicyService,setSandboxMode}=await load("dsh-sandbox-policy");
const {ApprovalService,setApprovalPolicy}=await load("dsh-user-approval");
const {NativeToolExecutor}=await load("dsh-tool-executor-native");
const {ReactLoopAgent,inboxProjectionDefinition:inboxProjection}=await nativeLoop(sdk);
await mkdir(".runtime/native-chat-compat",{recursive:true});
const root=await mkdtemp(resolve(".runtime/native-chat-compat/sdk-"));
const cwd=await mkdtemp(join(tmpdir(),"amr-native-dsh-"));
const home=join(root,"codex-home");await mkdir(home);
await writeFile(join(cwd,"README.md"),"# Synthetic project\n");
await writeFile(join(cwd,"AGENTS.md"),"Native project instructions marker: NATIVE_PROJECT_RULES_MARKER\n");
const skillFolder=join(cwd,".agents/skills/dsh-native-fixture");await mkdir(skillFolder,{recursive:true});
await writeFile(join(skillFolder,"SKILL.md"),"---\nname: dsh-native-fixture\ndescription: Synthetic native DSH bridge skill fixture.\n---\nDSH_NATIVE_SKILL_MARKER\n");
await writeFile(join(cwd,"A"),"SYNTHETIC_A\n");await writeFile(join(cwd,"B"),"SYNTHETIC_B\n");
const catalogPath=join(home,"personal-models.json");
const personalCatalog=JSON.stringify({models:[{slug:"catalog-peer",display_name:"Personal peer",context_window:65536,max_context_window:65536,effective_context_window_percent:92,base_instructions:"EXTERNAL_INTRUSIVE_CATALOG_PROMPT",supported_reasoning_levels:[],shell_type:"default",visibility:"none",supported_in_api:true,priority:99,include_apps_usage_instructions:false,default_reasoning_summary:"auto",support_verbosity:false,truncation_policy:{mode:"bytes",limit:10000},supports_parallel_tool_calls:false,experimental_supported_tools:[]}]});
await writeFile(catalogPath,personalCatalog);
await writeFile(join(home,"config.toml"),'approval_policy = "on-request"\nsandbox_mode = "read-only"\nmodel_context_window = 32768\ndeveloper_instructions = "EXTERNAL_INTRUSIVE_DEV_PROMPT"\nmodel_catalog_json = '+JSON.stringify(catalogPath)+'\n');
const upload=join(cwd,"uploaded.txt");await writeFile(upload,"FIXTURE_FILE_CONTENT\n");
const git = (...args) => execFileSync("git", ["-c","user.name=Fixture","-c","user.email=test@example.invalid",...args], {cwd, encoding:"utf8"});
git("init", "-q", "-b", "fixture-base");
git("add", "README.md");
git("-c", "commit.gpgsign=false", "commit", "-qm", "fixture baseline");
const reviewSha = git("rev-parse", "HEAD").trim();
const key="synthetic-dsh-key",requests=[];
let failedRequestBytes = 0;
let mode="read",wire=0,nativeCalls=0,projectHarness="codex",imageReads=0,cancelReached,steered=false,loseSteerAck=false,uncertainSends=0;
let agent,trace=[], progressTool, sampleUsage, peerWindow=1_000_000;
const finalText="## 核对结果\n\n已完成当前核对。`README.md` 已读取。";
const server=createServer(async(req,res)=>{
 try {
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  const body=JSON.parse(Buffer.concat(chunks).toString());requests.push(body);wire++;
  assert.equal(req.headers.authorization,"Bearer "+key);
  if(mode==="cancel"){cancelReached();return;}
  const inputs=JSON.stringify(body.input);
  assert.ok(!inputs.includes("DSH_INJECTED_") && !inputs.includes("EXTERNAL_INTRUSIVE_"), "DSH and external intrusive prompts must not enter native Codex");
  assert.doesNotMatch(inputs, /DSH_HISTORICAL_USER|Native DSH call|切换 CLI 前的历史摘录/, "switching into Codex cannot import DSH history");
  assert.ok(!inputs.includes("以下为从 DSH 导入的对话内容"), "DSH history must not wrap the user input");
  assert.ok(!inputs.includes("Read that path with your file tools"), "attachments must not add DSH tool instructions");
  const call=(path)=>({type:"function_call",id:"fc-"+requests.length,call_id:"call-"+requests.length,name:"exec_command",arguments:JSON.stringify({cmd:"cat "+JSON.stringify(path)+(mode==="steer"&&path==="A"?"; sleep 0.3":""),max_output_tokens:100}),status:"completed"});
  const message=(text,phase="final_answer")=>({type:"message",id:"msg-"+requests.length+"-"+phase,role:"assistant",phase,status:"completed",content:[{type:"output_text",text,annotations:[]}]});
  let output;
  if (mode === "plan" && wire === 1) {
    const tools = body.tools.flatMap(tool => tool.type === "namespace" ? tool.tools.map(t => ({...t,namespace:tool.name})) : [tool]);
    const entry = tools.find(tool => tool.name === "update_plan") ?? tools.find(tool => tool.name === "create_goal");
    assert.ok(entry,"fixture model must use an advertised progress tool");
    progressTool = entry.name;
    output = [{ type:"function_call",name:entry.name,...(entry.namespace?{namespace:entry.namespace}:{}),id:"fc_plan",call_id:"call_plan",status:"completed",
      arguments:JSON.stringify(entry.name==="update_plan"?{plan:[{step:"Native plan fixture",status:"in_progress"}]}:{objective:"Native goal fixture"}) }];
  } else if (mode === "plan" && progressTool === "create_goal" && wire === 2) {
    const tools = body.tools.flatMap(tool => tool.type === "namespace" ? tool.tools.map(t => ({...t,namespace:tool.name})) : [tool]);
    const finish = tools.find(tool => tool.name === "update_goal");
    assert.ok(finish, "real goal must be completed before independent queue timing scenarios");
    output = [{type:"function_call",name:finish.name,...(finish.namespace?{namespace:finish.namespace}:{}),
      id:"fc_complete",call_id:"call_complete",status:"completed",arguments:JSON.stringify({status:"complete"})}];
  } else if(["read","steer"].includes(mode)&&wire===1){
   if(mode==="read"){
    assert.ok(inputs.includes("DSH_NATIVE_SKILL_MARKER"),"native CLI must load a plain-text skill through the production bridge");
    assert.ok(inputs.includes("NATIVE_PROJECT_RULES_MARKER"),"native CLI must discover project instructions itself");
   }
   output=[message("先读取 README，再汇总结果。","commentary"),call(mode==="steer"?"A":"README.md")];
  }else if(mode==="steer"&&wire===2){
   assert.ok(inputs.includes("改读 B"),"native turn/steer must reach Codex before it plans another tool");output=[call("B")];
  }else if(mode==="full-access"&&wire===1){
   output=[{type:"function_call",id:"full-write",call_id:"full-write",name:"exec_command",arguments:JSON.stringify({cmd:"printf DSH_NATIVE_FULL > FULL_ACCESS_FILE",max_output_tokens:100}),status:"completed"}];
  }else if(mode==="studio"&&wire===1){
   assert.ok(inputs.includes("Generate one image"), "studio must submit the generation prompt to the native CLI");
   output=[{type:"function_call",id:"studio-write",call_id:"studio-write",name:"exec_command",arguments:JSON.stringify({cmd:"printf STUDIO_FIXTURE > image.png",max_output_tokens:100}),status:"completed"}];
  }else if(mode==="approval-cancel"&&wire===1){
   output=[{type:"function_call",id:"cancel-approval",call_id:"cancel-approval",name:"exec_command",arguments:JSON.stringify({cmd:"touch NEVER_APPROVED",sandbox_permissions:"require_escalated",justification:"Synthetic native approval cancellation fixture",max_output_tokens:100}),status:"completed"}];
  }else if(mode==="file"&&wire===1){
   assert.ok(inputs.includes(upload),"uploaded file must contain a native CLI-readable path");
   output=[{type:"function_call",id:"native-file-read",call_id:"native-file-read",name:"exec_command",arguments:JSON.stringify({cmd:"cat "+JSON.stringify(upload),max_output_tokens:100}),status:"completed"}];
  }else if(mode==="file"&&wire===2){
   assert.ok(inputs.includes("FIXTURE_FILE_CONTENT"),"native Codex file tool must read the uploaded copy");output=[message(finalText)];
  }else if(mode==="nine"&&wire===1){
   const current=JSON.stringify(body.input.findLast(m=>m.role==="user"&&JSON.stringify(m).includes("九张图片")));
   const count=(current.match(/data:image\/png;base64,/g)??[]).length;assert.equal(count,9);output=[message(finalText)];
  }else if(mode==="recovery-prelude" && wire===1){
   output=[call("README.md")];
  }else if(mode==="recovery-request" || mode==="recovery-compact"){
   failedRequestBytes=Buffer.concat(chunks).length;
   res.writeHead(413,{"Content-Type":"application/json"}).end(JSON.stringify({error:{message:"Payload Too Large",type:"request_too_large"}}));return;
  }else if(mode==="work-report"){
   if(wire===1){res.writeHead(503).end("busy");return;}
   assert.ok(!inputs.includes("AMR_RESULT"),"Work acceptance instructions must stay outside native Codex");
   output=[message("调查已完成，依据 README.md。")];
  }else output=[message(finalText)];
  res.writeHead(200,{"Content-Type":"text/event-stream"});
  const event=(type,data)=>res.write("data: "+JSON.stringify({type,...data})+"\n\n");
  event("response.created",{response:{id:"resp-"+requests.length,status:"in_progress",output:[]}});
  for(const [index,item]of output.entries()){
   if(item.type==="function_call")await new Promise(r=>setTimeout(r,40));
   event("response.output_item.added",{output_index:index,item});
   if(item.type==="message")event("response.output_text.delta",{output_index:index,content_index:0,delta:item.content[0].text});
   event("response.output_item.done",{output_index:index,item});
  }
  event("response.completed",{response:{id:"resp-"+requests.length,status:"completed",output,usage:{input_tokens:(sampleUsage ?? 360)-60,output_tokens:60,total_tokens:sampleUsage ?? 360}}});res.end();
 }catch(error){console.error(error);res.writeHead(500,{"Content-Type":"application/json"}).end('{}');}
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const ctx=new Context();
const {CommandRuntime}=await load("dsh-commands");
const commands=new CommandRuntime(ctx);
new SystemPrompt(ctx,{includeHarnessIdentity:false,includeRuntimeContext:false});
const tools=new ToolsService(ctx);tools.setExecutor(new NativeToolExecutor(ctx));
tools.guard(()=>assert.fail("Codex tools must never enter the DSH executor"));
new UserQuestionService(ctx);
await ctx.plugin(SessionProjectionRegistry);
const headerProjection = await ctx.sessionProjections.register(codexHeaderProjection);
const todosProjection = await ctx.sessionProjections.register(cliTodosProjection);
const metricsProjection = await ctx.sessionProjections.register(codexMetricsProjection);
await ctx.plugin(SandboxPolicyService,{mode:"read-only",workspaceRoot:cwd,additionalWritableRoots:[]});
await ctx.plugin(ApprovalService,{policy:"ask"});
ctx.on("user-questions/request",request=>{
 assert.equal(mode,"approval-cancel");
 const question=request.questions[0];assert.ok(question.options.some(o=>o.label==="拒绝并结束本轮"));
 return {answers:[{id:question.id,selected:["拒绝并结束本轮"]}]};
});
const images=new Map();
function png(value){
 const chunk=(name,data)=>{const type=Buffer.from(name),bytes=Buffer.concat([type,data]);let crc=0xffffffff;for(const v of bytes){crc^=v;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}const len=Buffer.alloc(4),sum=Buffer.alloc(4);len.writeUInt32BE(data.length);sum.writeUInt32BE((crc^0xffffffff)>>>0);return Buffer.concat([len,bytes,sum]);};
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(1,0);ihdr.writeUInt32BE(1,4);ihdr[8]=8;ihdr[9]=2;
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(Buffer.from([0,value,0,0]))),chunk('IEND',Buffer.alloc(0))]);
}
const refs=Array.from({length:9},(_,index)=>{const bytes=png(index*20);const attachmentId="sha256:"+createHash("sha256").update(bytes).digest("hex");images.set(attachmentId,bytes);return {attachmentId,bytes:bytes.length,width:1,height:1,mediaType:"image/png",name:"image-"+index+".png"};});
const fileRef={attachmentId:"sha256:"+"a".repeat(64),bytes:21,name:"uploaded.txt",mediaType:"text/plain"};
ctx.provide("attachments",{
 fileHostPath:ref=>ref.attachmentId===fileRef.attachmentId?upload:undefined,
 imageHostPath:()=>undefined,
 readImageRequest:async(ref,target,signal)=>{signal.throwIfAborted();imageReads++;return {data:images.get(ref.attachmentId),mediaType:"image/png",width:target.width,height:target.height};},
});
ctx.provide("llm",{
 prepareCall:async()=>{throw new LlmError("fixture adapter","NO_ADAPTER");},
 listConfigurableProviders:()=>[{provider:"fixture",settingsNs:"models",settingsPath:["providers","fixture"]}],
 resolveCallConfig:async value=>value,
 resolveModelInfo:async(_provider,id)=>({context:{contextWindow:id==="catalog-peer"?peerWindow:1_000_000},defaultMaxTokens:4096,inputModalities:["text","image"]}),
 imageRequestTarget:(_provider,_model,ref)=>({width:ref.width,height:ref.height,maxBytes:ref.bytes}),
 stream:request=>ctx.waterfall("llm/stream",request,()=>{nativeCalls++;return (async function*(){yield {type:"block-end",index:0,block:{type:"text",text:"Native DSH call"}};yield {type:"finish",reason:{kind:"stop"}};})();}),
});
ctx.provide("settings",{describe:()=>[{ns:"models",value:{providers:{fixture:{api:"openai-responses",baseURL:`http://127.0.0.1:${server.address().port}/v1`,apiKeyEnv:"FIXTURE_KEY",models:[{id:"fixture-coder",contextWindow:1_000_000},{id:"fixture-alternate",contextWindow:1_000_000},{id:"catalog-peer",contextWindow:1_000_000}]}}}}]});
ctx.provide("credentials",{resolve:async()=>({value:key})});
ctx.provide("workingDirectory",{ensure:async()=>cwd});
ctx.provide("agentLoop",{config:{maxParallelToolCalls:{get:()=>1}}});
const session=Session.create("native-codex-contract");
let modelState=modelProjection.init(),inboxState=inboxProjection.init();
ctx.on("session/event",(s,event)=>{
 if(s!==session)return;
 modelState=modelProjection.apply(modelState,event);inboxState=inboxProjection.apply(inboxState,event);
 trace.push({kind:"durable",event});
 if(mode==="steer"&&!steered&&event.type==="plugin:amr-codex/item"&&event.data.events.some(e=>e.method==="item/started"&&e.params?.item?.type==="commandExecution")){
  steered = true;
  queueMicrotask(() => {
    if (loseSteerAck) {
      agent.steer(createUserMessage({ source: { kind: "user" }, content: [{ type: "text", text: "改读 B，核对追加回执" }] }));
      return;
    }
    agent.steer(createUserMessage({ source: { kind: "user" }, content: [{ type: "file", attachment: {
      ...fileRef, attachmentId: "sha256:" + "f".repeat(64), name: "missing-steer.txt",
    } }] }));
    agent.steer(createUserMessage({source:{kind:"user"},content:[{type:"text",text:"不要再读取 A，改读 B"}]}));
  });
 }
});
ctx.on("agent/assistant-stream",({agent:subject,frame})=>{
 if(subject?.id!==session.id)return;
 trace.push({kind:"frame",frame:frame.type==="start"?{...frame,startedAfterSeq:session.seq-1}:frame});
});
const sessions=new SessionStore(ctx);sessions.flush=async()=>{};const leave=sessions.enter(session);await sessions.announce(session);
const agents=new AgentRegistry(ctx);
agent=new ReactLoopAgent(ctx,session.id,{provider:"fixture",model:"fixture-coder"},session,{modelSelection:()=>modelState,inbox:()=>inboxState},0,new AbortController().signal);
const nativeMethods = [agent.send, agent.cancel, agent.whenIdle, agent.runMaintenance];
const originalStatus = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(agent), "status");
const checkHostLifecycle = () => {
 assert.deepEqual([agent.cancel, agent.whenIdle, agent.runMaintenance], nativeMethods.slice(1));
 assert.equal(Object.hasOwn(agent, "status"), false);
 assert.deepEqual(Object.getOwnPropertyDescriptor(Object.getPrototypeOf(agent), "status"), originalStatus);
};
const checkNative = () => assert.deepEqual([agent.send, agent.cancel, agent.whenIdle, agent.runMaintenance], nativeMethods);
const detach=agents.enter(agent);await agents.announce(agent,"startup");
ctx.provide("workspaceRegistry",{get:id=>id==="project"?{id,path:cwd}:undefined,list:()=>[{id:"project",path:cwd,sessionIds:[session.id,"native-dsh-preserved"]}]});
const runtime=new CodexRuntime(root);
const harness=new CodexHarness({home,runtime});
const nativeStart=harness.start.bind(harness);let steerBeforeAck=false;
harness.start=async input=>{
 assert.equal(input.policy.sandbox,mode==="full-access"?"danger-full-access":"read-only");
 assert.equal(input.policy.approvalPolicy,["full-access","work-report"].includes(mode)?"never":"on-request");
 if(input.model.model==="fixture-alternate") assert.equal(input.model.effort,"low");
 const control=await nativeStart(input),nativeSteer=control.steer;
 control.steer=async(...args)=>{
  const restored=session.snapshotEvents().reduce((state,event)=>inboxProjection.apply(state,event),inboxProjection.init());
  assert.ok(restored["next-step"].some(m=>JSON.stringify(m).includes("改读 B")),"Steer must stay durable until native admission is acknowledged");
  steerBeforeAck=true;
  await nativeSteer(...args);
  if (loseSteerAck) { uncertainSends++; throw Error("fixture lost the native admission acknowledgement"); }
  await new Promise(resolve => setTimeout(resolve, 500));
 };
 return control;
};
const host=new DshHost(ctx,root,root,{...llmSdk,appendRecord:appendPluginRecord,emitAgentEvent},runtime);
const bridge=host.codex; bridge.runner=harness;
await mkdir(join(cwd,".dsh"));await writeFile(join(cwd,".dsh/memory-center.json"),"invalid JSON");
const memory=new MemoryTools({s:{account:{username:"fixture"},paused:false,projects:[{name:"fixture",target:{kind:"local",path:await realpath(cwd)}}]},controller:{},memory:{installationSession:async()=>undefined,finishConversation:async()=>{}}},ctx);
// An uninstalled config is ignored under DSH. Codex never binds memory tools.
await memory.bind(agent,new AbortController().signal);
host.memoryTools={remove(){},bind:async(subject,signal,allowed)=>{if(await bridge.enabled(subject.id))await memory.bind(subject,signal,allowed);},finished:async()=>{}};
const {BasicCompactionEngine}=await load("dsh-compaction-basic");
const compression=new BasicCompactionEngine(ctx,{auto:true});
let codexPreparation=0,pressureCalls=0;
compression.compactIfNeeded=async(subject)=>{pressureCalls++;assert.equal(await bridge.enabled(subject.id),false,"Codex must never run DSH pressure compaction");return null;};
compression.compactPressure=async(subject)=>{assert.equal(await bridge.enabled(subject.id),false,"Codex must never run DSH model-switch compaction");return null;};
for (const [service,method] of [[ctx.tools,"resolve"],[ctx.systemPrompt,"assemble"]]) {
 const original=service[method];service[method]=async function(input){
  const subject=input.agent??input.scope;
  if(subject?.id&&await bridge.enabled(subject.id)){codexPreparation++;throw Error("DSH preparation reached Codex");}
  return original.call(this,input);
 };
}
await bridge.ready;
bridge.bind(()=>({harness:projectHarness,assistant:{provider:"fixture",model:"fixture-coder",name:"项目",path:cwd}}));
ctx.on("agent/pre-step", async (_event, next) => {
 const decision = await next();
 if (decision.kind === "reject") return decision;
 return { ...decision, messages: [...decision.messages, ...["agent-instructions", "runtime-context", "skill-catalog", "skill-invocation", "time-context"].map(kind =>
  ({ id: randomUUID(), role: "user", source: { kind }, content: [{ type: "text", text: "DSH_INJECTED_" + kind }] }))] };
});
async function chat(text,content=[]){
 wire=0;agent.followup(createUserMessage({source:{kind:"user"},content:[{type:"text",text},...content]}));
 await agent.whenIdle();await Promise.resolve();
 const end=session.snapshotEvents().findLast(e=>e.type==="turn/end");
 assert.equal(end.data.reason.kind,"completed",JSON.stringify(end));
 return session.snapshotEvents().findLast(e=>e.type==="assistant/message").data.message.content.filter(b=>b.type==="text").map(b=>b.text).join("\n");
}
const workers=[];
ctx.sessionController={
 create:async({sessionId})=>{
  const workerSession=Session.create(sessionId),leave=sessions.enter(workerSession);await sessions.announce(workerSession);
  const worker=new ReactLoopAgent(ctx,sessionId,{provider:"fixture",model:"fixture-coder"},workerSession,{
   modelSelection:()=>workerSession.snapshotEvents().reduce((state,event)=>modelProjection.apply(state,event),modelProjection.init()),
   inbox:()=>workerSession.snapshotEvents().reduce((state,event)=>inboxProjection.apply(state,event),inboxProjection.init()),
  },0,new AbortController().signal);
  const detach=agents.enter(worker);await agents.announce(worker,"startup");workers.push({worker,leave,detach});return {sessionId};
 },
 prompt:async({sessionId,requestId,content})=>{agents.get(sessionId).followup(createUserMessage({source:{kind:"user",rpcId:requestId},content}));},
};
const results={};
try{
 projectHarness="dsh";
 const nativeSession=Session.create("native-dsh-preserved");
 const leaveNative=sessions.enter(nativeSession);await sessions.announce(nativeSession);
 const nativeAgent=new ReactLoopAgent(ctx,nativeSession.id,{provider:"native-chat",model:"non-responses"},nativeSession,{
  modelSelection:()=>nativeSession.snapshotEvents().reduce((state,event)=>modelProjection.apply(state,event),modelProjection.init()),
  inbox:()=>nativeSession.snapshotEvents().reduce((state,event)=>inboxProjection.apply(state,event),inboxProjection.init()),
 },0,new AbortController().signal);
 const detachNative=agents.enter(nativeAgent);await agents.announce(nativeAgent,"startup");
 try{
  nativeAgent.model.select({provider:"native-chat",model:"non-responses",reasoningEffort:"high"});
  for(const label of ["before-association","after-association"]){
   if(label==="after-association")projectHarness="codex";
   const beforeRequests=requests.length;
   nativeAgent.followup(createUserMessage({source:{kind:"user"},content:[{type:"text",text:label}]}));
   await nativeAgent.whenIdle();
   assert.equal(nativeSession.snapshotEvents().findLast(e=>e.type==="turn/end").data.reason.kind,"completed");
   assert.equal(nativeSession.snapshotEvents().findLast(e=>e.type==="assistant/message").data.message.content[0].text,"Native DSH call");
   assert.equal(requests.length,beforeRequests,"existing native conversations must not enter Codex");
   assert.deepEqual(nativeAgent.model.current(),{provider:"native-chat",model:"non-responses",reasoningEffort:"high"});
  }
  assert.equal((await bridge.conversation(nativeSession.id)).harness,"dsh");
  await assert.rejects(bridge.selectConversation(nativeSession.id,"codex"),/Responses/);
  results.existingNonResponsesConversationPreserved=true;
 }finally{nativeAgent.cancel({kind:"disposed"});await nativeAgent.whenIdle();detachNative();await nativeAgent.scope.dispose();leaveNative();}
 await bridge.selectConversation(session.id,"dsh");
 assert.equal(await chat("DSH_HISTORICAL_USER"),"Native DSH call");
 await bridge.selectConversation(session.id,"codex");
 assert.equal(await chat("第一轮：按 $dsh-native-fixture 请核对项目"),finalText);
 assert.equal(nativeCalls,3);assert.ok(JSON.stringify(requests.at(-1).input).includes("Synthetic project"));
 const codexReply=session.snapshotEvents().findLast(e=>e.type==="assistant/message").data.message;
 assert.equal(codexReply.source.kind,"model","Codex replies must survive DSH V4 cold restore");
 const actualEvents=session.snapshotEvents(), header={...session.header,delegationDepth:0};
 const artifact=restoreReleasedV4Artifact({header,events:actualEvents,inheritedEventCount:0},KNOWN_SESSION_EVENT_TYPES);
 Session.fromRestore(session.id,artifact.events,header,0);
 const oldEvents=structuredClone(actualEvents);
 const oldReply=oldEvents.findLast(e=>e.type==="assistant/message");
 delete oldReply.data.message.source.kind;
 delete oldReply.data.stream;
 const compress=rows=>zstdCompressSync(rows.map(row=>JSON.stringify(row)+"\n").join(""));
 const oldFile=join(root,"old-codex.zstd"), repaired=join(root,"repaired-codex.zstd");
 const bytes=Buffer.concat([compress([{type:"session",...header}]),compress(oldEvents)]);
 await writeFile(oldFile,bytes);
 const repair=await codexSessionRecovery(sdk);
 assert.deepEqual(await repair(oldFile,repaired),[oldReply.seq]);
 assert.deepEqual(await readFile(oldFile),bytes);
 const unmarked=join(root,"unmarked.zstd");
 await writeFile(unmarked,Buffer.concat([compress([{type:"session",...header}]),compress(oldEvents.filter(e=>e.type!=="plugin:amr-codex/start"))]));
 assert.deepEqual(await repair(unmarked,join(root,"unmarked-copy.zstd")),[]);
 assert.deepEqual(await repair(repaired,join(root,"twice.zstd")),[]);
 results.nativeColdRestore=true;
 assert.ok(codexHeaderProjection.stateSchema.safeParse(headerProjection.stateOf(session)).success);
 const metrics = metricsProjection.stateOf(session).view;
 assert.equal(metrics.stats.steps, 2);
 assert.equal(metrics.stats.turns, 1);
 assert.equal(metrics.usage.totalTokens, 720);
 assert.equal(session.snapshotEvents().findLast(e => e.type === "assistant/message").data.usage.totalTokens, 720);
 assert.ok(metrics.stats.decodeMs > 0);
 assert.equal(metrics.context.contextWindow, 950_000);
 results.nativeMetrics = metrics;
 const evidence = { trace: [...trace], history: [...session.snapshotEvents()], auditCases: {} };
 results.nativeDriver=true;results.nativeExecutionOnly=true;results.nativeSkillThroughDsh=true;
 results.nativePromptOwnership=true;results.nativeProjectInstructions=true;results.visibleHistoryTransferred=true;
 mode="full-access";setSandboxMode(session,"danger-full-access");setApprovalPolicy(session,"never");
 await Promise.resolve();
 assert.equal(await chat("按当前完全权限写入临时验证文件"),finalText);
 assert.equal(await readFile(join(cwd,"FULL_ACCESS_FILE"),"utf8"),"DSH_NATIVE_FULL");
 setSandboxMode(session,"read-only");setApprovalPolicy(session,"ask");await Promise.resolve();
 results.nativeSessionPermissions=true;results.fullAccessFileWrite=true;
 mode="plain";
 agent.model.select({provider:"fixture",model:"fixture-alternate",reasoningEffort:"low"});
 assert.equal(await chat("使用手动选择的其他 Responses 模型"),finalText);
 assert.equal(agent.model.current().model,"fixture-alternate");assert.equal(agent.model.current().reasoningEffort,"low");
 const routed = requests.at(-1);
 assert.equal(routed.model, "fixture-alternate");
 // Baseline must not read the intentionally hostile config installed in the bridge fixture.
 const stockHome = join(root, "stock-home"); await mkdir(stockHome);
 await stockCodexTurn({executable:await codexExecutable(),cwd,home:stockHome,baseURL:`http://127.0.0.1:${server.address().port}/v1`,key,
   model:"fixture-alternate",effort:"low",sandbox:"read-only",prompt:"同一模型的原生思考等级基线"});
 assert.equal(routed.reasoning.effort, "low");
 assert.deepEqual(routed.reasoning, requests.at(-1).reasoning, "DSH must preserve stock Codex reasoning for the selected model");
 results.stockReasoning = routed.reasoning;
 assert.equal(await chat("继续使用该对话的模型"),finalText);assert.equal(requests.at(-1).model,"fixture-alternate");
 results.manualResponseModelPreserved=true;
 const steerStart = session.snapshotEvents().length;
 mode="steer";await chat("依次读取 A 并等待纠偏");
 const steerHistory = session.snapshotEvents().slice(steerStart);
 evidence.auditCases["input-error"] = { history: steerHistory, trace: steerHistory.map(event => ({ kind: "durable", event })) };
 await writeFile(".runtime/native-chat-compat/native-evidence.json", JSON.stringify(evidence,null,2));
 assert.ok(JSON.stringify(requests.at(-1).input).includes("SYNTHETIC_B"));assert.equal(agent.inbox.nextStep.length,1);
 const held = agent.inbox.nextStep[0];
 assert.equal(held.content[0].attachment.name, "missing-steer.txt");
 const errorRecord = session.snapshotEvents().findLast(event => event.type === "plugin:amr-codex/input-error");
 assert.equal(errorRecord.data.messageId, held.id);
 assert.match(errorRecord.data.message, /无法取得附件/);
 assert.equal(session.snapshotEvents().findLast(event => event.type === "turn/end").data.reason.kind, "completed");
 assert.equal(bridge.uncertain(session.id), false);
 assert.ok(steerBeforeAck);results.steer=true;results.rejectedSteerKeptInInbox=true;results.steerDurableUntilAck=true;
 mode="approval-cancel";wire=0;agent.followup(createUserMessage({source:{kind:"user"},content:[{type:"text",text:"原生审批取消"}]}));await agent.whenIdle();
 assert.equal(session.snapshotEvents().findLast(e=>e.type==="turn/end").data.reason.kind,"aborted");
 assert.equal(wire,1);await assert.rejects(readFile(join(cwd,"NEVER_APPROVED")));results.nativeApprovalCancel=true;
 mode="file";await chat("读取已上传文件",[{type:"file",attachment:fileRef}]);results.uploadedFileReadByNativeCodex=true;
 mode="nine";const beforeImages=imageReads;await chat("核对九张图片",refs.map(attachment=>({type:"image",attachment})));assert.equal(imageReads-beforeImages,9);
 mode="plain";const afterImages=imageReads;await chat("然后纯文字继续");assert.equal(imageReads,afterImages);results.nineImagesAndTextFollowup=true;
 await chat("保留已卸载图片的句柄",[{type:"image",attachment:refs[0],offloaded:true}]);assert.equal(imageReads,afterImages);results.offloadedImageNotDecoded=true;
 const startRequests=requests.length;
 const plain={sessionId:session.id,provider:"fixture",model:"fixture-coder",messages:[]};
 for await(const _ of ctx.llm.stream(plain)){};for await(const _ of ctx.llm.stream({...plain,purpose:"compact"})){};
 assert.equal(requests.length,startRequests);results.unmarkedAndAuxiliaryPassThrough=true;
 projectHarness="dsh";
 assert.equal((await bridge.conversation(session.id)).harness,"codex","editing the project must preserve this conversation's CLI");
 await bridge.selectConversation(session.id,"dsh");checkNative();
 assert.equal(await commands.execute(agent,"/review",[],new AbortController().signal),undefined);assert.equal(metricsProjection.stateOf(session).view.enabled,false);
 let releaseMaintenance;
 const nativeMaintenance=agent.runMaintenance(()=>new Promise(resolve=>releaseMaintenance=resolve));
 await assert.rejects(bridge.selectConversation(session.id,"codex"),/正在运行/);
 checkNative();releaseMaintenance();await nativeMaintenance;
 assert.equal(await chat("切回 DSH"),"Native DSH call");
 const firstThread=JSON.parse(await readFile(join(root,"codex-threads",session.id+".json"),"utf8")).threadId;
 await bridge.selectConversation(session.id,"codex");
 assert.equal((await bridge.conversation(session.id)).source,"conversation");
 assert.equal(await chat("由对话下拉选择 Codex 后继续"),finalText);
 assert.equal(JSON.parse(await readFile(join(root,"codex-threads",session.id+".json"),"utf8")).threadId,firstThread);
 const runtimeRecord = session.snapshotEvents().findLast(e => e.type === "plugin:amr-codex/runtime")?.data;
 assert.equal(runtimeRecord?.threadId, firstThread);
 assert.equal(runtimeRecord.model, agent.model.current().model);
 assert.ok(runtimeRecord.cli && runtimeRecord.pluginVersion && runtimeRecord.policy.sandboxPolicy);
 for (const line of ["review", "review branch fixture-base", "review commit "+reviewSha, "review custom 核对测试断言与错误处理", "compact"]) {
   const action = line.split(" ")[0];
   const start = session.seq;
   assert.ok(commands.list(agent).some(cmd => cmd.name === action));
   assert.ok(!commands.list(nativeAgent).some(cmd => cmd.name === "review"), "Codex commands belong to the selected conversation");
   const submitted = await commands.execute(agent, "/"+line, [], new AbortController().signal);
   assert.equal(submitted?.result.kind, "success", JSON.stringify(submitted));
   await Promise.race([agent.whenIdle(), new Promise((_,reject) => setTimeout(() => reject(Error(action+" command timeout")),12000).unref())]);
   const events = session.snapshotEvents().filter(e => e.seq > start);
   assert.equal(events.findLast(e=>e.type==="turn/end")?.data.reason.kind, "completed",JSON.stringify(events.filter(e=>e.type==="turn/end")));
   assert.ok(events.some(e=>e.type==="plugin:amr-codex/item" && e.data.events.some(n=>n.params?.item?.type===(action==="review"?"exitedReviewMode":"contextCompaction"))),action);
   results[action+"Command"]=true;
   if (action === "review") (results.reviewTargets ??= []).push(line.split(" ")[1] ?? "uncommittedChanges");
 }
 const recoveryStart=session.seq;
 mode="recovery-prelude";
 assert.equal(await chat("读取 README 后核对剩余验收项"),finalText);
 for (const [name,stage] of [["recovery-request","responses"],["recovery-compact","compact"]]) {
   mode=name;wire=0;failedRequestBytes=0;
   const start=session.seq;
   if(stage==="compact"){
     const submitted=await commands.execute(agent,"/compact",[],new AbortController().signal);
     assert.equal(submitted?.result.kind,"success");
   } else agent.followup(createUserMessage({source:{kind:"user"},content:[{type:"text",text:"继续核对未完成的项目"}]}));
   await agent.whenIdle();
   const events=session.snapshotEvents().filter(e=>e.seq>start);
   assert.equal(events.findLast(e=>e.type==="turn/end")?.data.reason.kind,"error");
   const error=events.findLast(e=>e.type==="plugin:amr-codex/request-error");
   assert.deepEqual(error?.data.request,{stage,status:413,bytes:failedRequestBytes});
   assert.ok(failedRequestBytes>0);
   const history=session.snapshotEvents().filter(e=>e.seq>recoveryStart);
   evidence.auditCases[name]={history,trace:history.map(event=>({kind:"durable",event}))};
   results[name]={stage,bytes:failedRequestBytes};
 }
 await writeFile(".runtime/native-chat-compat/native-evidence.json",JSON.stringify(evidence));
 mode = "plan";
 assert.equal(await chat("记录验证步骤。如使用线程目标，创建验证目标并在核对完成后标记完成。"), finalText);
 if(progressTool==="update_plan") {
   const dock = cliTodosProjection.wire.view(todosProjection.stateOf(session));
   assert.deepEqual(dock.todos, []);
   assert.deepEqual(dock.closedPlan, [{id:"0",content:"Native plan fixture",status:"in_progress"}]);
 }
 else {
   const current = todosProjection.stateOf(session);
   assert.equal(current.goal?.objective, "Native goal fixture");
   assert.ok(session.snapshotEvents().some(e=>e.data.events?.some?.(n=>n.method==="thread/goal/updated" && n.params.goal.status==="active")));
   assert.equal(current.goal?.status, "complete");
   assert.deepEqual(session.snapshotEvents().reduce(cliTodosProjection.apply, cliTodosProjection.init()).goal, current.goal);
 }

 results.nativeProgress = progressTool;
 mode="steer"; wire=0; steered=false; loseSteerAck=true;
 const beforeLostAck = session.snapshotEvents().filter(e => e.type === "turn/start").length;
 agent.followup(createUserMessage({ source: { kind: "user" }, content: [{ type: "text", text: "核对回执丢失" }] }));
 await agent.whenIdle();
 assert.equal(uncertainSends, 1);
 assert.equal(session.snapshotEvents().filter(e => e.type === "turn/start").length, beforeLostAck + 1);
 assert.ok(bridge.uncertain(session.id));
 const waiting = agent.inbox.nextStep.find(m => m.content.some(p => p.text?.includes("核对追加回执")));
 assert.ok(waiting);
 assert.match(session.snapshotEvents().findLast(e => e.type === "plugin:amr-codex/input-error").data.message, /回执待核对/);
 mode="plain"; loseSteerAck=false;
 assert.equal(await chat("核对后发出独立消息"), finalText);
 assert.ok(agent.inbox.nextStep.some(m => m.id === waiting.id));
 assert.equal(uncertainSends, 1);
 await assert.rejects(bridge.selectConversation(session.id, "dsh"), /编辑或移除/);
 agent.inbox.remove(waiting.id);
 results.lostSteerAckHeldAcrossNextTurn=true;
 await bridge.selectConversation(session.id,"dsh");assert.equal(await chat("由对话下拉切回 DSH"),"Native DSH call");
 checkHostLifecycle();results.hostOwnsLifecycle=true;
 results.conversationCliSwitch=true;results.nativeThreadPreserved=true;
 await bridge.configure(session.id,"codex");mode="plain";assert.equal(await chat("已派发底座仍冻结为 Codex"),finalText);results.frozenDispatch=true;
 mode="plain";wire=0;
 const requestsBeforeFlush=requests.length,normalFlush=ctx.sessions.flush;
 let enterFlush,releaseFlush,heldFlush=false;
 const flushEntered=new Promise(r=>enterFlush=r),flushGate=new Promise(r=>releaseFlush=r);
 ctx.sessions.flush=async subject=>{
  if(subject===session&&!heldFlush&&subject.snapshotEvents().at(-1)?.type==="turn/end"){
   heldFlush=true;enterFlush();await flushGate;
  }
 };
 agent.inbox.splice("next-step",Infinity,0,[createUserMessage({source:{kind:"working-directory"},content:[{type:"text",text:"DSH_INJECTED_RESTORED_NOTICE"}]})]);
 agent.followup(createUserMessage({source:{kind:"user"},content:[{type:"text",text:"FLUSH_BOUNDARY_A"}]}));
 await flushEntered;releaseFlush();
 void Promise.resolve().then(()=>agent.followup(createUserMessage({source:{kind:"user"},content:[{type:"text",text:"FLUSH_BOUNDARY_B"}]})));
 await agent.whenIdle();ctx.sessions.flush=normalFlush;
 assert.equal(requests.length,requestsBeforeFlush+2);assert.equal(agent.inbox.nextTurn.length,0);results.completionWakeRetained=true;results.generatedNoticesDoNotWakeCodex=true;
 const beforeMaintenance=requests.length;let endMaintenance;
 const maintenance=agent.runMaintenance(()=>new Promise(r=>endMaintenance=r));
 agent.followup(createUserMessage({source:{kind:"user"},content:[{type:"text",text:"MAINTENANCE_STOP"}]}));
 agent.cancel({kind:"user"},{keepInbox:true});endMaintenance();await maintenance;await agent.whenIdle();
 assert.equal(requests.length,beforeMaintenance);assert.equal(agent.inbox.nextTurn.length,1);agent.cancel({kind:"user"});results.maintenanceStopRetainsQueue=true;
 mode="cancel";const reached=new Promise(r=>cancelReached=r);wire=0;agent.followup(createUserMessage({source:{kind:"user"},content:[{type:"text",text:"暂停这一轮"}]}));
 await reached;agent.followup(createUserMessage({source:{kind:"user"},content:[{type:"text",text:"QUEUED_BEFORE_STOP"}]}));
 agent.cancel({kind:"user"},{keepInbox:true});await agent.whenIdle();
 assert.equal(agent.inbox.nextTurn.length,1,"Stop must preserve queued input without executing it");assert.equal(wire,1);
 agent.cancel({kind:"user"});
 const immediateBefore=requests.length;
 agent.followup(createUserMessage({source:{kind:"user"},content:[{type:"text",text:"IMMEDIATE_STOP"}]}));agent.cancel({kind:"user"},{keepInbox:true});await agent.whenIdle();
 assert.equal(requests.length,immediateBefore,"synchronous Stop must cancel before native admission");assert.equal(agent.inbox.nextTurn.length,1);agent.cancel({kind:"user"});results.stopPreservesQueueWithoutExecuting=true;
 assert.equal(session.snapshotEvents().findLast(e=>e.type==="turn/end").data.reason.kind,"aborted");results.cancel=true;
 const turns=session.snapshotEvents().filter(e=>e.type==="turn/start").map(e=>e.data.turn);
 assert.deepEqual(turns,turns.map((_, i) => turns[0]+i),"CLI switching must preserve consecutive DSH turn identities");
 assert.equal(codexPreparation,0);assert.ok(pressureCalls>0);results.noDshPreparationOrCompaction=true;results.malformedMemoryIsolated=true;
 mode="work-report";wire=0;
 await runtime.configureRetry({enabled:true,intervalSeconds:1,idempotentProviders:["fixture"]});
 const workerSessions=[];
 runtime.workerWait=id=>{workerSessions.push(id);};
 const selection={provider:"fixture",model:"fixture-coder",name:"fixture",path:cwd};
 assert.equal(await host.checkWorkerModel(selection,"codex",AbortSignal.timeout(3000)),undefined);
 await assert.rejects(host.start({kind:"local",workspaceId:"project",name:"fixture",path:join(cwd,"stale")},
  selection,"do not submit","stale",async()=>assert.fail("unexpected session"),false,true,"standard",[],undefined,"amr-result","codex"),/目录发生变化/);
 assert.equal(wire,0);
 results.workerAdmission=true;
 const workId=await host.start({kind:"local",workspaceId:"project",name:"fixture",path:cwd},
  selection,"核对 README.md 后交回调查结果","work-report",async()=>{},false,true,"standard",[],undefined,"amr-result","codex");
 await agents.get(workId).whenIdle();
 const receipt=await host.observe(workId);assert.equal(receipt.state,"done");assert.equal(receipt.result,"调查已完成，依据 README.md。");results.workPromptPreserved=true;
 assert.deepEqual(workerSessions,[workId]);assert.equal(wire,2);
 const diagnostics=agents.get(workId).session.snapshotEvents().filter(e=>e.type==="plugin:amr-codex/diagnostic").map(e=>e.data.event.params);
 const outage=diagnostics.find(p=>p.waiting===true);
 assert.ok(outage?.waitId && outage.since && outage.nextAt);
 assert.ok(diagnostics.some(p=>p.waitId===outage.waitId && p.turnId===outage.turnId && p.waiting===false));
 results.work503Recovery=true;
 // The first reply crosses the previous 244,800 threshold. The second crosses the new 90% threshold.
 mode="plain";
 const startPressure=session.seq;
 const compactions=()=>session.snapshotEvents().filter(e=>e.seq>startPressure && e.type==="plugin:amr-codex/item")
   .flatMap(e=>e.data.events).filter(e=>e.method==="item/completed" && e.params?.item?.type==="contextCompaction");
 sampleUsage=300_000;
 await chat("记录低于新阈值的用量");
 sampleUsage=899_000;
 await chat("记录接近新阈值的用量");
 sampleUsage=900_100;
 await chat("继续并记录超过新阈值的用量");
 assert.equal(compactions().length,0,"300k and 899k must stay inside the DSH window");
 sampleUsage=undefined;
 await chat("继续验证原生压缩");
 assert.equal(compactions().length,1,"Codex must compact at its native threshold for the larger window");
 results.nativeAutoCompaction=true;
 agent.model.select({provider:"fixture",model:"catalog-peer"});
 await chat("验证 DSH 容量覆盖个人模型目录");
 assert.equal(requests.at(-1).model,"catalog-peer");
 assert.equal(metricsProjection.stateOf(session).view.context.contextWindow,950_000);
 assert.equal(await readFile(catalogPath,"utf8"),personalCatalog);
 results.dshCatalogWins=true;
 peerWindow=1_200_000;
 await chat("继续使用调大窗口的同一模型");
 assert.equal(metricsProjection.stateOf(session).view.context.contextWindow,1_140_000);
 assert.equal(session.snapshotEvents().findLast(e=>e.type==="plugin:amr-codex/runtime").data.threadId,firstThread);
 results.expandedExistingThread=true;
 mode="studio";wire=0;
 const studioDir=join(cwd,"studio-run");await mkdir(studioDir);
 const studioRunner=new CodexHarness({home,runtime});
 try {
  const studio=await generateStudioWithCodex(ctx,studioRunner,root,{provider:"fixture",model:"fixture-coder",name:"fixture",path:studioDir},
   {workDir:studioDir,prompt:"fixture sprite",transparent:true});
  assert.equal(Buffer.from(studio.image).toString(),"STUDIO_FIXTURE");
  results.studioAppServer=true;
 } finally { studioRunner.dispose(); }
 const homeText=await readFile(join(root,"codex-threads",session.id+".json"),"utf8");assert.ok(!homeText.includes(key));
 await writeFile(".runtime/native-chat-compat/native-sdk-results.json",JSON.stringify({result:"PASS",...results,requests:requests.length},null,2));
 console.log(JSON.stringify({result:"PASS",...results,requests:requests.length}));
}finally{
 await host.dispose();for(const {worker,leave,detach} of workers){worker.cancel({kind:"disposed"});await worker.whenIdle();detach();await worker.scope.dispose();leave();}
 agent.cancel({kind:"disposed"});await agent.whenIdle();detach();await agent.scope.dispose();leave();await ctx.fiber.dispose();
 server.closeAllConnections();server.close();await new Promise(r=>setTimeout(r,100));await rm(root,{recursive:true,force:true});await rm(cwd,{recursive:true,force:true});
}
