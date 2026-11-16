import test from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { promisify } from "node:util";
import { mkdir, mkdtemp, writeFile, readdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { inspectProjectMerge, verifyProjectMerge, MergeRejected } from "../src/merge-command.js";
import type { MergeTarget } from "../src/merge-state.js";

const exec = promisify(execFile);
const signal = new AbortController().signal;
const target: MergeTarget = {
  projectId: "project",
  url: "https://git.example.test/org/app/-/merge_requests/4",
  branch: "codex/work-excel",
  targetBranch: "develop",
  commit: "a".repeat(40),
};

for (const github of [false, true]) {
  test(
    (github ? "GitHub" : "GitLab") + " handoff checks the live MR and reviewed SHA using read-only commands",
    async () => {
      const host = github ? "github.com" : "git.example.test";
      const approved = { ...target, url: github ? "https://github.com/org/app/pull/4" : target.url };
      const row = github
        ? {
            html_url: approved.url,
            head: { ref: approved.branch, sha: approved.commit, repo: { full_name: "org/app" } },
            base: { ref: "develop", repo: { full_name: "org/app" } },
            state: "open",
          }
        : {
            web_url: approved.url,
            source_branch: approved.branch,
            target_branch: "develop",
            sha: approved.commit,
            state: "opened",
            source_project_id: 12,
            target_project_id: 12,
          };
      const reads: string[][] = [];
      const run = async (_: string, cmd: string, args: string[]) => {
        if (cmd === "git") return "git@" + host + ":org/app.git";
        assert.equal(cmd, github ? "gh" : "glab");
        assert.ok(!args.includes("--method"), "handoff must never issue a merge API write");
        reads.push(args);
        return JSON.stringify(row);
      };
      await assert.rejects(
        inspectProjectMerge(".", { ...approved, commit: "b".repeat(40) }, signal, run),
        MergeRejected,
      );
      await assert.rejects(
        inspectProjectMerge(".", { ...approved, targetBranch: "main" }, signal, run),
        MergeRejected,
      );
      await assert.rejects(
        inspectProjectMerge(".", { ...approved, url: approved.url + "?other" }, signal, run),
        MergeRejected,
      );
      assert.equal(await inspectProjectMerge(".", approved, signal, run), "open");
      assert.ok(reads.every(args => args.at(-1) === (github ? "repos/org/app/pulls/4" : "projects/org%2Fapp/merge_requests/4")));
    },
  );
}

test("a closed/draft or foreign MR rejects before creating a conversation", async () => {
  const base = {
    web_url: target.url,
    source_branch: target.branch,
    target_branch: "develop",
    sha: target.commit,
    source_project_id: 1,
    target_project_id: 1,
    state: "opened",
  };
  for (const row of [
    { ...base, draft: true },
    { ...base, state: "closed" },
    { ...base, source_project_id: 2 },
  ]) {
    await assert.rejects(
      inspectProjectMerge(
        ".",
        target,
        signal,
        async (_, cmd) => (cmd === "git" ? "git@git.example.test:org/app.git" : JSON.stringify(row)),
      ),
      MergeRejected,
    );
  }
});

test("post-merge checks run on the exact revision in the target branch, including when the branch has advanced", async (t) => {
  await mkdir(resolve(".runtime"), { recursive: true });
  const root = await mkdtemp(resolve(".runtime/merge-command-")),
    repo = join(root, "repo");
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  await mkdir(repo);
  const git = async (...args: string[]) => (await exec("git", args, { cwd: repo })).stdout.trim();
  await git("init", "-q", "-b", "develop");
  await git("config", "user.email", "test@example.test");
  await git("config", "user.name", "Fixture");
  const check = {
    command: "node",
    cwd: "",
    args: ["-e", "if(require('fs').readFileSync('version','utf8') !== 'merged')process.exit(1)"],
  };
  await writeFile(join(repo, ".amr-validation.json"), JSON.stringify([check]));
  await writeFile(join(repo, "version"), "merged");
  await git("add", "--", ".amr-validation.json", "version");
  await git("commit", "-qm", "merged version");
  const merged = await git("rev-parse", "HEAD");
  await writeFile(join(repo, "version"), "changed");
  await git("commit", "-qam", "new target tip");
  const tip = await git("rev-parse", "HEAD"),
    receipts: boolean[] = [];
  const run: NonNullable<Parameters<typeof verifyProjectMerge>[6]> = async (cwd, cmd, args, signal) => {
    if (cmd === "git" && args[0] === "remote") return "git@git.example.test:org/app.git";
    const local = args.map((x) => (x === "git@git.example.test:org/app.git" ? repo : x));
    return (await exec(cmd, local, { cwd, signal })).stdout.trim();
  };
  const checkSha = (sha: string) =>
    verifyProjectMerge(
      repo,
      target,
      sha,
      root,
      signal,
      async (_, ok) => {
        receipts.push(ok);
      },
      run,
    );
  await checkSha(merged);
  await assert.rejects(checkSha(tip), /验证未通过/);
  await assert.rejects(checkSha("e".repeat(40)));
  assert.deepEqual(receipts, [true, false]);
  assert.equal(await git("rev-parse", "HEAD"), tip);
  assert.equal(await git("status", "--porcelain"), "");
  const logs = join(root, ".runtime", "merge-validation");
  for (const dir of await readdir(logs)) assert.ok(!(await readdir(join(logs, dir))).includes("source"));
});

test("post-merge cleanup tolerates a transient cwd lock without hiding validation failure", async t => {
  await mkdir(resolve(".runtime"), {recursive:true});
  const root=await mkdtemp(resolve(".runtime/merge-cleanup-"));
  let locker:ChildProcess|undefined, closed:Promise<void>|undefined, checkout="";
  t.after(async()=>{
    locker?.kill();
    await closed;
    await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:50});
  });
  const run:NonNullable<Parameters<typeof verifyProjectMerge>[6]>=async(cwd,cmd,args)=>{
    if(cmd==="git") {
      if(args[0]==="remote") return "git@git.example.test:org/app.git";
      if(args[0]==="init") {
        checkout=args.at(-1)!;
        await mkdir(checkout);
        await writeFile(join(checkout,".amr-validation.json"),JSON.stringify([{cwd:"",command:"node",args:[]}]));
      }
      return args[0]==="rev-parse" ? target.commit : "";
    }
    locker=spawn(process.execPath,["-e","process.stdout.write('ready\\n');process.stdin.once('data',()=>setTimeout(()=>process.exit(0),200));"],{cwd,stdio:["pipe","pipe","inherit"]});
    closed=new Promise<void>((resolve,reject)=>{locker!.once("error",reject);locker!.once("close",()=>resolve());});
    await Promise.race([
      once(locker.stdout!,"data",{signal:AbortSignal.timeout(5000)}),
      closed.then(()=>{throw Error("cwd-lock fixture exited before becoming ready");}),
    ]);
    throw Error("fixture validation failure");
  };
  const receipts:boolean[]=[];
  await assert.rejects(verifyProjectMerge(root,target,target.commit,root,signal,async(_label,ok)=>{
    receipts.push(ok);locker?.stdin!.end("release");
  },run),/验证未通过/);
  await closed;
  assert.deepEqual(receipts,[false]);
  await assert.rejects(readdir(checkout),{code:"ENOENT"});
});
