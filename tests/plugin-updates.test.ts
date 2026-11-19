import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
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
function archive(overrides: Record<string,string>={}, version = "0.3.0") {
  return Buffer.from(zipSync(Object.fromEntries(Object.entries({
    "package.json":JSON.stringify({name:PLUGIN_NAME,version,type:"module",dsh:{bundle:{patch:"./cordis.patch.yml"}}}),
    "release.json":JSON.stringify({version,commit}),
    "lib/index.js":"export const name = 'amr-test-work';", "lib/client.js":"// client", "dist/index.html":"<!doctype html>", "dist/app.js":"// app", "cordis.patch.yml":"[]", "node_modules/zod/package.json":"{}", ...overrides,
  }).map(([file,text])=>[file,strToU8(text)]))));
}
async function fixture(t: test.TestContext, options: {bytes?:Buffer;tamper?:boolean;releases?:unknown[]; download?: (url:string) => Promise<Buffer>}={}) {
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
    if (options.download) return options.download(url);
    if(url.includes("/releases?"))return Buffer.from(JSON.stringify(options.releases??[{tag_name:"v2.3.0-cast"},{tag_name:"workbench-v0.3.0",commit:{id:commit}}]));
    if(url.endsWith(RELEASE_MANIFEST))return Buffer.from(JSON.stringify(manifest));
    return options.tamper?Buffer.from("tampered"):bytes;
  }});
  await updates.init();t.after(()=>updates.stop());
  return {updates,root,old,profile,data,configuration,requests};
}
async function settled(updates:PluginUpdates) {
  const limit=Date.now()+5000;
  while(["checking","downloading","installing"].includes(updates.snapshot().phase)&&Date.now()<limit)await new Promise(resolve=>setTimeout(resolve,10));
  assert.ok(!["checking","downloading","installing"].includes(updates.snapshot().phase));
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
function releaseFeed() {
  const versions = ["0.3.9", "0.3.7"];
  const packages = new Map<string, Buffer>();
  const download = async (url: string) => {
    if (url.includes("/releases?")) return Buffer.from(JSON.stringify(
      versions.map(version => ({ tag_name: "workbench-v" + version, commit: { id: commit } }))
    ));
    const version = versions.find(item => url.includes("/" + item + "/"));
    assert.ok(version, "unexpected release URL " + url);
    const bytes = packages.get(version) ?? archive({}, version);
    packages.set(version, bytes);
    if (url.endsWith(".zip")) return bytes;
    return Buffer.from(JSON.stringify({
      schema: 1, name: PLUGIN_NAME, version, commit, targets: ["win32-x64"],
      file: PLUGIN_NAME + "-" + version + ".zip", bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex")
    }));
  };
  return { versions, download };
}
test("one click refreshes a cached offer and installs only the newest stable package", async t => {
  const feed = releaseFeed();
  const f = await fixture(t, feed);
  await f.updates.check(true);
  assert.equal(f.updates.snapshot().latestVersion, "0.3.9");
  feed.versions.push("0.3.10");
  f.updates.begin("0.3.9"); // a previously rendered client still sends its displayed version
  f.updates.begin();
  const result = await settled(f.updates);
  assert.equal(result.phase, "ready");
  assert.equal(result.latestVersion, "0.3.10");
  assert.deepEqual(f.requests.filter(url => url.endsWith(".zip")), [packageUrl("0.3.10", PLUGIN_NAME + "-0.3.10.zip")]);
  const installed = JSON.parse(await readFile(join(f.profile, "node_modules", PLUGIN_NAME, "package.json"), "utf8"));
  assert.equal(installed.version, "0.3.10");
});
test("a newer release can replace a prepared package before the first restart", async t => {
  const feed = releaseFeed();
  const f = await fixture(t, feed);
  await f.updates.check(true);
  f.updates.begin("0.3.9");
  assert.equal((await settled(f.updates)).phase, "ready");
  feed.versions.push("0.3.10");
  await f.updates.check(true);
  assert.equal(f.updates.snapshot().latestVersion, "0.3.10");
  f.updates.begin();
  const result = await settled(f.updates);
  assert.equal(result.phase, "ready");
  assert.equal(result.currentVersion, "0.2.0");
  const installed = JSON.parse(await readFile(join(f.profile, "node_modules", PLUGIN_NAME, "package.json"), "utf8"));
  assert.equal(installed.version, "0.3.10");
});
test("ready is published after the installation lock is released", async t => {
  const feed = releaseFeed();
  const f = await fixture(t, feed);
  await f.updates.check(true);
  let entered!: () => void, release!: () => void;
  const locked = new Promise<void>(resolve => { entered = resolve; });
  const proceed = new Promise<void>(resolve => { release = resolve; });
  const unlink = fs.promises.unlink;
  t.mock.method(fs.promises, "unlink", async (path: Parameters<typeof unlink>[0]) => {
    if (String(path) === join(f.data, "updates", "install.lock")) {
      entered();
      await proceed;
    }
    return unlink(path);
  });
  syncBuiltinESMExports();
  try {
    f.updates.begin("0.3.9");
    await locked;
    assert.equal(f.updates.snapshot().phase, "installing");
    release();
    assert.equal((await settled(f.updates)).phase, "ready");
    feed.versions.push("0.3.10");
    await f.updates.check(true);
    assert.equal(f.updates.snapshot().latestVersion, "0.3.10");
  } finally {
    release();
    await f.updates.stop();
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});
test("a failed or withdrawn offer never downloads the cached package; a later click retries", async t => {
  const feed = releaseFeed();
  let offline = false;
  const f = await fixture(t, { download: async url => {
    if (offline) throw new Error("offline");
    return feed.download(url);
  }});
  await f.updates.check(true);
  offline = true;
  f.updates.begin();
  assert.equal((await settled(f.updates)).phase, "error");
  offline = false;
  feed.versions.length = 0;
  f.updates.begin();
  assert.equal((await settled(f.updates)).phase, "idle");
  assert.equal(f.requests.some(url => url.endsWith(".zip")), false);
  feed.versions.push("0.3.10");
  f.updates.begin();
  assert.equal((await settled(f.updates)).latestVersion, "0.3.10");
  assert.equal(f.updates.snapshot().phase, "ready");
});
test("a recovered staged installation survives a failed replacement", async t => {
  const feed = releaseFeed();
  const f = await fixture(t, feed);
  f.updates.begin();
  assert.equal((await settled(f.updates)).phase, "ready");
  const prepared = await realpath(join(f.profile, "node_modules", PLUGIN_NAME));
  const receipt = join(f.data, "updates", "installed.json");
  const before = await readFile(receipt, "utf8");
  await f.updates.stop();
  const resumed = new PluginUpdates(f.data, f.old, f.profile, { target: "win32-x64", download: async url =>
    url.endsWith(".zip") ? Buffer.from("corrupt") : feed.download(url)
  });
  t.after(() => resumed.stop());
  await resumed.init();
  await resumed.check(true);
  assert.equal(resumed.snapshot().phase, "ready");
  feed.versions.push("0.3.10");
  resumed.begin();
  assert.match((await settled(resumed)).error!, /上次已准备的版本为 0\.3\.9/);
  assert.equal(await realpath(join(f.profile, "node_modules", PLUGIN_NAME)), prepared);
  assert.equal(await readFile(receipt, "utf8"), before);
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
