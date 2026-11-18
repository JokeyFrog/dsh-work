// Exercise the shipped host bundle in isolated profiles without logging in or contacting peers.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const packageRoot = resolve(process.argv[2] ?? ".");
const {apply} = await import(pathToFileURL(join(packageRoot,"lib/index.js")));
await mkdir(".runtime/auto-reply-switch",{recursive:true});
const root = await mkdtemp(resolve(".runtime/auto-reply-switch/package-contract-"));
try {
  for (const explicit of [undefined,true]) {
    const dataDir = join(root,explicit ? "opted-in" : "legacy");
    await mkdir(dataDir,{recursive:true});
    const text = "请核对设备型号。";
    const state = {version:2,inbox:[],inboxScans:{},bots:[],bindings:[],chats:[],messages:[],cursors:{},triaged:[],todos:[],runs:[],events:[],paused:false,cloudUrl:"",syncStatus:"idle",
      projects:[{id:"controller",name:"主控",assistant:{path:dataDir},policies:[],botMessages:[],controller:{enabled:false,autoReplyEnabled:explicit,phase:"idle",memories:[],preferences:"",rules:[],pendingConfiguration:{autoReplyEnabled:explicit}}}],
      replies:[{id:"held",runId:"held",chatId:"source",at:["peer"],text,state:"draft",automatic:{controllerId:"controller",owner:"fixture",sourceIds:["source-message"],text,snapshot:"original-snapshot",verifiedAt:123,confidence:1}}]};
    await writeFile(join(dataDir,"state.json"),JSON.stringify(state));
    const disposers=[];
    const registered = new Set();
    const ctx={on(){},credentials:{readRecord:async()=>undefined,modifyRecord:async()=>undefined,deleteRecord:async()=>{}},
      sessionProjections:{async register(definition){
        if(definition.key==="amrCodexMetrics") assert.equal(definition.wire.view(definition.init()).enabled,false);
        if(definition.key==="amrHarnessSelection") assert.equal(definition.wire.view(definition.init()).harness,null);
        registered.add(definition.key);
      }},
      effect(fn){const cleanup=fn();if(typeof cleanup==="function")disposers.push(cleanup);return cleanup;},
      webServer:{register(){return ()=>{};}}};
    try {
      await apply(ctx,{dataDir});
      assert.deepEqual([...registered].sort(),["amrCodexMetrics","amrHarnessSelection"]);
      const saved=JSON.parse(await readFile(join(dataDir,"state.json"),"utf8"));
      const c=saved.projects[0].controller,r=saved.replies[0];
      assert.equal(c.autoReplyEnabled,explicit===true);
      assert.equal(c.pendingConfiguration.autoReplyEnabled,explicit===true);
      assert.equal(r.state,"draft");
      assert.equal(!!r.recommendation,explicit!==true);
      assert.equal(!!r.automatic,explicit===true);
      assert.equal((r.recommendation??r.automatic).snapshot,"original-snapshot");
      assert.equal((r.recommendation??r.automatic).verifiedAt,123);
    } finally {for(const dispose of disposers.reverse())await dispose();}
  }
  console.log("Packaged host: legacy/default automatic replies off, pending configuration off, queued draft held, explicit opt-in preserved; no external sends.");
} finally {await rm(root,{recursive:true,force:true});}
