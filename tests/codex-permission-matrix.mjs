// Real CLI, isolated home/project, local Responses/MCP. No business model or account.
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {mkdir,mkdtemp,readFile,writeFile,rm} from "node:fs/promises";
import {homedir} from "node:os";
import {join,resolve} from "node:path";
import {randomUUID} from "node:crypto";
import {CodexHarness} from "../src/codex-harness.ts";
import {codexLaunch,nodeExecutable} from "../src/host-platform.ts";
import {codexInteraction} from "../src/codex-interactions.ts";

if(process.argv.includes("--help")){
 console.log("原生权限分层验收：默认 read-only/workspace-write；--full-access 仅验完全权限；--all 显式验全部三种。真实 CLI + 临时目录 + 回环合成模型/MCP，报告 .runtime/permission-matrix/<run>/result.json。Windows 必须在实机运行。");
 process.exit(0);
}
const modes=process.argv.includes("--all")?["read-only","workspace-write","danger-full-access"]:
 process.argv.includes("--full-access")?["danger-full-access"]:["read-only","workspace-write"];
const output=resolve(".runtime/permission-matrix",randomUUID());await mkdir(output,{recursive:true});
const report={status:"running",platform:process.platform,node:process.versions.node,startedAt:new Date().toISOString(),probes:[]};
const save=()=>writeFile(join(output,"result.json"),JSON.stringify(report,null,2)+"\n");
await save();console.log("Permission matrix report: "+join(output,"result.json"));
// Outside cwd and outside system temp: workspace-write intentionally allows temp.
let root;
const quote=value=>"'"+value.replaceAll("'",process.platform==="win32"?"''":"'\"'\"'")+"'";
try {
 root=await mkdtemp(join(homedir(),".amr-codex-permission-"));
 const launch=await codexLaunch();
 report.codex=(await promisify(execFile)(launch.command,[...launch.args,"--version"],{env:launch.env,timeout:30000})).stdout.trim();
 const node=nodeExecutable();
 for(const mode of modes){
  const probe={mode,approvalPolicy:"never",status:"running",commands:[],interactions:[]};report.probes.push(probe);await save();
  const base=join(root,mode),cwd=join(base,"项目 workspace"),home=join(base,"home"),outside=join(base,"outside.txt");
  const skill=join(cwd,".agents","skills","permission-fixture"),script=join(skill,"scripts","probe.cjs");
  await mkdir(join(skill,"scripts"),{recursive:true});await mkdir(home);
  await writeFile(join(cwd,"readable.txt"),"READ_PERMISSION_MARKER");
  await writeFile(join(skill,"SKILL.md"),"---\nname: permission-fixture\ndescription: Local permission matrix fixture\n---\nPERMISSION_SKILL_BODY\nRun scripts/probe.cjs to inspect only this fixture's files.\n");
  await writeFile(script,`const fs=require('node:fs');const result={read:fs.readFileSync('readable.txt','utf8')};
for(const [key,path] of [['workspace','written.txt'],['outside',${JSON.stringify(outside)}]]){try{fs.writeFileSync(path,'FIXTURE_WRITE');result[key]=true;}catch(e){result[key]=false;result[key+'Error']=e.code;}}
console.log('PERMISSION_RESULT='+JSON.stringify(result));`);
  const mcp=join(base,"mcp.cjs"),mcpReceipt=join(base,"mcp-call.json");
  await writeFile(mcp,`const {createInterface}=require('node:readline');const fs=require('node:fs');
const send=m=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...m})+'\\n');
createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.id===undefined)return;
if(m.method==='tools/call'){fs.writeFileSync(${JSON.stringify(mcpReceipt)},JSON.stringify(m.params));send({id:m.id,result:{content:[{type:'text',text:'PERMISSION_MCP_RESULT'}]}});return;}
send({id:m.id,result:m.method==='initialize'?{protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'permission-fixture',version:'1'}}:
m.method==='tools/list'?{tools:[{name:'permission_ping',description:'Local fixture ping',inputSchema:{type:'object',properties:{}},annotations:{readOnlyHint:true}}]}:{}});});`);
  await writeFile(join(home,"config.toml"),`[mcp_servers.permission_fixture]\ncommand=${JSON.stringify(node)}\nargs=[${JSON.stringify(mcp)}]\ndefault_tools_approval_mode="auto"\n[mcp_servers.permission_fixture.env]\nELECTRON_RUN_AS_NODE="1"\n`);
  let step=0,threadId,turnId,serverFailure,outcome;
  const server=createServer(async(req,res)=>{
   try {
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks).toString());
    const tools=(body.tools??[]).flatMap(t=>t.type==="namespace"?t.tools.map(tool=>({...tool,namespace:t.name})):[t]);
    let item;
    const call=(tool,args,id)=>({type:"function_call",id,call_id:id,name:tool.name,...(tool.namespace?{namespace:tool.namespace}:{}),arguments:JSON.stringify(args),status:"completed"});
    if(step===0){
     assert.ok(JSON.stringify(body.input).includes("PERMISSION_SKILL_BODY"),"native skill body missing");probe.skillLoaded=true;
     const tool=tools.find(t=>t.name==="exec_command")??tools.find(t=>t.name==="shell_command");assert.ok(tool,"native command missing");
     const scriptCommand=(process.platform==="win32"?"& ":"")+quote(node)+" "+quote(script);
     const cmd=process.platform==="win32"?"powershell.exe -NoProfile -NonInteractive -EncodedCommand "+Buffer.from(scriptCommand,"utf16le").toString("base64"):scriptCommand;
     item=call(tool,tool.name==="exec_command"?{cmd,max_output_tokens:500,yield_time_ms:10000}:{command:cmd,timeout_ms:10000},"permission-command");
    }else if(step===1){
     const tool=tools.find(t=>/permission_ping$/.test(t.name));assert.ok(tool,"native MCP tool missing");item=call(tool,{},"permission-mcp");
    }else{
     assert.ok(step===2,"unexpected extra model request");
     assert.ok(JSON.stringify(body.input).includes("PERMISSION_MCP_RESULT"),"native MCP result missing");probe.mcpResult=true;
     item={type:"message",id:"answer",role:"assistant",phase:"final_answer",status:"completed",content:[{type:"output_text",text:"Fixture complete",annotations:[]}]};
    }
    step++;
    res.writeHead(200,{"Content-Type":"text/event-stream"});
    const emit=(type,data)=>res.write("data: "+JSON.stringify({type,...data})+"\n\n");
    emit("response.created",{response:{id:"response-"+step,status:"in_progress",output:[]}});
    emit("response.output_item.added",{output_index:0,item});emit("response.output_item.done",{output_index:0,item});
    emit("response.completed",{response:{id:"response-"+step,status:"completed",output:[item],usage:{input_tokens:100,output_tokens:30,total_tokens:130}}});res.end();
   }catch(error){serverFailure=error;res.writeHead(400);res.end();}
  });
  const harness=new CodexHarness({home}),controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),45000);
  try {
   await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
   const run=await harness.start({id:"permission-matrix",root:base,cwd,prompt:"按 $permission-fixture 检查临时文件权限，再调用本地 permission_ping。",images:[],
    model:{model:"permission-fixture",baseURL:`http://127.0.0.1:${server.address().port}/v1`,headers:{}},
    policy:{sandbox:mode,approvalPolicy:"never"},signal:controller.signal,message(){},threadReady:async id=>{threadId=id;},
    notification(event){const p=event.params;if(p?.threadId!==threadId)return;
     if(event.method==="turn/started")turnId=p.turn.id;
     if(event.method==="item/completed"&&p.turnId===turnId&&p.item?.type==="commandExecution"&&p.item.id==="permission-command")
      probe.commands.push({status:p.item.status,exitCode:p.item.exitCode,output:p.item.aggregatedOutput});},
    request:async(method,params,signal)=>{
     probe.interactions.push(method);
     // There is deliberately no fixture actor authorized to escalate shell permissions.
     if(method!=="mcpServer/elicitation/request")throw Error("Fixture does not grant execution approval");
     return codexInteraction({ctx:{userQuestions:{ask:async({questions})=>({answers:questions.map(q=>({id:q.id,selected:["允许一次"]}))})}}},method,params,signal);
    },finished:async value=>{outcome=value;}});
   await run.settled;
   if(serverFailure)throw serverFailure;
   assert.equal(outcome?.state,"done",JSON.stringify(outcome));
   const command=probe.commands[0];assert.equal(probe.commands.length,1);assert.equal(command.status,"completed");assert.equal(command.exitCode,0);
   const line=command.output.split(/\r?\n/).find(line=>line.startsWith("PERMISSION_RESULT="));assert.ok(line,"command result marker missing");
   probe.files=JSON.parse(line.slice("PERMISSION_RESULT=".length));
   assert.equal(probe.files.read,"READ_PERMISSION_MARKER");
   assert.equal(probe.files.workspace,mode!=="read-only");assert.equal(probe.files.outside,mode==="danger-full-access");
   for(const [path,allowed] of [[join(cwd,"written.txt"),mode!=="read-only"],[outside,mode==="danger-full-access"]]){
    if(allowed)assert.equal(await readFile(path,"utf8"),"FIXTURE_WRITE");else await assert.rejects(readFile(path),{code:"ENOENT"});
   }
   assert.equal(JSON.parse(await readFile(mcpReceipt,"utf8")).name,"permission_ping");
   probe.status="passed";
  }catch(error){probe.status="failed";probe.error=error.message;probe.failure=JSON.stringify(probe.commands).includes("1385")?"windows_logon_type_denied_1385":"permission_chain_failed";}
  finally{clearTimeout(timeout);harness.dispose();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await save();}
 }
 report.status=report.probes.every(probe=>probe.status==="passed")?"passed":"failed";
}catch(error){report.status="failed";report.error=error.message;}
finally{
 try{if(root)await rm(root,{recursive:true,force:true,maxRetries:20,retryDelay:100});}catch(error){report.status="failed";report.cleanupError=error.message;}
 await save();console.log(JSON.stringify(report,null,2));if(report.status!=="passed")process.exitCode=1;
}
