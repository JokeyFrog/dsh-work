import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { recordInvestigationEvidence } from "../src/project-activity.js";
import { readProjectActivity } from "../src/project-evidence.js";
import { writeNodeCli } from "./node-cli-fixture.js";

test("poll local Git, another host's origin commit, deployment status and scoped environment receipts without changing the checkout", async t => {
  const root = await mkdtemp(join(tmpdir(),"project-evidence-"));
  const bin = join(root,"bin"), repo = join(root,"repo");
  await Promise.all([mkdir(bin),mkdir(repo)]);
  const path = process.env.PATH;
  t.after(async () => {process.env.PATH = path; await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:50});});
  process.env.PATH = bin + delimiter + path;
  const git = (...args:string[]) => execFileSync("git",args,{cwd:repo,encoding:"utf8"}).trim();
  git("init","-q"); git("remote","add","origin","git@example.test:team/algo.git");
  await writeFile(join(repo,"readme"),"original");
  git("add","readme");git("-c","user.name=Test","-c","user.email=test@example.test","commit","-qm","local version");
  const head=git("rev-parse","HEAD");
  const remote="a".repeat(40);
  const cli=await writeNodeCli(bin,"glab",`
const endpoint=process.argv[5];
if(endpoint.includes('repository/files')){process.stderr.write('HTTP 404');process.exit(1);}
else if(endpoint.includes('merge_requests')) console.log('[]');
else if(endpoint.includes('repository/commits')) console.log(JSON.stringify([{id:'${remote}',title:'fix Excel draft on another host'}]));
else if(endpoint.includes('deployments')) console.log(JSON.stringify([{id:12,environment:{name:'test'},sha:'${remote}',status:'failed'}]));
else process.exit(1);
`);
  await writeFile(join(repo,".environment-operations.json"),JSON.stringify({state_root:".runtime/operations"}));
  const release=join(repo,".runtime/operations/deployments/test/release1");
  await mkdir(release,{recursive:true});
  await writeFile(join(release,"deployment-record.json"),JSON.stringify({schema_version:"environment-evidence.v1",
    status:"passed",source_revision:head,deployed_at:"2026-11-05",credential:"must-never-enter-a-review"}));
  const before=git("status","--porcelain"), signal=new AbortController().signal;
  const first=await readProjectActivity(repo,undefined,signal);
  assert.deepEqual(first.unavailable,[]);
  assert.equal(first.sources.local?.[0]?.id,"local:"+head);
  assert.equal(first.sources.remote?.[0]?.id,"origin:"+remote);
  assert.match(first.sources.deployments?.[0]?.summary ?? "",/test · failed/);
  assert.match(first.sources.records?.[0]?.summary ?? "",/passed/);
  assert.doesNotMatch(JSON.stringify(first),/must-never-enter/);
  const again=await readProjectActivity(repo,first,signal);
  assert.equal(again.version,first.version);
  await writeFile(cli,"process.exit(1);\n");
  const offline=await readProjectActivity(repo,again,signal);
  assert.deepEqual(offline.unavailable,["deployments","mergeCandidates","remote","remoteRecords"]);
  assert.deepEqual(offline.sources.remote,first.sources.remote);
  assert.equal(git("rev-parse","HEAD"),head);
  assert.equal(git("status","--porcelain"),before);
});


