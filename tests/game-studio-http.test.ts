import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { zipSync, unzipSync } from 'fflate';
import { createHandler } from '../src/http.js';
import type { Workbench } from '../src/workbench.js';

test('Work admission precedes game routes; kits, embedded demos and project files have distinct boundaries',async t=>{
  const base=await mkdtemp(join(tmpdir(),'work-studio-http-'));
  t.after(()=>rm(base,{recursive:true,force:true}));
  const root=join(base,'dist'); await mkdir(root);
  const source=resolve('templates/wechat-minigame'), target={kind:'local',path:source,workspaceId:'open'};
  let opened=true;
  const work={s:{account:{username:'owner'},projects:[{id:'game',target},{id:'control',controller:{},target},{id:'cloud',target:{kind:'cloud'}}]},
    validateTarget: async(value:unknown)=>{assert.equal(value,target);if(!opened)throw Error('目标项目已关闭');}, requireLogin:()=>{}};
  const archive=zipSync({'README.md':Buffer.from('game')});
  for (const file of ['wechat-minigame.zip','studio-engine.zip','collector.zip','voxel.zip']) await writeFile(join(root,file),archive);
  await writeFile(join(root,'collector.html'),'<canvas></canvas>');
  const server=createServer(createHandler(work as unknown as Workbench,base,req=>req.headers.authorization==='owner'?undefined:403));
  await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));
  t.after(()=>new Promise<void>(done=>{server.closeAllConnections();server.close(()=>done());}));
  const address=server.address();assert.ok(address && typeof address!=='string');const url=`http://127.0.0.1:${address.port}/amr-test-work/`;
  const hdr={Authorization:'owner','X-Hikwork-Client':'1'};
  assert.equal((await fetch(url+'examples/collector.html')).status,403);
  const trusted=await fetch(url+'examples/collector.html',{headers:{Authorization:'owner'}});assert.equal(trusted.status,200);assert.match(trusted.headers.get('Content-Security-Policy')!,/sandbox allow-scripts;/);assert.equal((await trusted.text()),'<canvas></canvas>');
  assert.equal((await fetch(url+'examples/private.html',{headers:hdr})).status,404);
  assert.equal((await fetch(url+'api/game-studio/starter.zip',{headers:{Authorization:'owner'}})).status,403);
  for(const kit of ['engine','starter','collector','voxel']) {const r=await fetch(url+`api/game-studio/${kit}.zip`,{headers:hdr});assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'application/zip');assert.ok(unzipSync(new Uint8Array(await r.arrayBuffer()))['README.md']);}
  const post=(route:string,input:object)=>fetch(url+'api/game-studio/'+route,{headers:hdr,method:'POST',body:JSON.stringify(input)});
  const report=await post('preflight',{projectId:'game'});assert.equal(report.status,200);assert.equal((await report.json()).verdict,'warn');
  assert.equal((await post('preflight',{projectId:'game',path:base})).ok,false);
  for(const id of ['control','cloud','unknown']) assert.equal((await post('preflight',{projectId:id})).ok,false);
  opened=false;assert.equal((await post('preflight',{projectId:'game'})).ok,false);
  for(const route of ['upload','execute','publish','../../publish'])assert.equal((await post(route,{projectId:'game'})).status,404);
});
