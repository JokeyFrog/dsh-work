// Offline contract check against the installed DSH runtime; no profile, model or external traffic.
import assert from 'node:assert/strict';
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { zstdCompressSync } from 'node:zlib';
const sdk = process.argv[2] ?? '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules';
const {Session,appendPluginRecord,KNOWN_SESSION_EVENT_TYPES} = await import(pathToFileURL(join(sdk,'@deepseek-ai/dsh-session/lib/index.js')));
const {restoreReleasedV4Artifact} = await import(pathToFileURL(join(sdk,'@deepseek-ai/dsh-session-format-v3-to-v4/lib/index.js')));
const {createSystemMessage,createUserMessage,createAssistantMessage} = await import(pathToFileURL(join(sdk,'@deepseek-ai/dsh-llm/lib/index.js')));
const {Context} = await import(pathToFileURL(join(sdk,'@deepseek-ai/cordis/lib/index.js')));
await mkdir('.runtime',{recursive:true});
const root=await mkdtemp(resolve('.runtime/channel-contract-'));
try {
  const outfile=join(root,'host.mjs');
  await build({entryPoints:['src/dsh.ts'],outfile,bundle:true,platform:'node',format:'esm',packages:'external'});
  const pluginFile=join(root,'lib/index.js');
  await build({entryPoints:['src/index.ts'],outfile:pluginFile,bundle:true,platform:'node',format:'esm',packages:'external'});
  await cp('package.json',join(root,'package.json'));
  const {inject,apply:applyWorkbench}=await import(pathToFileURL(pluginFile));
  const {DshHost}=await import(pathToFileURL(outfile));
  const session=Session.create('channel-contract');
  let flushed=0, persistenceLists=0;
  let handler;
  const ctx={on(){},connection:{admit(req){return req.headers.authorization==='fixture-owner' ? {peer:{principal:{kind:'owner'}}} : req.headers.authorization==='fixture-guest' ? {peer:{principal:{kind:'guest'}}} : {rejection:401};}},webServer:{register(route){handler=route.handler;return ()=>{handler=undefined;};}},sessions:{async flush(){flushed++;},get(id){return id===session.id?session:undefined;}},sessionPersistence:{async list(){persistenceLists++;return [{header:session.header,location:"fixture",revision:"fixture-revision"}];}},sessionController:{agents:{resolveAgent:async()=>({agent:{session}})}}};
  // A live Session accepts this sequence; the persisted V4 reader enforces its system head on restart.
  const fresh=Session.create('controller-cold-restart');
  const coldHost=new DshHost({...ctx, sessions:{flush:async()=>{}},
    sessionController:{agents:{resolveAgent:async()=>({agent:{session:fresh}})}},
    sessionQuery:{observeSession:async()=>({events:fresh.snapshotEvents(),[Symbol.dispose](){}})},
  },root,resolve('.'),{appendRecord:appendPluginRecord});
  await coldHost.controllerRecord(fresh.id,'工作进展','first');
  fresh.append('turn/start',{turn:1});
  fresh.append('step/start',{turn:1,step:1});
  fresh.append('system/message',{turn:1,step:1,message:createSystemMessage('native system')},{surfaceOp:'append'});
  fresh.append('step/end',{turn:1,step:1});
  fresh.append('turn/end',{turn:1,reason:{kind:'completed'}});
  const artifact={header:{...fresh.header,delegationDepth:0},events:fresh.snapshotEvents(),inheritedEventCount:0};
  restoreReleasedV4Artifact(artifact,KNOWN_SESSION_EVENT_TYPES);
  assert.deepEqual(fresh.deriveMessages().map(m=>m.role),['system']);
  const history=await coldHost.controllerHistory(fresh.id);
  assert.equal(history.length,1);assert.equal(history[0].text,'工作进展');assert.ok(!history[0].input);
  assert.deepEqual((await coldHost.controllerTranscript(fresh.id)).map(e=>[e.role,e.text]),[['record','工作进展']]);
  const damaged=artifact.events.map(event=>{
    if(event.type!=='plugin:amr-test-work/controller-record')return event;
    const {ignorable,...rest}=event;
    return {...rest,type:'user/message',surfaceOp:'append'};
  });
  assert.throws(()=>restoreReleasedV4Artifact({...artifact,events:damaged},KNOWN_SESSION_EVENT_TYPES),/protected first surface head/);
  const sourceFile=join(root,'source.zstd'),copy=join(root,'restored.zstd');
  const jsonl=rows=>rows.map(row=>JSON.stringify(row)).join('\n')+'\n';
  const sourceBytes=Buffer.concat([zstdCompressSync(jsonl([{type:'session',...artifact.header}])),zstdCompressSync(jsonl(damaged))]);
  await writeFile(sourceFile,sourceBytes);
  const recover=(input,output)=>JSON.parse(execFileSync(process.execPath,['--import','tsx','scripts/recover-controller-session.ts',sdk,input,output],{encoding:'utf8'}));
  assert.deepEqual(recover(sourceFile,copy).changed,[damaged[0].seq]);
  assert.deepEqual(await readFile(sourceFile),sourceBytes);
  assert.deepEqual(recover(copy,join(root,'second.zstd')).changed,[]);
  const projectSession=Session.create('project-channel-contract',[],{...session.header,id:'project-channel-contract',cwd:root});
  ctx.workspaceRegistry={list:()=>[{id:'project',path:root,sessionIds:[projectSession.id]}],archivedSessionIds:[]};
  ctx.sessionController.list=async()=>({items:[{sessionId:projectSession.id,cwd:root,running:false,projections:{values:{title:'SDK 项目对话'}}}]});
  // Services must be owned by a sibling plugin. Root-owned services and plain
  // objects bypass Cordis's dependency gate and hide missing production injects.
  const runtime=new Context();
  const {SessionProjectionRegistry}=await import(pathToFileURL(join(sdk,'@deepseek-ai/dsh-session-projection/lib/index.js')));
  await runtime.plugin(SessionProjectionRegistry);
  const {default:LocalCredentialProvider}=await import(pathToFileURL(join(sdk,'@deepseek-ai/dsh-credentials-local/lib/index.js')));
  const nativeCredentials=await runtime.plugin(LocalCredentialProvider,{path:join(root,'native-credentials.yaml'),watch:false});
  const services=await runtime.plugin({name:'contract-services',apply(provider){
    for(const name of new Set([...inject,'sessions'])) if(!['credentials','sessionProjections'].includes(name))provider.provide(name,ctx[name]??{});
  }});
  // Exercise the actual bundled entrypoint: a disposed Cordis scope must stop
  // Workbench timers, not merely make its injected service proxies inactive.
  const setTimer=globalThis.setTimeout,clearTimer=globalThis.clearTimeout;
  const timers=new Set(),cleared=new Set();
  globalThis.setTimeout=(fn,delay,...args)=>{const handle=setTimer(fn,delay,...args);if(delay===1000)timers.add(handle);return handle;};
  globalThis.clearTimeout=handle=>{if(timers.has(handle))cleared.add(handle);return clearTimer(handle);};
  try {
    const actual=await runtime.plugin({name:'actual-workbench-lifecycle',inject,apply:scoped=>applyWorkbench(scoped,{dataDir:join(root,'lifecycle')})});
    assert.equal(timers.size,3,'actual plugin starts synchronization, supervision and notification delivery independently');
    const server=createServer(handler);
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    try {
      const url=`http://127.0.0.1:${server.address().port}/amr-test-work/api/cast/portable-status`;
      assert.equal((await fetch(url,{headers:{'X-Hikwork-Client':'1'}})).status,401);
      assert.equal((await fetch(url,{headers:{'X-Hikwork-Client':'1',Authorization:'fixture-guest'}})).status,403);
      const response=await fetch(url,{headers:{'X-Hikwork-Client':'1',Authorization:'fixture-owner',Host:'dsh.internal',Origin:'https://dsh.internal'}});
      assert.equal(response.status,200);assert.equal((await response.json()).fileName,'AmrMeetingCast.exe');
      const runtimeUrl=url.replace('cast/portable-status','codex-runtime/status');
      assert.equal((await fetch(runtimeUrl,{headers:{'X-Hikwork-Client':'1',Authorization:'fixture-guest'}})).status,403);
      const settings=await fetch(runtimeUrl,{headers:{'X-Hikwork-Client':'1',Authorization:'fixture-owner'}});
      assert.equal(settings.status,200);assert.equal((await settings.json()).platform,process.platform);
      for (const action of ['retry','install','wait-status','stop-wait']) {
        const url = runtimeUrl.replace('/status', '/' + action);
        const call = (owner, data) => fetch(url, { method: 'POST', headers: {'X-Hikwork-Client':'1',Authorization:owner,'Content-Type':'application/json'},body:JSON.stringify(data) });
        assert.equal((await call('fixture-guest', {})).status, 403);
        assert.equal((await call('fixture-owner', {url:'fixture'})).status, 400);
      }
      const invalid=await fetch(runtimeUrl.replace('/status','/configure'),{method:'POST',headers:{'X-Hikwork-Client':'1',Authorization:'fixture-owner','Content-Type':'application/json'},body:'{"mode":"invalid"}'});
      assert.equal(invalid.status,400);
    } finally {server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    await actual.dispose();
    assert.equal(cleared.size,timers.size,'actual plugin disposal must clear all three timers');
  } finally {
    for(const handle of timers)clearTimer(handle);
    globalThis.setTimeout=setTimer;globalThis.clearTimeout=clearTimer;
  }
  let brokenHost;
  const missingDependency=await runtime.plugin({name:'missing-session-injection',inject:inject.filter(name=>name!=='sessions'),apply(scoped){
    brokenHost=new DshHost(scoped,root,resolve('.'),{appendRecord:appendPluginRecord});
  }});
  await assert.rejects(brokenHost.controllerRecord(session.id,'主控执行完成：实际记录','run:1'),/cannot get property "sessions" without inject/);
  assert.equal(session.snapshotEvents().length,1,'the record is appended before the failed flush');
  assert.equal(flushed,0);
  await missingDependency.dispose();
  let noPersistence;
  const missingPersistence=await runtime.plugin({name:'missing-history-persistence-injection',inject:inject.filter(name=>name!=='sessionPersistence'),apply(scoped){
    noPersistence=new DshHost(scoped,root,resolve('.'),{appendRecord:appendPluginRecord});
  }});
  await assert.rejects(noPersistence.controllerHistoryVersions([session.id]),/cannot get property "sessionPersistence" without inject/);
  await missingPersistence.dispose();
  let host;
  const consumer=await runtime.plugin({name:'contract-workbench',inject,apply(scoped){
    host=new DshHost(scoped,root,resolve('.'),{appendRecord:appendPluginRecord});
  }});
  const versions=await host.controllerHistoryVersions([session.id]);assert.ok(versions.has(session.id));assert.equal(persistenceLists,1);
  await host.controllerRecord(session.id,'主控执行完成：实际记录','run:1');
  await host.controllerRecord(session.id,'主控执行完成：实际记录','run:1');
  assert.equal(session.deriveMessages().length,0);
  assert.equal(session.snapshotEvents().length,1);
  const records=await host.controllerRecords(session.id,-1);
  assert.deepEqual(records.records.map(r=>[r.role,r.text]),[['record','主控执行完成：实际记录']]);
  assert.equal((await host.controllerRecords(session.id,records.afterSeq)).records.length,0);
  const restored=Session.create(session.id,session.snapshotEvents(),session.header);
  ctx.sessions.get=()=>restored;
  ctx.sessionController.agents.resolveAgent=async()=>({agent:{session:restored}});
  assert.equal((await host.controllerRecords(session.id,-1)).records.length,1);
  assert.equal(flushed,2);
  await consumer.dispose();
  await assert.rejects(host.controllerRecord(session.id,'不得写入已卸载插件','run:2'),/inactive context/);
  assert.equal(restored.snapshotEvents().filter(e=>e.type==="plugin:amr-test-work/controller-record").length,1);
  const reloaded=await runtime.plugin({name:'reloaded-workbench',inject,apply(scoped){
    host=new DshHost(scoped,root,resolve('.'),{appendRecord:appendPluginRecord});
  }});
  await host.controllerRecord(session.id,'主控执行完成：实际记录','run:1');
  assert.equal(restored.snapshotEvents().filter(e=>e.type==="plugin:amr-test-work/controller-record").length,1,'pending record survives reload without duplication');
  assert.equal(flushed,3);
  restored.append('user/message',{id:'private-input',role:'user',source:{kind:'user',rpcId:'ui:private'},content:[{type:'text',text:'DSH-PRIVATE-CONTRACT'}]},{surfaceOp:'append'});
  restored.append('user/message',{id:'internal-notice',role:'user',source:{kind:'user',rpcId:'amr-notice:contract'},content:[{type:'text',text:'内部通知提示词'}]},{surfaceOp:'append'});
  const legacy={id:'amr-record:legacy',role:'user',source:{kind:'user',rpcId:'amr-record:legacy'},content:[{type:'text',text:'已有记录'}]};
  restored.append('user/message',legacy,{surfaceOp:'append'});
  await host.controllerRecord(session.id,'已有记录','legacy');
  const projected=await host.controllerRecords(session.id,-1);
  assert.deepEqual(projected.records.map(r=>r.text),['主控执行完成：实际记录','已有记录']);
  assert.equal(projected.afterSeq,restored.snapshotEvents().at(-1).seq);
  assert.ok(restored.deriveMessages().some(m=>m.content.some(b=>b.text==='DSH-PRIVATE-CONTRACT')),'private input remains in local native history');
  await reloaded.dispose();
  let projectHost;
  const projectConsumer=await runtime.plugin({name:'project-conversation-channel',inject,apply(scoped){
    projectHost=new DshHost(scoped,root,resolve('.'),{appendRecord:appendPluginRecord});
  }});
  const target={kind:'local',workspaceId:'project',path:root,name:'SDK 项目'};
  assert.deepEqual(await projectHost.projectConversations(target,new AbortController().signal),[{id:projectSession.id,title:'SDK 项目对话',running:false}]);
  let nativePrompts=0;
  ctx.sessionController.agents.resolveAgent=async()=>({agent:{session:projectSession,status:'idle',model:{select(){assert.fail('must preserve native model');}},ctx:{tools:{restrict(){assert.fail('must preserve native tools');}}}}});
  ctx.sessionController.prompt=async request=>{
    nativePrompts++;
    projectSession.append('turn/start',{turn:1});
    projectSession.append('step/start',{turn:1,step:1});
    projectSession.append('user/message',createUserMessage({source:{kind:'user',rpcId:request.requestId},content:request.content}),{surfaceOp:'append'});
    projectSession.append('assistant/message',{turn:1,step:1,stream:[],message:createAssistantMessage({source:{kind:'model',provider:'fixture',model:'fixture'},content:[{type:'text',text:'SDK 原生对话继续答复'}]})},{surfaceOp:'append'});
    projectSession.append('step/end',{turn:1,step:1});
    projectSession.append('turn/end',{turn:1,reason:{kind:'completed'}});
  };
  for(let replay=0;replay<2;replay++)assert.equal(await projectHost.promptProjectConversation(target,projectSession.id,'继续项目上下文','stable-project-input',new AbortController().signal),'SDK 原生对话继续答复');
  assert.equal(nativePrompts,1,'real native log replay must not submit twice');
  await projectConsumer.dispose();
  await services.dispose();await nativeCredentials.dispose();
  console.log('PASS: real Cordis dependency recovery, append/flush, idempotent reload, private DSH input isolation, project conversation catalog and native continuation replay');
} finally { await rm(root,{recursive:true,force:true}); }