test("local deployment records use native path containment and reject a sibling junction", async t => {
  const root = await mkdtemp(join(tmpdir(), "local records 取证 &-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  const repo = join(root, "repo"), sibling = join(root, "repo-sibling");
  await Promise.all([mkdir(repo), mkdir(sibling)]);
  for (const dir of [repo, sibling]) execFileSync("git", ["init", "-q"], { cwd: dir });
  const receipt = { schema_version: "environment-evidence.v1", status: "passed", source_revision: "a".repeat(40), deployed_at: "2026-11-16" };
  const deployed = join(repo, "ops", "deployments", "test", "release");
  await mkdir(deployed, { recursive: true });
  await writeFile(join(deployed, "deployment-record.json"), JSON.stringify(receipt));
  await writeFile(join(repo, ".environment-operations.json"), JSON.stringify({ state_root: "ops" }));
  const first = await readProjectActivity(repo, undefined, new AbortController().signal);
  assert.ok(!first.unavailable.includes("records"), "an in-repository record must be readable on the native platform");
  assert.equal(first.sources.records?.[0]?.deployment?.revision, receipt.source_revision);
  const outside = join(root, "repo-sibling-outside", "deployments", "test", "release");
  await mkdir(outside, { recursive: true });
  await writeFile(join(outside, "deployment-record.json"), JSON.stringify(receipt));
  await mkdir(join(sibling, "ops"));
  await symlink(join(root, "repo-sibling-outside", "deployments"), join(sibling, "ops", "deployments"), process.platform === "win32" ? "junction" : "dir");
  await writeFile(join(sibling, ".environment-operations.json"), JSON.stringify({ state_root: "ops" }));
  const escaped = await readProjectActivity(sibling, undefined, new AbortController().signal);
  assert.ok(escaped.unavailable.includes("records"));
  assert.equal(escaped.sources.records, undefined);
  await writeFile(join(sibling, ".environment-operations.json"), JSON.stringify({ state_root: "../repo/ops" }));
  const traversal = await readProjectActivity(sibling, undefined, new AbortController().signal);
  assert.ok(traversal.unavailable.includes("records"));
  assert.equal(traversal.sources.records, undefined);
});

test("a tracked investigation retains explicitly linked cross-host commits and exact deployment receipts",()=>{
  const todo={id:"abc123",projectId:"project",state:"tracking"} as import("../src/types.js").Todo;
  const sha="a".repeat(40), linked={id:"origin:"+sha,summary:"fix case [abc123]"};
  const receipt={id:"deployment:1",summary:"test deployment",deployment:{environment:"test",revision:sha,status:"passed",at:"today"}};
  const activity={checkedAt:1,unavailable:[],sources:{remote:[linked,{id:"origin:other",summary:"fix abc1234"}],deployments:[receipt]}};
  recordInvestigationEvidence(todo,activity);recordInvestigationEvidence(todo,activity);
  assert.deepEqual(todo.projectFindings?.evidence,[linked,receipt]);assert.equal(todo.state,"tracking");
});

async function remoteFixture(t:any) {
  const root=await mkdtemp(join(tmpdir(),"remote record 取证 &-")), bin=join(root,"bin"),repo=join(root,"repo");
  await Promise.all([mkdir(bin),mkdir(repo)]);
  const path=process.env.PATH;t.after(async()=>{process.env.PATH=path;await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:50});});process.env.PATH=bin+delimiter+path;
  const git=(...args:string[])=>execFileSync("git",args,{cwd:repo,encoding:"utf8"}).trim();
  git("init","-q");git("remote","add","origin","git@example.test:team/algo.git");
  await writeFile(join(repo,"README.md"),"old local checkout");git("add","README.md");
  git("-c","user.name=Test","-c","user.email=test@example.test","commit","-qm","local");
  const calls=join(root,"calls.jsonl"),responses=join(root,"responses.json");
  await writeNodeCli(bin,"glab",`#!/usr/bin/env node
const fs=require('node:fs');const endpoint=process.argv[5].slice('projects/team%2Falgo'.length);
fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify(endpoint)+'\\n');
const rows=JSON.parse(fs.readFileSync(${JSON.stringify(responses)},'utf8'));const row=rows[endpoint];
if(!row || row.error){process.stderr.write(row?.error || 'HTTP 404');process.exit(1);}
process.stdout.write(JSON.stringify(row));
`);
  const snapshot="d".repeat(40),revision="a".repeat(40),file="ops/deployments/production/20261106/deployment-record.json";
  const blob=(value:unknown)=>{const text=JSON.stringify(value);return {encoding:"base64",size:Buffer.byteLength(text),content:Buffer.from(text).toString("base64"),commit_id:snapshot};};
  const contract="/repository/files/.environment-operations.json?ref=HEAD";
  const tree="/repository/tree?recursive=true&per_page=100&page=1&path=ops%2Fdeployments&ref="+snapshot;
  const record="/repository/files/"+encodeURIComponent(file)+"?ref="+snapshot;
  const rows:Record<string,any>={
    "/merge_requests?scope=all&state=all&order_by=updated_at&sort=desc&per_page=50":[],
    "/repository/commits?per_page=24":[],"/deployments?per_page=8&order_by=updated_at&sort=desc":[],
    "/merge_requests?scope=all&state=merged&target_branch=develop&order_by=updated_at&sort=desc&per_page=50&page=1":[],
    [contract]:blob({state_root:"ops"}),[tree]:[{type:"blob",mode:"100644",path:file}],
    [record]:blob({schema_version:"environment-evidence.v1",status:"passed",source_revision:revision,deployed_at:"2026-11-06T09:00:00Z",credential:"private-raw-secret"}),
  };
  const poll=async(previous?:Parameters<typeof readProjectActivity>[1],watched:import("../src/types.js").Todo[]=[])=>{await writeFile(responses,JSON.stringify(rows));return readProjectActivity(repo,previous,new AbortController().signal,watched);};
  return {repo,git,rows,blob,contract,tree,record,snapshot,revision,poll,calls};
}

