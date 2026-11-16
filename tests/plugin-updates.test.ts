import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { zipSync, strToU8 } from "fflate";
import { PluginUpdates } from "../src/plugin-updates.js";
import { extractPlugin } from "../src/plugin-archive.js";
import { switchPlugin } from "../src/plugin-installation.js";
import { compareVersion, packageUrl, PLUGIN_NAME, RELEASE_MANIFEST } from "../src/plugin-release.js";
import { hostPlatform } from "../src/host-platform.js";
import { gitlabBytes } from "../src/gitlab-client.js";

const commit="a".repeat(40);
function archive(overrides: Record<string,string>={}) {
  return Buffer.from(zipSync(Object.fromEntries(Object.entries({
    "package.json":JSON.stringify({name:PLUGIN_NAME,version:"0.3.0",type:"module",dsh:{bundle:{patch:"./cordis.patch.yml"}}}),
    "release.json":JSON.stringify({version:"0.3.0",commit}),
    "lib/index.js":"export const name = 'amr-test-work';", "lib/client.js":"// client", "dist/index.html":"<!doctype html>", "dist/app.js":"// app", "cordis.patch.yml":"[]", "node_modules/zod/package.json":"{}", ...overrides,
  }).map(([file,text])=>[file,strToU8(text)]))));
}
async function fixture(t: test.TestContext, options: {bytes?:Buffer;tamper?:boolean;releases?:unknown[]}={}) {
  const root=await mkdtemp(join(tmpdir(),"amr update "));t.after(()=>rm(root,{recursive:true,force:true}));
  const old=join(root,"旧版本"),profile=join(root,"profile"),data=join(root,"data");
  await Promise.all([mkdir(old),mkdir(join(profile,"node_modules"),{recursive:true}),mkdir(data)]);
  await writeFile(join(old,"package.json"),JSON.stringify({name:PLUGIN_NAME,version:"0.2.0"}));
  const configuration={dependencies:{[PLUGIN_NAME]:"link:"+old,other:"1.0.0"},dsh:{profile:{bundles:[PLUGIN_NAME,"other"],retain:true}},model:"preserved"};
  await writeFile(join(profile,"package.json"),JSON.stringify(configuration));
  await symlink(old,join(profile,"node_modules",PLUGIN_NAME),hostPlatform.directoryLink);
  await writeFile(join(data,"state.json"),'original-business-state');
  const bytes=options.bytes??archive(), requests:string[]=[];
  const manifest={schema:1,name:PLUGIN_NAME,version:"0.3.0",commit,targets:["win32-x64"],file:`${PLUGIN_NAME}-0.3.0.zip`,bytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")};
  const updates=new PluginUpdates(data,old,profile,{target:"win32-x64",download:async url=>{
    requests.push(url);
    if(url.includes("/releases?"))return Buffer.from(JSON.stringify(options.releases??[{tag_name:"v2.3.0-cast"},{tag_name:"workbench-v0.3.0",commit:{id:commit}}]));
    if(url.endsWith(RELEASE_MANIFEST))return Buffer.from(JSON.stringify(manifest));
    return options.tamper?Buffer.from("tampered"):bytes;
  }});
  await updates.init();t.after(()=>updates.stop());
  return {updates,root,old,profile,data,configuration,requests};
}
async function settled(updates:PluginUpdates) {
  const limit=Date.now()+5000;
  while(["downloading","installing"].includes(updates.snapshot().phase)&&Date.now()<limit)await new Promise(resolve=>setTimeout(resolve,10));
  assert.ok(!["downloading","installing"].includes(updates.snapshot().phase));
  return updates.snapshot();
}
test("updates select only stable workbench releases, include runtime dependencies and preserve data/configuration",async t=>{
  const f=await fixture(t);await f.updates.check(true);
  assert.equal(f.updates.snapshot().latestVersion,"0.3.0");
  f.updates.begin("0.3.0");f.updates.begin("0.3.0");
  assert.equal((await settled(f.updates)).phase,"ready");
  assert.equal(f.requests.filter(url=>url.endsWith(".zip")).length,1,"double click must install once");
  const next=await realpath(join(f.profile,"node_modules",PLUGIN_NAME));assert.notEqual(next,f.old);
  const config=JSON.parse(await readFile(join(f.profile,"package.json"),"utf8"));
  assert.equal(config.dependencies[PLUGIN_NAME],"link:"+next);assert.equal(config.model,"preserved");assert.equal(config.dependencies.other,"1.0.0");assert.equal(config.dsh.profile.retain,true);
  assert.equal(await readFile(join(f.data,"state.json"),"utf8"),"original-business-state");
  assert.equal(JSON.parse(await readFile(join(f.old,"package.json"),"utf8")).version,"0.2.0");
  const restarted=new PluginUpdates(f.data,next,f.profile,{download:async()=>Buffer.from("[]")});await restarted.init();
  assert.equal(restarted.snapshot().currentVersion,"0.3.0");await restarted.stop();
});
test("tampered download leaves the active link and complete profile untouched",async t=>{
  const f=await fixture(t,{tamper:true});await f.updates.check(true);f.updates.begin("0.3.0");
  assert.equal((await settled(f.updates)).phase,"error");assert.match(f.updates.snapshot().error!,/校验失败/);
  assert.equal(await realpath(join(f.profile,"node_modules",PLUGIN_NAME)),await realpath(f.old));
  assert.deepEqual(JSON.parse(await readFile(join(f.profile,"package.json"),"utf8")),f.configuration);
});
test("wrong package identity cannot be installed even with a valid archive checksum",async t=>{
  const f=await fixture(t,{bytes:archive({"package.json":JSON.stringify({name:"other",version:"0.3.0"})})});
  await f.updates.check(true);f.updates.begin("0.3.0");assert.equal((await settled(f.updates)).phase,"error");
  assert.equal(await realpath(join(f.profile,"node_modules",PLUGIN_NAME)),await realpath(f.old));
});
test("a failed final install record rolls the link and profile back together",async t=>{
  const f=await fixture(t),fresh=join(f.root,"fresh");await mkdir(fresh);
  await assert.rejects(switchPlugin(f.profile,f.old,fresh,join(f.root,"backup"),async()=>{throw Error("record failure");}),/record failure/);
  assert.equal(await realpath(join(f.profile,"node_modules",PLUGIN_NAME)),await realpath(f.old));
  assert.deepEqual(JSON.parse(await readFile(join(f.profile,"package.json"),"utf8")),f.configuration);
});
test("future and prerelease versions do not advertise a production update; numeric versions sort correctly",async t=>{
  const f=await fixture(t,{releases:[{tag_name:"workbench-v0.4.0-rc.1"},{tag_name:"workbench-v0.4.0",released_at:"2999-01-01T00:00:00Z"},{tag_name:"1.0.0-20261112.2"}]});
  await f.updates.check(true);assert.equal(f.updates.snapshot().phase,"idle");
  assert.ok(compareVersion("0.10.0","0.9.0")>0);
  assert.throws(()=>packageUrl("0.3.0","../other.zip"));
});
test("a release manifest must name the exact source commit attached to its GitLab Release",async t=>{
  const f=await fixture(t,{releases:[{tag_name:"workbench-v0.3.0",commit:{id:"b".repeat(40)}}]});
  await assert.rejects(f.updates.check(true),/提交不一致/);
  assert.equal(f.updates.snapshot().latestVersion,undefined);
  assert.throws(()=>f.updates.begin("0.3.0"),/已变化/);
});
test("archive traversal, Windows aliases, symlinks and duplicate case paths are rejected",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"amr archive "));t.after(()=>rm(dir,{recursive:true,force:true}));
  for(const file of ["../outside","/absolute","C:/drive","node_modules/CON.txt","file.txt.","a\\..\\outside"]){
    const out=await mkdtemp(join(dir,"case-"));await assert.rejects(extractPlugin(Buffer.from(zipSync({[file]:strToU8("x")})),out));
  }
  await assert.rejects(extractPlugin(Buffer.from(zipSync({"A":strToU8("1"),"a":strToU8("2")})),await mkdtemp(join(dir,"case-"))));
  await assert.rejects(extractPlugin(Buffer.from(zipSync({link:[strToU8("../outside"),{os:3,attrs:0o120777<<16}]})),await mkdtemp(join(dir,"case-"))));
});
test("relaxed company TLS never accepts another origin, project or normalized traversal",async()=>{
  for(const url of ["http://iris.hikvision.com.cn/api/v4/projects/9123/releases", "https://external.invalid/api/v4/projects/9123/releases", "https://iris.hikvision.com.cn/api/v4/projects/9124/releases", "https://iris.hikvision.com.cn/api/v4/projects/9123/../9124/releases", "https://name@iris.hikvision.com.cn/api/v4/projects/9123/releases"])
    await assert.rejects(gitlabBytes(url,1024,undefined,undefined,{verifyCertificate:false}),/不属于/);
});
