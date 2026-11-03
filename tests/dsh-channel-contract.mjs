// Offline contract check against the installed DSH runtime; no profile, model or external traffic.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const sdk = process.argv[2] ?? '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules';
const {Session} = await import(pathToFileURL(join(sdk,'@deepseek-ai/dsh-session/lib/index.js')));
await mkdir('.runtime',{recursive:true});
const root=await mkdtemp(resolve('.runtime/channel-contract-'));
try {
  const outfile=join(root,'host.mjs');
  await build({entryPoints:['src/dsh.ts'],outfile,bundle:true,platform:'node',format:'esm',packages:'external'});
  const {DshHost}=await import(pathToFileURL(outfile));
  const session=Session.create('channel-contract');
  let flushed=0;
  const ctx={on(){},sessions:{async flush(){flushed++;}},sessionController:{agents:{resolveAgent:async()=>({agent:{session}})}}};
  const host=new DshHost(ctx,root,resolve('.'));
  await host.controllerRecord(session.id,'主控执行完成：实际记录','run:1');
  await host.controllerRecord(session.id,'主控执行完成：实际记录','run:1');
  assert.equal(session.deriveMessages().length,1);
  assert.equal(session.deriveMessages()[0].content[0].text,'主控执行完成：实际记录');
  const records=await host.controllerRecords(session.id,-1);
  assert.deepEqual(records.records.map(r=>[r.role,r.text]),[['record','主控执行完成：实际记录']]);
  assert.equal((await host.controllerRecords(session.id,records.afterSeq)).records.length,0);
  const restored=Session.create(session.id,session.snapshotEvents(),session.header);
  ctx.sessionController.agents.resolveAgent=async()=>({agent:{session:restored}});
  assert.equal((await host.controllerRecords(session.id,-1)).records.length,1);
  assert.equal(flushed,2);
  console.log('PASS: real DSH append, visible conversation projection, stable record identity, restore and cursor replay');
} finally { await rm(root,{recursive:true,force:true}); }
