import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexHarness } from "../src/codex-harness.js";

test("releasing a native executor allows EOF cleanup before terminating its launcher", async t => {
  const root = await mkdtemp(join(tmpdir(), "codex-shutdown-"));
  const executable = join(root, "launcher.mjs"), receipt = join(root, "shutdown.json");
  await writeFile(executable, `import {createInterface} from 'node:readline';
import {writeFileSync} from 'node:fs';
const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
createInterface({input:process.stdin}).on('close', () => {
 setTimeout(() => {writeFileSync(${JSON.stringify(receipt)}, JSON.stringify({eof:true})); process.exit(0);}, 100);
}).on('line', line => {
 const m=JSON.parse(line); if(m.id===undefined || !m.method)return;
 send({id:m.id,result:m.method==='thread/start'?{thread:{id:'thread'}}:m.method==='turn/start'?{turn:{id:'turn'}}:{}});
 if(m.method==='turn/start')send({method:'turn/completed',params:{threadId:'thread',turn:{id:'turn',status:'completed'}}});
});`, {mode:0o700});
  const old = process.env.AMR_CODEX_BIN;
  process.env.AMR_CODEX_BIN = executable;
  const harness = new CodexHarness();
  t.after(async () => {
    harness.dispose();
    if (old === undefined) delete process.env.AMR_CODEX_BIN; else process.env.AMR_CODEX_BIN = old;
    await rm(root, {recursive:true,force:true,maxRetries:20,retryDelay:50});
  });
  const run = await harness.start({id:"shutdown",sessionId:"shutdown",root,cwd:root,
    model:{model:"fixture",baseURL:"https://unused.invalid",headers:{}},prompt:"fixture",images:[],
    policy:{sandbox:"read-only",approvalPolicy:"never"},message(){},finished:async()=>{}});
  await run.settled;
  harness.release("shutdown");
  let recorded: unknown;
  const end = Date.now() + 3000;
  while (Date.now() < end) {
    try { recorded = JSON.parse(await readFile(receipt, "utf8")); break; } catch {}
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.deepEqual(recorded, {eof:true}, "the process must receive EOF and finish owned cleanup before a forced kill");
});

test("release bounds a launcher that ignores EOF and Windows includes its owned descendants", async t => {
  const root=await mkdtemp(join(tmpdir(),"codex-stuck-launcher-")),executable=join(root,"launcher.mjs");
  const old=process.env.AMR_CODEX_BIN,harness=new CodexHarness();
  let pids:number[]=[];
  const alive=(pid:number)=>{try{process.kill(pid,0);return true;}catch{return false;}};
  t.after(async()=>{
    harness.dispose();
    for(const pid of pids)if(alive(pid))try{process.kill(pid,"SIGKILL");}catch{}
    if(old===undefined)delete process.env.AMR_CODEX_BIN;else process.env.AMR_CODEX_BIN=old;
    await rm(root,{recursive:true,force:true,maxRetries:20,retryDelay:50});
  });
  await writeFile(executable,`import {createInterface} from 'node:readline';import {spawn} from 'node:child_process';
process.on('SIGTERM',()=>{});setInterval(()=>{},1000);
const descendant=process.platform==='win32'?spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore',windowsHide:true}):undefined;
const send=m=>process.stdout.write(JSON.stringify(m)+'\\n');
createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.id===undefined||!m.method)return;
send({id:m.id,result:m.method==='thread/start'?{thread:{id:'thread'}}:m.method==='turn/start'?{turn:{id:'turn'}}:{}});
if(m.method==='turn/start'){
send({method:'item/completed',params:{threadId:'thread',turnId:'turn',item:{id:'pids',type:'agentMessage',text:JSON.stringify([process.pid,...(descendant?[descendant.pid]:[])])}}});
send({method:'turn/completed',params:{threadId:'thread',turn:{id:'turn',status:'completed'}}});}});`,{mode:0o700});
  process.env.AMR_CODEX_BIN=executable;
  const run=await harness.start({id:"stuck",sessionId:"stuck",root,cwd:root,
    model:{model:"fixture",baseURL:"https://unused.invalid",headers:{}},prompt:"fixture",images:[],
    policy:{sandbox:"read-only",approvalPolicy:"never"},message(text){pids=JSON.parse(text);},finished:async()=>{}});
  await run.settled;assert.ok(pids.length);harness.release("stuck");
  const end=Date.now()+6000;
  while(pids.some(alive)&&Date.now()<end)await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(pids.some(alive),false,"only the owned launcher/Windows descendant tree must terminate within the deadline");
});
