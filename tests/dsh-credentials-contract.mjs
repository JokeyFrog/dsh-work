// Installed native provider, isolated document and fresh processes. No live credentials.
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,rm,stat,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {build} from 'esbuild';
const sdk=process.env.DSH_SDK_ROOT??'/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules';
const [mode,dir]=process.argv.slice(2);
if(mode){
 const {Context}=await import(pathToFileURL(join(sdk,'@deepseek-ai/cordis/lib/index.js')));
 const {default:Provider}=await import(pathToFileURL(join(sdk,'@deepseek-ai/dsh-credentials-local/lib/index.js')));
 const {dshCredentialEntries}=await import(pathToFileURL(join(dir,'adapter.mjs')));
 const runtime=new Context();const fork=await runtime.plugin(Provider,{path:join(dir,'credentials.yaml'),watch:false});
 try{
  const entry=dshCredentialEntries(runtime.credentials)('synthetic-service','synthetic-account');
  if(mode==='write')await entry.setPassword('synthetic-native-secret');
  else if(mode==='read')assert.equal(await entry.getPassword(),'synthetic-native-secret');
  else if(mode==='update')await entry.setPassword('synthetic-updated-secret');
  else if(mode==='read-updated')assert.equal(await entry.getPassword(),'synthetic-updated-secret');
  else if(mode==='delete')assert.equal(await entry.deleteCredential(),true);
  else if(mode==='absent')assert.equal(await entry.getPassword(),null);
  assert.equal((await runtime.credentials.readRecord('other-plugin/retained')).key,'synthetic-unrelated-key');
 }finally{await fork.dispose()}
}else{
 await mkdir('.runtime',{recursive:true});const root=await mkdtemp(resolve('.runtime/dsh-native-credentials-'));
 try{
  await build({entryPoints:['src/dsh-credential-store.ts'],outfile:join(root,'adapter.mjs'),bundle:true,platform:'node',format:'esm'});
  await writeFile(join(root,'credentials.yaml'),'# Keep this comment\nversion: 1\nrefs: {}\nrecords:\n  other-plugin/retained:\n    kind: api-key\n    key: synthetic-unrelated-key\n',{mode:0o600});
  for(const action of ['write','read','update','read-updated','delete','absent']){
   const r=spawnSync(process.execPath,[fileURLToPath(import.meta.url),action,root],{env:process.env,encoding:'utf8',timeout:30000});
   assert.equal(r.status,0,'native credential operation failed: '+action+'\n'+r.stderr);
  }
  const text=await readFile(join(root,'credentials.yaml'),'utf8');assert.ok(text.startsWith('# Keep this comment\n'));
  if(process.platform!=='win32')assert.equal((await stat(join(root,'credentials.yaml'))).mode&0o777,0o600);
  console.log('PASS: installed DSH native credential create, fresh-process read, update, delete, absence, unrelated records/comments and owner-only mode');
 }finally{await rm(root,{recursive:true,force:true})}
}
