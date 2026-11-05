import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordInvestigationEvidence, readProjectActivity } from "../src/project-evidence.js";

test("poll local Git, another host's origin commit, deployment status and scoped environment receipts without changing the checkout", async t => {
  const root = await mkdtemp(join(tmpdir(),"project-evidence-"));
  const bin = join(root,"bin"), repo = join(root,"repo");
  await Promise.all([mkdir(bin),mkdir(repo)]);
  const path = process.env.PATH;
  t.after(async () => {process.env.PATH = path; await rm(root,{recursive:true,force:true});});
  process.env.PATH = bin + ":" + path;
  const git = (...args:string[]) => execFileSync("git",args,{cwd:repo,encoding:"utf8"}).trim();
  git("init","-q"); git("remote","add","origin","git@example.test:team/algo.git");
  await writeFile(join(repo,"readme"),"original");
  git("add","readme");git("-c","user.name=Test","-c","user.email=test@example.test","commit","-qm","local version");
  const head=git("rev-parse","HEAD");
  const remote="a".repeat(40);
  const cli=join(bin,"glab");
  await writeFile(cli,`#!/bin/sh
case "$4" in
  *repository/commits*) printf '%s' '[{"id":"${remote}","title":"fix Excel draft on another host"}]';;
  *deployments*) printf '%s' '[{"id":12,"environment":{"name":"test"},"sha":"${remote}","status":"failed"}]';;
  *) exit 1;;
esac\n`,{mode:0o700});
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
  await writeFile(cli,"#!/bin/sh\nexit 1\n");
  const offline=await readProjectActivity(repo,again,signal);
  assert.deepEqual(offline.unavailable,["deployments","remote"]);
  assert.deepEqual(offline.sources.remote,first.sources.remote);
  assert.equal(git("rev-parse","HEAD"),head);
  assert.equal(git("status","--porcelain"),before);
});


test("a tracked investigation retains explicitly linked cross-host commits and exact deployment receipts",()=>{
  const todo={id:"abc123",projectId:"project",state:"tracking"} as import("../src/types.js").Todo;
  const sha="a".repeat(40), linked={id:"origin:"+sha,summary:"fix case [abc123]"};
  const receipt={id:"deployment:1",summary:"test deployment",deployment:{environment:"test",revision:sha,status:"passed",at:"today"}};
  const activity={checkedAt:1,unavailable:[],sources:{remote:[linked,{id:"origin:other",summary:"fix abc1234"}],deployments:[receipt]}};
  recordInvestigationEvidence(todo,activity);recordInvestigationEvidence(todo,activity);
  assert.deepEqual(todo.projectFindings?.evidence,[linked,receipt]);assert.equal(todo.state,"tracking");
});