test("read another host's committed GitLab deployment record at one immutable revision without changing the local checkout",async t=>{
  const f=await remoteFixture(t);const before=f.git("status","--porcelain"),head=f.git("rev-parse","HEAD");
  const first=await f.poll();assert.deepEqual(first.unavailable,[]);
  assert.equal(first.sources.remoteRecords?.[0]?.deployment?.revision,f.revision);
  assert.equal(first.sources.remoteRecords?.[0]?.deployment?.environment,"production");
  assert.equal(first.sources.remoteRecords?.[0]?.deployment?.status,"passed");
  assert.doesNotMatch(JSON.stringify(first),/private-raw-secret/);
  const endpoints=(await readFile(f.calls,"utf8")).trim().split("\n").map(line=>JSON.parse(line) as string);
  assert.ok(endpoints.includes(f.tree));assert.ok(endpoints.includes(f.record));
  assert.ok(endpoints.filter(s=>s.includes("repository/") && !s.includes("commits") && s!==f.contract).every(s=>s.endsWith(f.snapshot)));
  assert.equal(f.git("status","--porcelain"),before);assert.equal(f.git("rev-parse","HEAD"),head);
  const again=await f.poll(first);assert.equal(again.version,first.version);
  f.rows[f.record]={error:"HTTP 503 unavailable"};
  const offline=await f.poll(again);assert.ok(offline.unavailable.includes("remoteRecords"));
  assert.deepEqual(offline.sources.remoteRecords,first.sources.remoteRecords);
  delete f.rows[f.contract];
  const missing=await f.poll(offline);assert.deepEqual(missing.sources.remoteRecords,[]);assert.ok(!missing.unavailable.includes("remoteRecords"));
});

