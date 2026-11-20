// Actual release ZIP installed by the production updater into a temporary profile.
// Release metadata and download bytes are local fixtures; no desktop or account is touched.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { PluginUpdates } from "../src/plugin-updates.ts";
import { hostPlatform } from "../src/host-platform.ts";
import { PLUGIN_NAME, RELEASE_MANIFEST, releaseManifest } from "../src/plugin-release.ts";

const current = JSON.parse(await readFile("package.json", "utf8"));
const directory = resolve(process.argv[2] ?? ".runtime/plugin-releases/" + current.version);
const manifest = releaseManifest.parse(JSON.parse(await readFile(join(directory, RELEASE_MANIFEST), "utf8")));
const archive = await readFile(join(directory, manifest.file));
assert.equal(archive.length, manifest.bytes);
assert.equal(createHash("sha256").update(archive).digest("hex"), manifest.sha256);
await mkdir(".runtime/release-package-contract", {recursive:true});
const root = await mkdtemp(resolve(".runtime/release-package-contract/profile-"));
const old = join(root, "previous"), profile = join(root, "profile"), data = join(root, "data");
await Promise.all([mkdir(old), mkdir(join(profile,"node_modules"),{recursive:true}), mkdir(data)]);
await writeFile(join(old,"package.json"),JSON.stringify({name:PLUGIN_NAME,version:"0.0.0"}));
const config = {dependencies:{[PLUGIN_NAME]:"link:"+old,other:"preserved"},dsh:{profile:{bundles:[PLUGIN_NAME],retain:true}},model:"preserved"};
await writeFile(join(profile,"package.json"),JSON.stringify(config));
await symlink(old,join(profile,"node_modules",PLUGIN_NAME),hostPlatform.directoryLink);
await writeFile(join(data,"state.json"),"synthetic business data");
const requests = [];
const tag = "workbench-v" + manifest.version;
const updates = new PluginUpdates(data,old,profile,{download:async url => {
  requests.push(url);
  if (url.includes("/releases?")) return Buffer.from(JSON.stringify([{tag_name:tag,draft:false,prerelease:false,published_at:"2025-01-01T00:00:00Z",
    assets:[{id:1,name:RELEASE_MANIFEST,state:"uploaded"},{id:2,name:manifest.file,state:"uploaded"}]}]));
  if (url.endsWith(`/git/ref/tags/${tag}`)) return Buffer.from(JSON.stringify({ref:`refs/tags/${tag}`, object:{type:"commit",sha:manifest.commit}}));
  if (url.endsWith("/releases/assets/1")) return Buffer.from(JSON.stringify(manifest));
  assert.ok(url.endsWith("/releases/assets/2"));return archive;
}});
try {
  await updates.init();await updates.check(true);
  assert.equal(updates.snapshot().phase,"available");assert.equal(updates.snapshot().latestVersion,manifest.version);
  updates.begin(manifest.version);
  const deadline=Date.now()+120_000;
  while(["checking","downloading","installing"].includes(updates.snapshot().phase)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,50));
  assert.equal(updates.snapshot().phase,"ready",JSON.stringify(updates.snapshot()));
  const installed=await realpath(join(profile,"node_modules",PLUGIN_NAME));
  const pkg=JSON.parse(await readFile(join(installed,"package.json"),"utf8"));
  const release=JSON.parse(await readFile(join(installed,"release.json"),"utf8"));
  assert.equal(pkg.version,manifest.version);assert.equal(release.commit,manifest.commit);
  assert.equal(await readFile(join(data,"state.json"),"utf8"),"synthetic business data");
  const after=JSON.parse(await readFile(join(profile,"package.json"),"utf8"));
  assert.equal(after.model,config.model);assert.equal(after.dependencies.other,"preserved");assert.equal(after.dsh.profile.retain,true);
  assert.equal(requests.filter(url=>url.endsWith("/releases/assets/2")).length,1);
  const castManifest=JSON.parse(await readFile("src/cast-portable-manifest.json","utf8"));
  const cast=await readFile(join(installed,"dist",castManifest.fileName));
  assert.equal(cast.length,castManifest.bytes);assert.equal(createHash("sha256").update(cast).digest("hex"),castManifest.sha256);
  const exec=promisify(execFile);
  await exec(process.execPath,["tests/controller-reply-package-contract.mjs",installed],{timeout:60_000});
  await exec(process.execPath,[join(installed,"scripts/verify-windows.mjs"),"--help"],{timeout:30_000});
  console.log(JSON.stringify({result:"PASS",version:manifest.version,commit:manifest.commit,sha256:manifest.sha256,targets:manifest.targets,checks:["production updater and host smoke","isolated profile/data retention","packaged controller defaults","Windows cast checksum and acceptance help"]}));
} finally {await updates.stop();await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
