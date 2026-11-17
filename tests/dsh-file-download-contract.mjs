// Installed DSH file actions + real binary route; isolated bytes and no native saves.
import assert from 'node:assert/strict';
import {readFile,mkdir,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {build} from 'esbuild';
await mkdir('.runtime/file-download',{recursive:true});
const root=await mkdtemp(resolve('.runtime/file-download/sdk-contract-'));
let server,actions;
try {
  await build({entryPoints:['src/http.ts','src/files.ts'],outdir:root,bundle:true,platform:'node',format:'esm',packages:'external'});
  const {createHandler}=await import(pathToFileURL(join(root,'http.js')));
  const {FileTransfers}=await import(pathToFileURL(join(root,'files.js')));
  const bytes=Buffer.from('%PDF-1.7\nisolated original PDF bytes\n%%EOF');
  const files=new FileTransfers(root,{call:async args=>{await writeFile(args.at(-1),bytes);return {};}});
  const name='关于开展“智汇党建·AI赋能”主题征集活动的通知.pdf';
  files.register('owner',{key:'pdf',source:'im',fileId:'fixture',kind:'file',name,size:bytes.length});
  const w={store:{root},s:{account:{username:'owner'}},files,requireLogin(){}};
  server=createServer(createHandler(w,resolve('.')));
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const response=await fetch(`http://127.0.0.1:${server.address().port}/amr-test-work/api/files/content?key=pdf`,{headers:{'X-Hikwork-Client':'1'}});
  assert.equal(response.status,200);
  const blob=await response.blob(),downloaded=[];
  const document={createElement:()=>({click(){downloaded.push(this.download);},remove(){}}),body:{append(){}}};
  const ctx={provide:(_name,value)=>{actions=value;},effect(){},inject(){}};
  const window={__ModuleLoader__:{load:module=>module.factory(()=>({})).apply(ctx)}};
  const sdk='/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-client-ui-file-actions/lib/client.js';
  vm.runInNewContext(await readFile(sdk,'utf8'),{window,document,URL,Blob,AbortController,TextEncoder});
  const suggested=decodeURIComponent(response.headers.get('content-disposition').split("''")[1]);
  const result=await actions.save({name:suggested,read:async()=>blob},'download');
  assert.equal(result.status,'requested');assert.deepEqual(downloaded,[name]);
  assert.deepEqual(Buffer.from(await blob.arrayBuffer()),bytes);
  console.log('PASS: real file route and installed DSH filename normalization preserve the Chinese PDF name, extension and original bytes');
} finally {
  actions?.dispose();
  if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}
  await rm(root,{recursive:true,force:true});
}
