import { stockCodexTurn } from "./stock-codex-turn.mjs";
// Real CLI harness preservation: native tools, skills/MCP, live terminal and persistent thread.
// Synthetic model and local fixtures only; no user Codex home, live account or business tool.
import assert from "node:assert/strict";
import template from "../vendor/codex/model-template.json" with { type: "json" };
import { createServer } from "node:http";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { CodexHarness,codexExecutable } from "../src/codex-harness.ts";
import { codexInteraction } from "../src/codex-interactions.ts";

await mkdir(".runtime/native-chat-compat", {recursive:true});
const root = await mkdtemp(join(tmpdir(), "amr-codex-native-"));
const home = join(root,"home"), cwd = join(root,"project");
await mkdir(home); await mkdir(cwd);
const skill = join(cwd,".agents/skills/fixture-native-skill/SKILL.md");
await mkdir(join(cwd,".agents/skills/fixture-native-skill"),{recursive:true});
await writeFile(skill,"---\nname: fixture-native-skill\ndescription: Local native-harness contract fixture.\n---\nNATIVE_SKILL_BODY_MARKER\n");
const mcp = join(root,"mcp.mjs"), mcpLog = join(root,"mcp.log");
const startupDelay = process.argv.includes("--slow-mcp") ? 32_000 : 0;
await writeFile(mcp,`import {createInterface} from 'node:readline';import {appendFileSync} from 'node:fs';
process.on('uncaughtException',error=>{appendFileSync(${JSON.stringify(mcpLog)},error.stack+'\\n');process.exit(1);});
const send=m=>process.stdout.write(JSON.stringify(m)+'\\n');let pendingCall,requestId=0;
const toolResult=()=>({content:[{type:'text',text:'NATIVE_MCP_RESULT_MARKER MCP_MULTI_FORM_VALUES_OK'},{type:'image',mimeType:'image/png',data:'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGMIaFhAEmIY1TCqYfhqAABUDXAQ1mqW8wAAAABJRU5ErkJggg=='}]});
createInterface({input:process.stdin}).on('line',async line=>{const m=JSON.parse(line);appendFileSync(${JSON.stringify(mcpLog)},JSON.stringify(m)+'\\n');
if(m.id===undefined)return;
if(m.method==='initialize')await new Promise(resolve=>setTimeout(resolve,${startupDelay}));
if(m.id==='form-'+requestId&&m.result){
 const content=m.result.content;
 if(m.result.action!=='accept'||JSON.stringify(content?.scopes)!==JSON.stringify(['read','write'])||Object.hasOwn(content,'optionalScopes'))throw Error('MCP array form response corrupted');
 send({jsonrpc:'2.0',id:pendingCall,result:toolResult()});return;
}
if(m.method==='tools/call'){
 pendingCall=m.id;send({jsonrpc:'2.0',id:'form-'+(++requestId),method:'elicitation/create',params:{mode:'form',message:'Native multi-select fixture',requestedSchema:{type:'object',required:['scopes'],properties:{scopes:{type:'array',items:{type:'string',enum:['read','write']},minItems:1},optionalScopes:{type:'array',items:{type:'string',enum:['read','write']},minItems:1}}}}});return;
}
const result=m.method==='initialize'?{protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'native-fixture',version:'1'}}:
m.method==='tools/list'?{tools:[{name:'native_ping',description:'Return NATIVE_MCP_RESULT_MARKER',inputSchema:{type:'object',properties:{}}}]}:
{};
send({jsonrpc:'2.0',id:m.id,result});});`);
const enablePlan = process.argv.includes("--update-plan");
await writeFile(join(home,"config.toml"),`${enablePlan ? "tools.update_plan.enabled = true\n" : ""}model_reasoning_effort = "medium"\nsandbox_mode = "workspace-write"\napproval_policy = "on-request"\n[mcp_servers.fixture]\nrequired = true\nstartup_timeout_sec = 120\ncommand = "node"\nargs = [${JSON.stringify(mcp)}]\n`);
const requests=[],notifications=[],interactions=[];
let stage=0, terminalSession, proxiedCatalog,baselineCatalog,savedDefaultEffort;
let baseline=false, stockInstructions, pluginInstructions;
const server=createServer(async(req,res)=>{
 try {
  const chunks=[];for await(const c of req)chunks.push(c);
  const body=JSON.parse(Buffer.concat(chunks).toString());requests.push(body);
  if (!stage) await writeFile(".runtime/native-chat-compat/native-first-input.json",JSON.stringify(body.input,null,2));
  assert.equal(req.headers.authorization,"Bearer fixture-dsh-secret");
  const names=body.tools?.map(t=>t.name);
  await writeFile(".runtime/native-chat-compat/native-tool-catalog.json",JSON.stringify(body.tools,null,2));
  const instructions=body.instructions ?? body.input.find(item=>item.role==="developer")?.content[0]?.text;
  let output;
  const call=(name,args,namespace)=>({type:"function_call",id:"fc-"+stage,call_id:"call-"+stage,name,...(namespace?{namespace}:{}),arguments:JSON.stringify(args),status:"completed"});
  const message=text=>({type:"message",id:"msg-"+stage,role:"assistant",phase:"final_answer",status:"completed",content:[{type:"output_text",text,annotations:[]}]});
  if(baseline){stockInstructions=instructions;baselineCatalog=body.tools;output=[message("原生基线完成。")];}
  else if(stage===0){
   assert.equal(body.reasoning.effort,"medium");
   proxiedCatalog=body.tools;
   if (enablePlan) assert.ok(JSON.stringify(body.tools).includes('"update_plan"'));
   pluginInstructions=instructions;
   assert.ok(JSON.stringify(proxiedCatalog).includes("native_ping"), "required MCP missing from first turn");
   assert.ok(names.includes("exec_command"),"native exec_command must remain available");
   assert.ok(JSON.stringify(body.input).includes("NATIVE_SKILL_BODY_MARKER"),"native CLI must load the explicit skill body");
   output=[call("exec_command",{cmd:"node -e 'process.stdout.write(\"BACKGROUND_READY\\n\");setTimeout(()=>process.stdout.write(\"BACKGROUND_DONE\\n\"),1600)'",yield_time_ms:100,max_output_tokens:200})];
  } else if(stage===1){
   const text=JSON.stringify(body.input);terminalSession=/session(?: ID|_id| id)?[\\:\s"]+(\d+)/i.exec(text)?.[1];
   assert.ok(terminalSession,"native command should yield a resumable terminal: "+text.slice(-1800));
   output=[message("后台终端已启动。")];
  } else if(stage===2){
   assert.equal(body.reasoning.effort,"high");
   output=[call("write_stdin",{session_id:Number(terminalSession),chars:"",yield_time_ms:2500,max_output_tokens:200})];
  } else if(stage===3){
   assert.ok(JSON.stringify(body.input).includes("BACKGROUND_DONE"),"native terminal must survive across DSH turns");
   output=[message("同一原生终端已完成。")];
  } else if(stage===4){
   assert.equal(body.reasoning.effort,"medium","native default must replace the previous sticky high");
   const patch="*** Begin Patch\n*** Add File: native-edit.txt\n+NATIVE_EDIT_MARKER\n*** End Patch";
   const tool=body.tools.find(t=>t.name==="apply_patch");
   output=[tool ? tool.type==="custom"?{type:"custom_tool_call",id:"patch-1",call_id:"patch-call",name:"apply_patch",input:patch,status:"completed"}:call("apply_patch",{input:patch})
    : call("exec_command",{cmd:"node -e 'require(\"node:fs\").writeFileSync(\"native-edit.txt\",\"NATIVE_EDIT_MARKER\\n\")'",max_output_tokens:100})];
  } else if(stage===5){
   assert.match(await readFile(join(cwd,"native-edit.txt"),"utf8"),/NATIVE_EDIT_MARKER/);
   output=[message("原生文件修改完成。")];
  } else if(stage===6||stage===8){
   assert.equal(body.reasoning.effort,stage===6?"none":"high");
   const namespace=body.tools.find(t=>t.type==="namespace"&&t.name==="mcp__fixture");
   const tool=namespace?.tools.find(t=>t.name==="native_ping")??body.tools.find(t=>/fixture.*native_ping/.test(t.name??""));
   assert.ok(tool,"native MCP tool must remain available: "+names.join(", "));
   output=[call(tool.name,{},namespace?.name)];
  } else if(stage===7||stage===9){
   await writeFile(".runtime/native-chat-compat/native-mcp-input.json",JSON.stringify(body.input,null,2));
   assert.ok(JSON.stringify(body.input).includes("MCP_MULTI_FORM_VALUES_OK")) ;
   assert.ok(JSON.stringify(body.input).includes("NATIVE_MCP_RESULT_MARKER"),"native MCP result must reach the model");
   assert.ok(JSON.stringify(body.input).includes("data:image/"),"native MCP image must reach the native model input");
   if(stage===9)assert.equal(interactions.filter(i=>i.params?._meta?.codex_approval_kind==="mcp_tool_call").length,1,"native MCP session approval must persist");
   output=[message("原生 MCP 调用完成。")];
  } else if(stage===12){
   output=[call("exec_command",{cmd:"node -e 'setTimeout(()=>{},30000)'",yield_time_ms:100,max_output_tokens:100})];
  } else if(stage===13){
   output=[message("等待用户从顶部面板停止终端。")];
  } else if(stage===11){
   assert.ok(!JSON.stringify(body.input).includes("原生文件修改完成"),"native fork must exclude later turns");output=[message("原生分支完成。")];
  } else {
   assert.equal(body.reasoning.effort,"medium","resume must restore the saved native default rather than sticky high");
   assert.ok(JSON.stringify(body.input).includes("原生文件修改完成"),"thread/resume must retain Codex history");
   output=[message("原生线程恢复完成。")];
  }
  if(!baseline)stage++;
  res.writeHead(200,{"Content-Type":"text/event-stream"});
  const event=(type,data)=>res.write("data: "+JSON.stringify({type,...data})+"\n\n");
  event("response.created",{response:{id:"resp-"+stage,status:"in_progress",output:[]}});
  for(const [index,item] of output.entries()){
   event("response.output_item.added",{output_index:index,item});
   if(item.type==="message")event("response.output_text.delta",{output_index:index,content_index:0,delta:item.content[0].text});
   event("response.output_item.done",{output_index:index,item});
  }
  event("response.completed",{response:{id:"resp-"+stage,status:"completed",output,usage:{input_tokens:200,output_tokens:50,total_tokens:250}}});res.end();
 }catch(error){console.error(error);res.writeHead(400,{"Content-Type":"application/json"}).end('{}');}
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const { CodexRuntime } = await import("../src/codex-runtime.js");
const runtime = new CodexRuntime(root);
let harness=new CodexHarness({home,runtime});
const model={model:"fixture-coder",baseURL:`http://127.0.0.1:${server.address().port}/v1`,headers:{Authorization:"Bearer fixture-dsh-secret"},contextWindow:1_000_000,catalogPeers:async()=>[{model:"fixture-native-peer",contextWindow:1_000_000}]};
const run=async(prompt,extra={})=>{
 let complete;const done=new Promise(r=>complete=r);
 const control=await harness.start({id:"native-runtime",sessionId:"native-runtime",dshSessionId:extra.sessionId ?? "native-runtime",root,cwd,model,prompt,images:[],message(){},notification:e=>notifications.push(e),threadReady:async(_id,effort)=>{savedDefaultEffort=effort;},request:async(method,params)=>{
   interactions.push({method,params});await writeFile(".runtime/native-chat-compat/native-requests.json",JSON.stringify(interactions,null,2));
   if(method==="item/tool/requestUserInput" || method==="tool/requestUserInput")return {answers:Object.fromEntries(params.questions.map(q=>[q.id,{answers:[q.options[0].label]}]))};
   if(method==="mcpServer/elicitation/request")return codexInteraction({ctx:{userQuestions:{ask:async r=>({answers:r.questions.map(q=>({id:q.id,selected:q.id==="scopes"?["read","write"]:q.id==="optionalScopes"?[]:["本会话允许"]}))})}}},method,params,new AbortController().signal);
   return {decision:"accept"};
 },finished:async r=>complete(r),...extra});
 const outcome=await Promise.race([done,new Promise((_,reject)=>{const t=setTimeout(()=>reject(Error("native harness contract timeout")),45000);t.unref();})]);
 assert.equal(outcome.state,"done",JSON.stringify(outcome));await control.settled;return control;
};
async function directBaseline() {
 await stockCodexTurn({executable:await codexExecutable(),cwd,home,baseURL:model.baseURL,key:"fixture-dsh-secret",
   model:"fixture-coder",prompt:"原生工具目录基线"});
}
try{
 const first=await run("按 $fixture-native-skill 启动一个后台终端");
 assert.equal(notifications.findLast(e=>e.method==="thread/tokenUsage/updated")?.params.tokenUsage.modelContextWindow,950_000);
 const roster = runtime.terminals.get("native-runtime");
 const {rows: live} = await roster.list();
 assert.equal(live.length, 1, "the native header lists the actual surviving PTY");
 assert.equal(live[0].processId, terminalSession);
 assert.equal(await roster.stop("codex:missing"), false);
 const beforeRejected=requests.length;await assert.rejects(run("尝试热切换到较小容量",{model:{...model,contextWindow:32768}}),/上下文容量/);assert.equal(requests.length,beforeRejected);
 await assert.rejects(run("使用尚未加载目录的新模型",{model:{...model,model:"new-custom-model"}}),/后台任务/);
 const second=await run("继续读取后台终端",{model:{...model,model:"fixture-native-peer",effort:"high"}});assert.equal(second.threadId,first.threadId);
 const ended = (await roster.list(live[0].id)).rows.find(row => row.id === live[0].id);
 assert.equal(ended?.status, "completed");
 assert.match(ended.text, /BACKGROUND_DONE/);
 await run("修改文件");await run("调用本地 MCP",{model:{...model,effort:"none"}});await run("再次调用 MCP，沿用原生会话审批",{model:{...model,effort:"high"}});
 assert.ok((await readFile(mcpLog,"utf8")).includes("tools/call"));
 harness.dispose();await new Promise(r=>setTimeout(r,100));
 harness=new CodexHarness({home,runtime});await run("恢复后继续",{thread:{id:first.threadId,defaultEffort:savedDefaultEffort}});
 const firstTurn=notifications.find(e=>e.method==="turn/completed").params.turn.id;
 await run("在第一轮建立分支",{sessionId:"native-fork",thread:{id:first.threadId,fork:true,lastTurnId:firstTurn}});
 assert.equal(stage,12);
 await run("启动可停止的后台终端", {sessionId:"native-fork"});
 const current = runtime.terminals.get("native-fork");
 const [target] = (await current.list()).rows;
 assert.ok(target);
 assert.equal(await runtime.terminals.get("native-runtime").stop(target.id), false);
 assert.equal(await current.stop(target.id), true);
 for (let attempt=0; attempt<50 && !(await current.list()).rows[0]?.finishedAt; attempt++) await new Promise(r=>setTimeout(r,100));
 assert.equal((await current.list()).rows[0]?.status, "killed");
 baseline=true;await directBaseline();
 assert.ok(stockInstructions);
 assert.equal(pluginInstructions.trim(),template.base_instructions.trim(),"DSH models use the bundled CLI instructions");
 // The CLI describes picker-visible models inside its native spawn_agent tool.
 for(const group of baselineCatalog) {
   for(const tool of group.tools ?? [group]) {
     if(tool.name==="spawn_agent") tool.description=tool.description.replace(
       /Available model overrides[^\n]*\n(?:- `[^\n]*\n)+/, "No picker-visible model overrides are currently loaded.\n");
   }
 }
 assert.deepEqual(proxiedCatalog,baselineCatalog,"native tools differ only in the model picker supplied by DSH");
 await writeFile(".runtime/native-chat-compat/native-runtime-results.json",JSON.stringify({result:"PASS",realCodex:true,liveModel:false,requests:requests.length,nativeExec:true,nativeFileEdit:true,nativeSkill:true,nativeMcp:true,nativeMcpImage:true,nativeToolsPreserved:true,nativeMcpSessionApproval:true,nativeMcpTypedForm:true,nativeFork:true,nativeEffortReset:true,contextSwitchKeepsLiveThread:true,terminalAcrossTurns:true,threadResume:true,threadId:first.threadId,notifications:notifications.map(e=>e.method)},null,2));
 console.log(JSON.stringify({result:"PASS",nativeExec:true,nativeFileEdit:true,nativeSkill:true,nativeMcp:true,nativeMcpImage:true,nativeToolsPreserved:true,nativeMcpSessionApproval:true,nativeMcpTypedForm:true,nativeFork:true,nativeEffortReset:true,contextSwitchKeepsLiveThread:true,terminalAcrossTurns:true,threadResume:true}));
}finally{await writeFile(".runtime/native-chat-compat/native-mcp-log.txt",await readFile(mcpLog,"utf8").catch(()=>""));harness.dispose();server.closeAllConnections();server.close();await new Promise(r=>setTimeout(r,100));await rm(root,{recursive:true,force:true});}
