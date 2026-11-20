import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discoverRepository, inspectProjectRepositories, repositoryLocator } from "../src/project-repository.js";
import { canLinkMemory, matchProjectMemories, projectKey, sameRepository } from "../src/project-memory-match.js";
import type { ProjectRepository, WorkProject } from "../src/types.js";

const repo = { host: "gitlab.example.test", path: "team/subgroup/api", directory: "" };

function project(id: string, repository?: ProjectRepository): WorkProject {
  return { id, name: "同名项目", repository, target: { kind: "local", path: "/fixture", name: "同名项目", workspaceId: id },
    assistant: { name: "助理", path: "/fixture/assistant", model: "fixture", provider: "fixture" },
    createdAt: 0, policies: [], botMessages: [], memory: "" };
}

test("network origins discard credentials and normalize transports, namespaces and checkout directories", () => {
  for (const url of ["https://user:secret@gitlab.example.test:443/team/subgroup/api.git/",
    "ssh://git@GitLab.example.test:22/team/subgroup/api.git", "git@gitlab.example.test:team/subgroup/api"])
    assert.deepEqual(repositoryLocator(url, "app/"), { ...repo, directory: "app" });
  assert.deepEqual(repositoryLocator("https://GitHub.com/Org/RePo.git", ""), { host:"github.com",path:"org/repo",directory:"" });
  assert.notDeepEqual(repositoryLocator("ssh://git@gitlab.example.test:2222/team/subgroup/api.git", ""), repo);
  for (const remote of ["file:///srv/a/b", "/srv/a/b", "git@office:team/api", "git@localhost:team/api",
    "git@127.0.0.1:team/api", "C:/team/api", "ext::cmd", "https://hub.test/team/../api", "https://hub.test/team/api?credential",
    "https://hub.test/team/api\nhttps://hub.test/team/other"]) assert.equal(repositoryLocator(remote, ""), undefined, remote);
});

test("verified provider identity follows a rename, refuses replaced paths and stays scoped to the instance and subdirectory", () => {
  const original = { ...repo, providerId: "gitlab:8" };
  assert.ok(sameRepository(original, { ...original, path: "team/renamed" }));
  for (const change of [{ providerId: "gitlab:9" }, {host:"mirror.test"}, {directory:"service"}])
    assert.equal(sameRepository(original, {...original, ...change}),false);
  assert.equal(sameRepository(original, {...repo,path:"other/api"}),false);
  assert.ok(sameRepository(original,repo));
});

test("only a unique repository matches, with manual fallback for legacy data and occupied registrations reserved", () => {
  const a = project("A", repo), b = project("B", repo), remote = { key: projectKey(a), repository: repo };
  assert.equal(matchProjectMemories([b], [remote]).matches.get("B"),remote);
  assert.ok(matchProjectMemories([a,b], [remote]).blocked.has("B"));
  assert.ok(matchProjectMemories([b], [remote,{...remote,key:projectKey(project("C"))}]).blocked.has("B"));
  const legacy = {key:remote.key};
  assert.equal(matchProjectMemories([b], [legacy]).matches.size,0);
  assert.ok(canLinkMemory(b,legacy));
  const fork = project("fork", {...repo,path:"fork/subgroup/api"});
  assert.equal(matchProjectMemories([fork],[remote]).matches.size,0);
  assert.equal(canLinkMemory(fork,remote),false);
  a.repositoryChanged = true;
  assert.equal(matchProjectMemories([a,b],[remote]).matches.size,0);
  b.memorySourceKey = remote.key;
  assert.equal(matchProjectMemories([b],[legacy]).matches.get(b.id),legacy);
});

test("provider lookup is confined to recognized hosts and gracefully falls back without credentials", async () => {
  for (const [host, cli, endpoint] of [["github.com","gh","repos/org/repo"],["gitlab.com","glab","projects/org%2Frepo"]] as const) {
    const calls: string[][] = [];
    const found = await discoverRepository("/checkout",true,async (_cwd,tool,args) => {
      if (tool === "git") return args[0] === "remote" ? "https://" + host + "/org/repo.git" : "";
      calls.push([tool,...args]); return JSON.stringify({id:123, [tool === "gh" ? "full_name" : "path_with_namespace"]: "org/repo"});
    });
    assert.deepEqual(calls,[[cli,"api","--hostname",host,endpoint]]);
    assert.equal(found?.providerId, (cli === "gh" ? "github:" : "gitlab:") + "123");
  }
  for (const host of ["unconfigured.test","gitlab.com"]) {
    let providerCalls = 0;
    const found = await discoverRepository("/checkout",true,async (_cwd,tool,args) => {
      if (tool === "git") return args[0] === "remote" ? "https://" + host + "/org/repo" : "";
      providerCalls++; throw Error("offline");
    });
    assert.equal(providerCalls,host === "gitlab.com" ? 1 : 0);
    assert.deepEqual(found, {host,path:"org/repo",directory:""});
  }
});

test("real Git detects worktree subfolders, rechecks origin drift and ignores additional upstream remotes", async t => {
  const dir = await mkdtemp(join(tmpdir(),"repo-memory-"));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const git = (...args:string[]) => execFileSync("git",["-C",dir,...args]);
  git("init","-q");
  git("remote","add","upstream","https://gitlab.example.test/team/subgroup/api");
  const checkout = join(dir,"模块"); await mkdir(checkout);
  assert.equal(await discoverRepository(checkout),undefined);
  git("remote","add","origin","git@gitlab.example.test:team/subgroup/api.git");
  const p = project("fixture"); if (p.target.kind !== "local") throw Error();
  p.target.path = checkout;
  assert.ok(await inspectProjectRepositories([p],false));
  assert.deepEqual(p.repository?.directory,"模块");
  git("remote","set-url","origin","https://gitlab.example.test/fork/api");
  assert.ok(await inspectProjectRepositories([p],false));
  assert.equal(p.repositoryChanged,true);
  assert.equal(p.repository?.path,repo.path);
  git("remote","set-url","origin","https://gitlab.example.test/team/subgroup/api.git");
  await inspectProjectRepositories([p],false);
  assert.equal(p.repositoryChanged,undefined);
});