test("remote record boundaries reject traversal, oversized blobs and incomplete listings and ignore symlinks or unrelated paths",async t=>{
  const f=await remoteFixture(t);f.rows[f.contract]=f.blob({state_root:"../outside"});
  assert.ok((await f.poll()).unavailable.includes("remoteRecords"));
  f.rows[f.contract]=f.blob({state_root:"ops"});f.rows[f.record].size=1024*1024;
  assert.ok((await f.poll()).unavailable.includes("remoteRecords"));
  f.rows[f.record]=f.blob({schema_version:"environment-evidence.v1",status:"failed",source_revision:f.revision,deployed_at:"2026-11-06"});
  const failed=await f.poll();assert.equal(failed.sources.remoteRecords?.[0]?.deployment?.status,"failed");
  f.rows[f.tree]=[{type:"blob",mode:"120000",path:"ops/deployments/production/20261106/deployment-record.json"},
    {type:"blob",mode:"100644",path:"outside/deployment-record.json"},
    {type:"blob",mode:"100644",path:"ops/deployments/../20261106/deployment-record.json"}];
  assert.deepEqual((await f.poll()).sources.remoteRecords,[]);
  f.rows[f.tree]=Array.from({length:100},()=>({type:"tree",mode:"040000",path:"ops/deployments/production"}));
  f.rows[f.tree.replace("page=1","page=2")]=f.rows[f.tree];f.rows[f.tree.replace("page=1","page=3")]=f.rows[f.tree];
  assert.ok((await f.poll()).unavailable.includes("remoteRecords"));
});

test("committed remote records flow into merged MR deployment tracking while inaccessible records cannot certify production",async t=>{
  const f=await remoteFixture(t),id="0123456789abcdef01234567";
  f.rows["/merge_requests?scope=all&state=all&order_by=updated_at&sort=desc&per_page=50"]=[{
    iid:9,web_url:"https://example.test/team/algo/-/merge_requests/9",source_branch:"codex/work-"+id.slice(0,12)+"-fix",target_branch:"develop",
    source_project_id:1,target_project_id:1,sha:"b".repeat(40),description:"修复事项 "+id,state:"merged",merge_commit_sha:f.revision,merged_at:"2026-11-06T08:00:00Z",
  }];
  const watched=[{id,state:"tracking"} as import("../src/types.js").Todo];
  const first=await f.poll(undefined,watched);
  assert.deepEqual(first.unavailable,[]);assert.equal(first.requests?.[id]?.state,"merged");
  assert.equal(first.requests?.[id]?.productionReceipt,first.sources.remoteRecords?.[0]?.id);
  f.rows[f.record]={error:"HTTP 403 forbidden"};
  const stale=await f.poll(first,watched);
  assert.equal(stale.requests?.[id]?.productionReceipt,undefined);assert.equal(stale.requests?.[id]?.incompleteDeployments,true);
  assert.deepEqual(stale.sources.remoteRecords,first.sources.remoteRecords);
});

test("read a committed deployment policy and its linked Markdown acceptance when runtime JSON is untracked",async t=>{
  const f=await remoteFixture(t),policy="docs/environments/release-policy.md",report="deploy/postgres/verification-20261106-fix.md";
  const blob=(text:string)=>({encoding:"base64",size:Buffer.byteLength(text),content:Buffer.from(text).toString("base64"),commit_id:f.snapshot,last_commit_id:f.revision});
  f.rows[f.contract]=f.blob({state_root:"ops",documents:{deployment:policy}});
  f.rows[f.tree]={error:"HTTP 404"};
  f.rows["/repository/files/"+encodeURIComponent(policy)+"?ref="+f.snapshot]=blob("# 部署策略\n[本次部署](../../"+report+")\n[越界](../../../../verification-secret.md)\n[外部](https://evil.test/verification.md)\n[隐藏](../../.ssh/verification-secret.md)\npassword: private-password\n```sh\nprivate-code-block\n```\n");
  const key="/repository/files/"+encodeURIComponent(report)+"?ref="+f.snapshot;
  f.rows[key]=blob("# 部署验收\n日期：2026-11-06\n环境：staging\n源码："+f.revision+"\n已部署该修复，检查通过；对方业务复测未执行。\n");
  const first=await f.poll();assert.deepEqual(first.unavailable,[]);
  const rows=first.sources.remoteRecords!;assert.equal(rows.length,2);
  assert.deepEqual(rows.map(r=>r.document?.path),[policy,report]);
  assert.equal(rows[1]!.document?.commit,f.revision);assert.match(rows[1]!.summary,/环境：staging/);
  assert.match(rows[1]!.summary,/业务复测未执行/);assert.ok(rows.every(r=>!r.deployment));
  assert.doesNotMatch(JSON.stringify(rows),/private-password|private-code-block/);
  const calls=(await readFile(f.calls,"utf8")).trim().split("\n").map(line=>JSON.parse(line) as string);
  assert.ok(!calls.some(path=>path.includes("verification-secret") || path.includes("evil.test")));
  assert.ok(calls.filter(path=>path.includes("repository/files/") && path!==f.contract).every(path=>path.endsWith(f.snapshot)));
  f.rows[key]={error:"HTTP 503"};
  const offline=await f.poll(first);assert.ok(offline.unavailable.includes("remoteRecords"));assert.deepEqual(offline.sources.remoteRecords,rows);
});

