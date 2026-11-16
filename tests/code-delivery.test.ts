import test from "node:test";
import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {mkdtemp,writeFile,readFile,rm,symlink,mkdir} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {prepareDelivery,publishDelivery,protectedBranch} from "../src/code-delivery.js";
import type {Todo,Target} from "../src/types.js";
const exec=promisify(execFile);
async function fixture(t:any, github=false) {
  const root=await mkdtemp(join(tmpdir(),"code-delivery-"));t.after(()=>rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:50}));
  const source=join(root,"source"),remote=join(root,"remote.git"),calls:{cmd:string;args:string[]}[]=[];
  const real=async(cwd:string,cmd:string,args:string[])=>(await exec(cmd,args,{cwd,env:{...process.env,GIT_AUTHOR_NAME:"Fixture",GIT_AUTHOR_EMAIL:"fixture@example.test",GIT_COMMITTER_NAME:"Fixture",GIT_COMMITTER_EMAIL:"fixture@example.test"}})).stdout.trim();
  await real(root,"git",["init","--initial-branch=develop",source]);await real(root,"git",["init","--bare",remote]);
  await writeFile(join(source,"value.txt"),"before");
  await writeFile(join(source,".amr-validation.json"),JSON.stringify([{cwd:"",command:"node",args:["-e","if(require('fs').readFileSync('value.txt','utf8')!=='after')process.exit(1)"]}]));
  await real(source,"git",["add","--","value.txt",".amr-validation.json"]);await real(source,"git",["commit","-m","baseline"]);await real(source,"git",["remote","add","origin",remote]);await real(source,"git",["push","-u","origin","develop"]);
  const url=github?"git@github.com:team/project.git":"git@example.test:team/project.git";await real(source,"git",["remote","set-url","origin",url]);
  let submitted:any, creates=0;
  const run=async(cwd:string,cmd:string,args:string[])=>{
    calls.push({cmd,args});
    if(cmd==="glab" || cmd==="gh") {
      assert.equal(args[args.indexOf("--header")+1],"Content-Type: application/json");
      if(!args.includes("POST"))return JSON.stringify(submitted?[submitted]:[]);
      creates++;const body=JSON.parse(await readFile(args[args.indexOf("--input")+1]!,"utf8"));
      const description=github?body.body:body.description;
      assert.match(description,/todo-fixture/);
      assert.match(description,github?/PR 待审查，确认后合入 develop/:/MR 待审查，确认后合入 develop/);
      assert.match(description,/实际合入版本通过本地验证后，事项才完成/);
      submitted=github?{...body,head:{ref:body.head},base:{ref:body.base},html_url:"https://github.com/team/project/pull/1"}
        :{...body,web_url:"https://example.test/team/project/-/merge_requests/1"};return JSON.stringify(submitted);
    }
    return real(cwd,cmd,args.map(a=>a===url?remote:a));
  };
  const target:Target={kind:"local",path:source,name:"fixture",workspaceId:"fixture"};
  const todo={id:"todo-fixture",title:"Use null",detail:"Use JSON null",action:"change"} as Todo;
  const before=await real(source,"git",["rev-parse","HEAD"]);
  return {root,source,remote,run,real,calls,target,todo,before,creates:()=>creates};
}

test("isolated implementation validates and opens linked MR without touching protected branches",async t=>{
  const f=await fixture(t);const d=await prepareDelivery(f.root,f.target,f.todo,"12345678-abcd",f.run);
  assert.equal(await f.real(d.path,"git",["remote"]),"");
  await writeFile(join(d.path,"value.txt"),"after");
  const pr=await publishDelivery(d,f.todo,async()=>{},f.run);
  assert.equal(d.state,"submitted");assert.ok(d.checks.every(c=>c.passed));assert.equal(pr.branch,d.branch);assert.equal(pr.targetBranch,"develop");assert.match(pr.url,/merge_requests/);
  assert.equal(await f.real(f.source,"git",["rev-parse","HEAD"]),f.before);assert.equal(await readFile(join(f.source,"value.txt"),"utf8"),"before");
  assert.equal(await f.real(f.root,"git",["--git-dir",f.remote,"rev-parse","develop"]),f.before);
  assert.ok(f.calls.filter(c=>c.cmd==="git"&&c.args[0]==="push").every(c=>c.args.at(-1)===`HEAD:refs/heads/${d.branch}`));
  await publishDelivery(d,f.todo,async()=>{},f.run);assert.equal(f.creates(),1,"publication recovery reuses existing MR");
});

