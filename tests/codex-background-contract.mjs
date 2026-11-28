import {createServer} from 'node:http';
import {mkdir,writeFile,mkdtemp} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
import {CodexHarness} from '../src/codex-harness.js';
import { CodexMirror } from '../src/codex-mirror.js';
import { codexHeaderProjection } from '../src/codex-header.js';
let header = codexHeaderProjection.init();
const mirror = new CodexMirror({}, {turn: 1, step: 1}, 'fixture', (_session, type, data) => {
  header = codexHeaderProjection.apply(header, { type, data, time: Date.now() });
});
const root=resolve('.runtime/always-on/background-route'),fixture=await mkdtemp(join(tmpdir(),'codex-route-spec-')),cwd=join(fixture,'project'),home=join(fixture,'home');
await mkdir(root,{recursive:true});await mkdir(cwd,{recursive:true});await mkdir(home,{recursive:true});
await writeFile(join(home,'config.toml'),'sandbox_mode = "workspace-write"\napproval_policy = "never"\n');
let serial=0,parentA=0,heldChildResponse,releaseChild,childOnB,childWasMisrouted;
const childReady=new Promise(r=>releaseChild=r),crossed=new Promise(r=>childOnB=r),requests=[],notifications=[];
const message=text=>({type:'message',id:'msg-'+(++serial),role:'assistant',phase:'final_answer',status:'completed',content:[{type:'output_text',text,annotations:[]}]});
const call=(name,args,namespace)=>({type:'function_call',id:'fc-'+(++serial),call_id:'call-'+serial,name,...namespace?{namespace}:{},arguments:JSON.stringify(args),status:'completed'});
function send(res,output){res.writeHead(200,{'content-type':'text/event-stream'});const event=(type,data)=>res.write('data: '+JSON.stringify({type,...data})+'\n\n');event('response.created',{response:{id:'resp-'+(++serial),status:'in_progress',output:[]}});for(const[index,item]of output.entries()){event('response.output_item.added',{output_index:index,item});if(item.type==='message')event('response.output_text.delta',{output_index:index,content_index:0,delta:item.content[0].text});event('response.output_item.done',{output_index:index,item});}event('response.completed',{response:{id:'resp-'+serial,status:'completed',output,usage:{input_tokens:100,output_tokens:10,total_tokens:110}}});res.end();}
const serverFor=route=>createServer(async(req,res)=>{
 try{
 const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks).toString());const text=JSON.stringify(body.input),child=text.includes('CHILD_BACKGROUND_FIXTURE')&&!text.includes('PARENT_ROUTE_FIXTURE');
 requests.push({route,model:body.model,auth:req.headers.authorization,headers:req.headers,child,input:body.input});
 if(route==='A'&&child){if(!requests.some(r=>r.route==='B')){heldChildResponse=res;releaseChild();return;}send(res,[message('CHILD_COMPLETED')]);childOnB();return;}
 if(route==='A'){
  if(parentA++===0)send(res,[call('spawn_agent',{message:'CHILD_BACKGROUND_FIXTURE: do one synthetic echo, then finish.',fork_context:false},'multi_agent_v1')]);
  else {await childReady;send(res,[message('PARENT_A_COMPLETED')]);}
  return;
 }
 if(child){childWasMisrouted={route,model:body.model,auth:req.headers.authorization};send(res,[message('CHILD_COMPLETED')]);childOnB();return;}
 if(heldChildResponse){const held=heldChildResponse;heldChildResponse=undefined;send(held,[call('exec_command',{cmd:'echo CHILD_STEP_AFTER_PARENT_COMPLETED',max_output_tokens:100})]);}
 await crossed;send(res,[message('PARENT_B_COMPLETED')]);
 }catch(error){console.error(error);if(!res.headersSent)res.writeHead(400);res.end('{}');}
});
const a=serverFor('A'),b=serverFor('B');await new Promise(r=>a.listen(0,'127.0.0.1',r));await new Promise(r=>b.listen(0,'127.0.0.1',r));
const harness=new CodexHarness({home});
const run=async(model,server,key,prompt)=>{let finish;const done=new Promise(r=>finish=r);const control=await harness.start({id:'native-background-route',sessionId:'native-background-route',dshSessionId:'native-background-route',root,cwd,model:{model,baseURL:'http://127.0.0.1:'+server.address().port+'/v1',headers:{Authorization:'Bearer '+key},contextWindow:131072,catalogPeers:async()=>[{model:"fixture-b",contextWindow:131072}]},prompt,images:[],message(){},threadReady:async id=>{mirror.threadId=id;},notification:e=>{notifications.push(e);mirror.accept(e);},request:async()=>({decision:'accept'}),finished:async value=>finish(value)});const outcome=await done;await control.settled;return outcome;};
try{
 const timeout=setTimeout(()=>{console.error('route probe timeout');process.exitCode=1;harness.dispose();a.closeAllConnections();a.close();b.closeAllConnections();b.close();},18000);timeout.unref();
 const first=await run('fixture-a',a,'key-A','PARENT_ROUTE_FIXTURE start background child');
 const second=await run('fixture-b',b,'key-B','PARENT_ROUTE_FIXTURE change provider now');
 for (let attempt=0; attempt<60 && header.children[0]?.status!=='completed'; attempt++) await new Promise(r=>setTimeout(r,50));
 await mirror.whenIdle();
 assert.equal(header.children.length,1);
 const [child]=header.children;
 assert.notEqual(child.name, "Codex · " + child.id.slice(-8), "read the real child nickname from the CLI");
 assert.match(child.task,/CHILD_BACKGROUND_FIXTURE/);
 assert.equal(child.result,'CHILD_COMPLETED');
 assert.equal(child.status,'completed');
 assert.match(child.activity,/CHILD_STEP_AFTER_PARENT_COMPLETED/);
 const evidence={header,first,second,childWasMisrouted,requests:requests.map(({input,...rest})=>rest),methods:notifications.map(e=>({method:e.method,threadId:e.params?.threadId}))};
 await writeFile(join(root,'evidence.json'),JSON.stringify(evidence,null,2));await writeFile(join(root,'requests.json'),JSON.stringify(requests,null,2));clearTimeout(timeout);assert.equal(first.state,'done');assert.equal(second.state,'done');assert.equal(childWasMisrouted,undefined);assert.equal(requests.filter(r=>r.child).length,2);assert.ok(requests.filter(r=>r.child).every(r=>r.route==='A'&&r.auth==='Bearer key-A'));console.log(JSON.stringify({result:'PASS',nativeCli:true,childRoutePinned:true,parentRouteChanged:true}));
}finally{harness.dispose();a.closeAllConnections();a.close();b.closeAllConnections();b.close();}
