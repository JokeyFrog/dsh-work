import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, mkdir, rm, writeFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { preflightWechat, builtHtml, packageBudget } from '../src/game-preflight.js';
const config = {compileType:'game',appid:'touristappid'};
async function fixture(t: TestContext) {
  const base = await mkdtemp(join(tmpdir(),'work-studio-preflight-'));
  t.after(()=>rm(base,{recursive:true,force:true})); return base;
}
async function game(root: string) {
  await mkdir(root,{recursive:true});
  await Promise.all(Object.entries({'game.js':'throw Error("must not evaluate")','project.config.json':JSON.stringify(config),'game.json':'{}'}).map(([file,v])=>writeFile(join(root,file),v)));
}
test('native directory works and tourist AppID is only a warning',async t=>{
  const base = await fixture(t); await game(base);
  const result = await preflightWechat(base);
  assert.equal(result.verdict,'warn'); assert.ok(result.checks.some(c=>c.label==='AppID' && c.status==='warn')); assert.ok(result.bytes>0);
  await writeFile(join(base,'game.json'),'oops'); assert.equal((await preflightWechat(base)).verdict,'fail');
});
test('export takes precedence; oversize and subpackages have different conclusions',async t=>{
  const base = await fixture(t), root=join(base,'wx-minigame'); await game(base); await game(root);
  await writeFile(join(root,'large.bin'),Buffer.alloc(packageBudget));
  let r=await preflightWechat(base); assert.equal(r.verdict,'fail'); assert.equal(r.root,await realpath(root));
  await writeFile(join(root,'game.json'),JSON.stringify({subpackages:[{root:'chapter2'}]})); r=await preflightWechat(base); assert.equal(r.verdict,'warn'); assert.ok(r.bytes>r.budget);
});
test('missing or unbuilt games fail clearly, without recursively scanning unrelated workspace',async t=>{
  const base=await fixture(t); await mkdir(join(base,'docs')); await writeFile(join(base,'docs','large.bin'),Buffer.alloc(4096));
  const r=await preflightWechat(base); assert.equal(r.bytes,0); assert.equal(r.verdict,'fail'); await assert.rejects(builtHtml(base),/尚无 dist/);
  await mkdir(join(base,'dist')); await writeFile(join(base,'dist','index.html'),'<!doctype html>小游戏'); const result=await builtHtml(base); assert.equal(result.bytes,Buffer.byteLength(result.html));
});
test('project cannot read HTML or inspect packages through directory links',async t=>{
  const base=await fixture(t), project=join(base,'game'), outside=join(base,'other'); await game(outside); await mkdir(project); await writeFile(join(outside,'index.html'),'outside');
  await symlink(outside,join(project,'dist'),'junction'); await symlink(outside,join(project,'wx-minigame'),'junction');
  await assert.rejects(builtHtml(project),/链接/); await assert.rejects(preflightWechat(project),/链接/);
});