test("GitHub delivery retains PR naming and the same review boundary",async t=>{
  const f=await fixture(t,true),d=await prepareDelivery(f.root,f.target,f.todo,"12345678-github",f.run);
  await writeFile(join(d.path,"value.txt"),"after");
  const pr=await publishDelivery(d,f.todo,async()=>{},f.run);
  assert.equal(pr.url,"https://github.com/team/project/pull/1");
  assert.equal(await f.real(f.root,"git",["--git-dir",f.remote,"rev-parse","develop"]),f.before);
});

test("failed local validation never pushes or creates a PR",async t=>{
  const f=await fixture(t),d=await prepareDelivery(f.root,f.target,f.todo,"12345678-failure",f.run);
  await assert.rejects(publishDelivery(d,f.todo,async()=>{},f.run),/本地验证失败/);
  assert.equal(d.checks[0]!.passed,false);assert.equal(f.creates(),0);assert.equal(f.calls.filter(c=>c.args[0]==="push").length,0);
});

test("protected or changed worker branches are rejected before validation and publication",async t=>{
  const f=await fixture(t),d=await prepareDelivery(f.root,f.target,f.todo,"12345678-guard",f.run);
  for(const branch of ["develop","main","master"]){assert.ok(protectedBranch(branch));await assert.rejects(publishDelivery({...d,branch},f.todo,async()=>{},f.run),/受保护分支/);}
  await f.real(d.path,"git",["checkout","-b","main"]);
  await assert.rejects(publishDelivery(d,f.todo,async()=>{},f.run),/分支已变化/);assert.equal(f.creates(),0);
});


test("validation cannot switch branches and commit onto main",async t=>{
  const f=await fixture(t),d=await prepareDelivery(f.root,f.target,f.todo,"12345678-switch",f.run);
  await writeFile(join(d.path,"value.txt"),"after");
  const run=async(cwd:string,cmd:string,args:string[])=>{
    const result=await f.run(cwd,cmd,args);
    if(cmd==="node")await f.real(d.path,"git",["checkout","-b","main"]);
    return result;
  };
  await assert.rejects(publishDelivery(d,f.todo,async()=>{},run),/分支已变化/);
  assert.equal(await f.real(d.path,"git",["rev-parse","main"]),f.before);
  assert.equal(f.calls.filter(c=>c.cmd==="git"&&["commit","push"].includes(c.args[0]!)).length,0);
});

test("verification directory cannot escape through a symbolic link",async t=>{
  const f=await fixture(t),d=await prepareDelivery(f.root,f.target,f.todo,"12345678-link",f.run);
  await symlink(f.source,join(d.path,"outside"));d.checks[0]!.cwd="outside";
  await assert.rejects(publishDelivery(d,f.todo,async()=>{},f.run),/验证目录超出/);
  assert.equal(f.calls.filter(c=>c.cmd==="node" || c.args[0]==="push").length,0);
});

test("resuming a prepared copy retains local edits and rejects a switched branch",async t=>{
  const {resumeDelivery}=await import("../src/code-delivery.js");
  const f=await fixture(t), id="12345678-resume";
  const d=await prepareDelivery(f.root,f.target,f.todo,id,f.run);
  await writeFile(join(d.path,"value.txt"),"unfinished");
  const resumed=await resumeDelivery(f.root,f.target,f.todo,id,d,f.run);
  assert.equal(resumed.path,d.path);
  assert.deepEqual(resumed.checks,d.checks);
  assert.equal(await readFile(join(d.path,"value.txt"),"utf8"),"unfinished");
  await f.real(d.path,"git",["switch","-c","another-task"]);
  await assert.rejects(resumeDelivery(f.root,f.target,f.todo,id,d,f.run),/任务副本/);
});

test("nested verification directories retain the native path boundary",async t=>{
  const f=await fixture(t);
  await mkdir(join(f.source,"nested"));
  await writeFile(join(f.source,"nested","fixture.txt"),"nested");
  await writeFile(join(f.source,".amr-validation.json"),JSON.stringify([{cwd:"nested",command:"node",args:["-e","if(require('fs').readFileSync('../value.txt','utf8')!=='after')process.exit(1)"]}]));
  await f.real(f.source,"git",["add","--","nested/fixture.txt",".amr-validation.json"]);
  await f.real(f.source,"git",["commit","-m","nested validation"]);
  await f.real(f.source,"git",["push",f.remote,"develop"]);
  const d=await prepareDelivery(f.root,f.target,f.todo,"12345678-nested",f.run);
  await writeFile(join(d.path,"value.txt"),"after");
  await publishDelivery(d,f.todo,async()=>{},f.run);
  assert.equal(d.checks[0]!.cwd,"nested");
  assert.equal(d.checks[0]!.passed,true);
  assert.equal(d.state,"submitted");
});