test("an arbitrary human branch supplies an immutable diff and deployment ancestry without taking over the todo",async t=>{
  const f=await remoteFixture(t);
  const {readMergeDiff,mergeIncludedInDeployment}=await import("../src/project-evidence.js");
  const sha="4".repeat(40), list="/merge_requests?scope=all&state=all&order_by=updated_at&sort=desc&per_page=50";
  const row={iid:17,web_url:"https://example.test/team/algo/-/merge_requests/17",source_branch:"alice/wiki-weight",target_branch:"develop",
    source_project_id:2,target_project_id:2,title:"wiki 字段权重",state:"merged",merge_commit_sha:sha,merged_at:"2026-11-05T08:00:00Z"};
  f.rows["/merge_requests/17"]=row;
  f.rows["/repository/branches/develop"]={name:"develop",commit:{id:sha}};
  f.rows[list]=[row,{...row,iid:18,web_url:row.web_url+"8",source_project_id:3},{...row,state:"opened"}];
  const diff="/repository/commits/"+sha+"/diff?per_page=12";
  f.rows[diff]=[{new_path:"src/search.ts",diff:"-weight=1\n+weight=3"},
    {new_path:".env",diff:"+PRIVATE_VALUE"},{new_path:"settings",diff:"+password=PRIVATE_VALUE"},{new_path:"src/missing",collapsed:true,diff:"hidden"}];
  const base="/repository/merge_base?refs%5B%5D="+sha+"&refs%5B%5D="+f.revision;
  f.rows[base]={id:sha};
  const todo={id:"other",state:"done"} as import("../src/types.js").Todo;
  const first=await f.poll(undefined,[todo]);
  assert.equal(first.sources.mergeCandidates?.length,1);
  assert.deepEqual(first.requests,{});assert.equal(todo.pullRequest,undefined);
  const project={id:"test",target:{kind:"local",path:f.repo}} as import("../src/types.js").WorkProject;
  const candidate=first.sources.mergeCandidates![0]!;
  const excerpt=await readMergeDiff(project,candidate,new AbortController().signal);
  assert.equal(excerpt.revision,sha);assert.match(excerpt.excerpt,/weight=3/);
  assert.doesNotMatch(excerpt.excerpt,/PRIVATE_VALUE|hidden/);
  assert.equal(await mergeIncludedInDeployment(project,candidate,f.revision,new AbortController().signal),true);
  f.rows[base]={id:"f".repeat(40)};
  f.rows[f.record]=f.blob({schema_version:"environment-evidence.v1",status:"failed",source_revision:f.revision,deployed_at:"2026-11-06T10:00:00Z"});
  const next=await f.poll(first,[todo]);
  assert.notEqual(next.version,first.version,"remote record alone wakes the controller");
  assert.equal(await mergeIncludedInDeployment(project,candidate,f.revision,new AbortController().signal),false);
  await assert.rejects(readMergeDiff(project,{...candidate,id:candidate.id.replace("/team/algo/","/team/other/")},new AbortController().signal),/不同/);
  const unrelated = {...candidate, id:candidate.id.replace("/team/algo/","/team/other/")};
  await assert.rejects(mergeIncludedInDeployment(project,unrelated,sha,new AbortController().signal),/不同/);
  f.rows[list]={error:"HTTP 503"};
  const offline=await f.poll(next,[todo]);
  assert.ok(offline.unavailable.includes("mergeCandidates"));assert.ok(offline.unavailable.includes("pullRequests"));
  assert.deepEqual(offline.sources.mergeCandidates,next.sources.mergeCandidates);
});

