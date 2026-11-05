import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, mkdtemp, writeFile, readdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { submitProjectMerge, verifyProjectMerge, MergeRejected } from "../src/merge-command.js";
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
    (github ? "GitHub" : "GitLab") + " merge requires a matching live MR and sends exactly the reviewed SHA",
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
      const writes: string[][] = [];
      let admitted = 0;
      const run = async (_: string, cmd: string, args: string[]) => {
        if (cmd === "git") return "git@" + host + ":org/app.git";
        assert.equal(cmd, github ? "gh" : "glab");
        if (!args.includes("PUT")) return JSON.stringify(row);
        assert.equal(admitted, 1);
        writes.push(args);
        return JSON.stringify({ merged: true });
      };
      const persist = async () => {
        admitted++;
      };
      await assert.rejects(
        submitProjectMerge(".", { ...approved, commit: "b".repeat(40) }, persist, signal, run),
        MergeRejected,
      );
      await assert.rejects(
        submitProjectMerge(".", { ...approved, targetBranch: "main" }, persist, signal, run),
        MergeRejected,
      );
      await assert.rejects(
        submitProjectMerge(".", { ...approved, url: approved.url + "?other" }, persist, signal, run),
        MergeRejected,
      );
      assert.equal(writes.length, 0);
      assert.equal(admitted, 0);
      await submitProjectMerge(".", approved, persist, signal, run);
      assert.equal(writes.length, 1);
      assert.deepEqual(writes[0]!.slice(-2), ["-f", "sha=" + approved.commit]);
      assert.equal(
        writes[0]!.at(-3),
        github ? "repos/org/app/pulls/4/merge" : "projects/org%2Fapp/merge_requests/4/merge",
      );
    },
  );
}

test("a closed/draft MR, changed origin or protection rejects without bypassing the target", async () => {
  const base = {
    web_url: target.url,
    source_branch: target.branch,
    target_branch: "develop",
    sha: target.commit,
    source_project_id: 1,
    target_project_id: 1,
    state: "opened",
  };
  let calls = 0;
  for (const row of [
    { ...base, draft: true },
    { ...base, state: "closed" },
    { ...base, source_project_id: 2 },
  ]) {
    await assert.rejects(
      submitProjectMerge(
        ".",
        target,
        async () => {
          calls++;
        },
        signal,
        async (_, cmd) => (cmd === "git" ? "git@git.example.test:org/app.git" : JSON.stringify(row)),
      ),
      MergeRejected,
    );
  }
  assert.equal(calls, 0);
  await assert.rejects(
    submitProjectMerge(
      ".",
      target,
      async () => {},
      signal,
      async (_, cmd, args) => {
        if (cmd === "git") return "git@git.example.test:org/app.git";
        if (args.includes("PUT")) throw Object.assign(Error(), { stderr: "glab: Conflict (HTTP 409)" });
        return JSON.stringify(base);
      },
    ),
    /HTTP 409/,
  );
});

test("post-merge checks run on the exact revision in the target branch, including when the branch has advanced", async (t) => {
  await mkdir(resolve(".runtime"), { recursive: true });
  const root = await mkdtemp(resolve(".runtime/merge-command-")),
    repo = join(root, "repo");
  t.after(() => rm(root, { recursive: true, force: true }));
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