test('a remote commit index can be expanded to its pinned diff without fetching or changing the checkout', async t => {
  const f = await remoteFixture(t);
  const { readRemoteCommitEvidence } = await import('../src/project-evidence.js');
  const sha = 'c'.repeat(40), endpoint = '/repository/commits/' + sha + '/diff?per_page=12';
  f.rows[endpoint] = [{new_path:'src/dispatch.py',diff:'-testCarrierType = 14\n+testCarrierType = 21'},
    {new_path:'.env',diff:'+PRIVATE_VALUE'}, {new_path:'src/auth.py',diff:'+password=PRIVATE_VALUE'},
    {new_path:'src/collapsed.py',collapsed:true,diff:'hidden'}];
  await f.poll();
  const candidate = {id:'origin:' + sha, summary:'enforce dispatch contract'};
  const before = f.git('status','--porcelain'), head = f.git('rev-parse','HEAD');
  const project = {id:'test',target:{kind:'local',path:f.repo}} as import('../src/types.js').WorkProject;
  const evidence = await readRemoteCommitEvidence(project,candidate,new AbortController().signal);
  assert.match(evidence.summary,/testCarrierType = 21/);
  assert.doesNotMatch(evidence.summary,/PRIVATE_VALUE|hidden/);
  assert.equal(evidence.id,candidate.id);
  assert.equal(evidence.deployment,undefined);
  assert.equal(candidate.summary,'enforce dispatch contract');
  assert.equal(f.git('rev-parse','HEAD'),head);assert.equal(f.git('status','--porcelain'),before);
  const calls=(await readFile(f.calls,'utf8')).trim().split('\n').map(line=>JSON.parse(line));
  assert.ok(calls.includes(endpoint));
  await assert.rejects(readRemoteCommitEvidence(project,{...candidate,id:'origin:main'},new AbortController().signal),/完整版本/);
  f.rows[endpoint]={error:'HTTP 503'};await f.poll();
  await assert.rejects(readRemoteCommitEvidence(project,candidate,new AbortController().signal),/差异暂不可读/);
});

test('GitHub commit evidence uses the exact SHA and the same restricted diff reader', async t => {
  const f=await remoteFixture(t), sha='e'.repeat(40);
  const {readRemoteCommitEvidence}=await import('../src/project-evidence.js');
  f.git('remote','set-url','origin','git@github.com:team/algo.git');
  const body={sha,files:[{filename:'src/replay.py',patch:'+testCarrierType = 21'},
    {filename:'src/config.py',previous_filename:'.env',patch:'+PRIVATE_VALUE'}]};
  await writeNodeCli(join(f.repo,'../bin'),'gh',`#!/usr/bin/env node
if(!process.argv.join(' ').includes('repos/team/algo/commits/${sha}?per_page=12'))process.exit(1);
process.stdout.write(${JSON.stringify(JSON.stringify(body))});
`);
  const project={id:'test',target:{kind:'local',path:f.repo}} as import('../src/types.js').WorkProject;
  const row=await readRemoteCommitEvidence(project,{id:'origin:'+sha,summary:'commit'},new AbortController().signal);
  assert.match(row.summary,/testCarrierType = 21/);assert.doesNotMatch(row.summary,/PRIVATE_VALUE/);
});

test('commit evidence can read a later source window at the exact registered revision without trusting an old checkout',async t=>{
  const f=await remoteFixture(t),{readRemoteCommitEvidence}=await import('../src/project-evidence.js');
  const file='src/replay_server.py',text=Array.from({length:700},(_,i)=>i===618?'interval = float(payload.get("interval", 0.5))':'# source '+i).join('\n');
  const endpoint='/repository/files/'+encodeURIComponent(file)+'?ref='+f.snapshot;
  f.rows[endpoint]={encoding:'base64',size:Buffer.byteLength(text),content:Buffer.from(text).toString('base64'),commit_id:f.snapshot,file_path:file};await f.poll();
  const project={id:'test',target:{kind:'local',path:f.repo}} as import('../src/types.js').WorkProject;
  const candidate={id:'origin:'+f.snapshot,summary:'new controller'},before=f.git('status','--porcelain');
  const row=await readRemoteCommitEvidence(project,candidate,new AbortController().signal,{file,query:'interval'});
  assert.match(row.summary,/619: interval = float/);assert.equal(row.id,candidate.id);
  assert.equal(f.git('status','--porcelain'),before);
  for(const file of ['../outside.py','.env','src/secrets.py'])await assert.rejects(readRemoteCommitEvidence(project,candidate,new AbortController().signal,{file}),/文件路径/);
  f.rows[endpoint].commit_id='b'.repeat(40);await f.poll();
  await assert.rejects(readRemoteCommitEvidence(project,candidate,new AbortController().signal,{file}),/文件版本/);
});

test('source windows reject private content and unavailable literal searches without publishing partial evidence',async t=>{
  const f=await remoteFixture(t),{readRemoteCommitEvidence}=await import('../src/project-evidence.js'),file='src/server.py';
  const endpoint='/repository/files/'+encodeURIComponent(file)+'?ref='+f.snapshot;
  const set=async(text:string)=>{f.rows[endpoint]={encoding:'base64',size:Buffer.byteLength(text),content:Buffer.from(text).toString('base64'),commit_id:f.snapshot,file_path:file};await f.poll();};
  const project={id:'test',target:{kind:'local',path:f.repo}} as import('../src/types.js').WorkProject,candidate={id:'origin:'+f.snapshot,summary:'source'};
  await set('password=PRIVATE_VALUE');await assert.rejects(readRemoteCommitEvidence(project,candidate,new AbortController().signal,{file}),/不可读取/);
  await set('ordinary source');await assert.rejects(readRemoteCommitEvidence(project,candidate,new AbortController().signal,{file,query:'missing feature'}),/未找到/);
  await assert.rejects(readRemoteCommitEvidence(project,candidate,new AbortController().signal,{file,offset:-1}),/文件范围/);
});

test('source windows read public code without exposing private content elsewhere in the file',async t=>{
  const f=await remoteFixture(t),{readRemoteCommitEvidence}=await import('../src/project-evidence.js'),file='src/server.py';
  const text=Array.from({length:600},(_,i)=>i===96?'def ilr_input_schema(schema):':i===525?'api_key = PRIVATE_VALUE':'# source '+i).join('\n');
  f.rows['/repository/files/'+encodeURIComponent(file)+'?ref='+f.snapshot]={encoding:'base64',size:Buffer.byteLength(text),content:Buffer.from(text).toString('base64'),commit_id:f.snapshot,file_path:file};await f.poll();
  const project={id:'test',target:{kind:'local',path:f.repo}} as import('../src/types.js').WorkProject,candidate={id:'origin:'+f.snapshot,summary:'source'};
  const row=await readRemoteCommitEvidence(project,candidate,new AbortController().signal,{file,query:'ilr_input_schema'});
  assert.match(row.summary,/97: def ilr_input_schema/);assert.doesNotMatch(row.summary,/PRIVATE_VALUE|api_key/);
  for(const selection of [{file,query:'api_key'},{file,offset:500}])
    await assert.rejects(readRemoteCommitEvidence(project,candidate,new AbortController().signal,selection),/不可读取/);
});

test('GitHub source windows bind the registered repository and SHA and reject symlink responses',async t=>{
  const f=await remoteFixture(t),{readRemoteCommitEvidence}=await import('../src/project-evidence.js'),sha='f'.repeat(40),file='src/server.py';
  f.git('remote','set-url','origin','git@github.com:team/algo.git');
  const body={type:'file',path:file,encoding:'base64',size:20,content:Buffer.from('interval = float(0.5)').toString('base64')};
  const bin=join(f.repo,'../bin');
  const set=async()=>writeNodeCli(bin,'gh',`#!/usr/bin/env node
if(!process.argv.join(' ').includes('repos/team/algo/contents/src/server.py?ref=${sha}'))process.exit(1);
process.stdout.write(${JSON.stringify(JSON.stringify(body))});
`);
  await set();
  const project={id:'test',target:{kind:'local',path:f.repo}} as import('../src/types.js').WorkProject,candidate={id:'origin:'+sha,summary:'source'};
  assert.match((await readRemoteCommitEvidence(project,candidate,new AbortController().signal,{file,query:'interval'})).summary,/float\(0.5\)/);
  body.type='symlink';await set();await assert.rejects(readRemoteCommitEvidence(project,candidate,new AbortController().signal,{file}),/版本或路径/);
});


test("develop history pages beyond the default window and verifies the current remote branch before closure",async t=>{
  const f=await remoteFixture(t);
  const {readDevelopMergeHistory,readMergeDiff}=await import("../src/project-evidence.js");
  const project={id:"test",target:{kind:"local",path:f.repo}} as import("../src/types.js").WorkProject;
  const sha="8".repeat(40),head="9".repeat(40);
  const row={iid:1,web_url:"https://example.test/team/algo/-/merge_requests/1",source_branch:"human/fix",target_branch:"develop",
    source_project_id:2,target_project_id:2,title:"修复重连",state:"merged",merge_commit_sha:sha,merged_at:"2026-11-12T08:00:00Z"};
  const key="/merge_requests?scope=all&state=merged&target_branch=develop&order_by=updated_at&sort=desc&per_page=50&page=";
  f.rows[key+"1"]=Array.from({length:50},(_,i)=>({...row,iid:i+1,web_url:row.web_url.replace(/1$/u,String(i+1))}));
  f.rows[key+"2&search="+encodeURIComponent("重连")]=[row];
  await f.poll();
  const first=await readDevelopMergeHistory(project,new AbortController().signal);
  assert.equal(first.items.length,50);assert.equal(first.nextOffset,50);
  const next=await readDevelopMergeHistory(project,new AbortController().signal,50,"重连");
  assert.equal(next.items.length,1);assert.equal(next.nextOffset,undefined);
  f.rows["/merge_requests/1"]=row;
  f.rows["/repository/branches/develop"]={name:"develop",commit:{id:head}};
  f.rows["/repository/merge_base?refs%5B%5D="+sha+"&refs%5B%5D="+head]={id:sha};
  f.rows["/repository/commits/"+sha+"/diff?per_page=12"]=[{new_path:"src/reconnect.ts",diff:"+retry()"}];
  await f.poll();
  const diff=await readMergeDiff(project,next.items[0]!,new AbortController().signal);
  assert.equal(diff.developMerge?.targetHead,head);assert.equal(diff.developMerge?.sourceBranch,"human/fix");
  for(const scenario of ["not-contained","open","other-target","changed-sha"]){
    f.rows["/merge_requests/1"]={...row};
    f.rows["/repository/merge_base?refs%5B%5D="+sha+"&refs%5B%5D="+head]={id:scenario==="not-contained"?head:sha};
    if(scenario==="open")f.rows["/merge_requests/1"].state="opened";
    if(scenario==="other-target")f.rows["/merge_requests/1"].target_branch="main";
    if(scenario==="changed-sha")f.rows["/merge_requests/1"].merge_commit_sha=head;
    await f.poll();
    await assert.rejects(readMergeDiff(project,next.items[0]!,new AbortController().signal));
  }
  assert.equal(f.git("status","--porcelain"),"");
});
