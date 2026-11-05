import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { access, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, join, resolve, sep } from "node:path";
import { repository, validationChecks } from "./code-delivery.js";
import type { MergeTarget } from "./merge-state.js";

const exec = promisify(execFile);
async function command(
  cwd: string,
  cmd: string,
  args: string[],
  signal: AbortSignal,
  timeout = 30000,
  env: NodeJS.ProcessEnv = {},
) {
  const { stdout } = await exec(cmd, args, {
    cwd,
    signal,
    timeout,
    maxBuffer: 16 * 1024 * 1024,
    env: {
      ...process.env,
      PATH: [process.env.PATH, "/opt/homebrew/bin", "/usr/local/bin", join(homedir(), ".local/bin")]
        .filter(Boolean)
        .join(delimiter),
      CI: "1",
      GIT_TERMINAL_PROMPT: "0",
      GH_PROMPT_DISABLED: "1",
      ...env,
    },
  });
  return stdout.trim();
}
type Run = typeof command;

// Dispatch only to the origin of the selected project; the UI cannot supply a shell command.
export async function submitProjectMerge(
  path: string,
  target: MergeTarget,
  beforeWrite: () => Promise<void>,
  signal: AbortSignal,
  run: Run = command,
) {
  const repo = repository(await run(path, "git", ["remote", "get-url", "origin"], signal));
  const github = repo.host === "github.com";
  const prefix = "https://" + repo.host + "/" + repo.project + (github ? "/pull/" : "/-/merge_requests/");
  const number = target.url.startsWith(prefix) ? target.url.slice(prefix.length) : "";
  if (!/^[1-9]\d*$/.test(number) || !/^[a-f0-9]{40,64}$/i.test(target.commit))
    throw new MergeRejected("合入请求与目标项目不匹配");
  const api = github
    ? "repos/" + repo.project + "/pulls/" + number
    : "projects/" + encodeURIComponent(repo.project) + "/merge_requests/" + number;
  const cli = github ? "gh" : "glab",
    args = ["api", "--hostname", repo.host];
  const row = JSON.parse(await run(path, cli, [...args, api], signal));
  const sameRepo = github
    ? row.head?.repo?.full_name === repo.project && row.base?.repo?.full_name === repo.project
    : row.source_project_id != null && row.source_project_id === row.target_project_id;
  if (
    !sameRepo ||
    (github ? row.html_url : row.web_url) !== target.url ||
    (github ? row.head?.ref : row.source_branch) !== target.branch ||
    (github ? row.base?.ref : row.target_branch) !== target.targetBranch ||
    (github ? row.head?.sha : row.sha) !== target.commit
  )
    throw new MergeRejected("MR 的分支或提交已变化，请刷新后审查当前版本");
  if (row.merged_at || row.state === "merged") return "merged" as const;
  if (!["open", "opened"].includes(row.state) || row.draft || row.work_in_progress)
    throw new MergeRejected("MR 不是开放的可合入版本");
  await beforeWrite();
  signal.throwIfAborted();
  try {
    const result = JSON.parse(
      await run(path, cli, [...args, "--method", "PUT", api + "/merge", "-f", "sha=" + target.commit], signal),
    );
    if (github && result.merged === false) throw new MergeRejected("托管平台尚未接受合入，请核对 MR 的合入条件");
    return "submitted" as const;
  } catch (err) {
    // HTTP rejections are definitive. A lost reply is reconciled by reading MR state.
    if (err instanceof MergeRejected) throw err;
    const rejected = /\bHTTP (400|401|403|404|405|409|422)\b/i.exec(
      String((err as { stderr?: string }).stderr ?? err),
    );
    if (rejected)
      throw new MergeRejected("托管平台拒绝合入（HTTP " + rejected[1] + "），请核对版本、权限、冲突及审查条件");
    throw err;
  }
}
export class MergeRejected extends Error {}

async function exists(path: string) {
  try {
    await access(path);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw e;
  }
}

// Verify the hosted merge SHA in its own checkout. Never run checks in the user's working tree.
export async function verifyProjectMerge(
  path: string,
  target: MergeTarget,
  merged: string,
  root: string,
  signal: AbortSignal,
  progress: (label: string, passed: boolean) => Promise<void>,
  run: Run = command,
) {
  if (!/^[0-9a-f]{40,64}$/i.test(merged)) throw Error("尚无有效合入提交");
  const remote = await run(path, "git", ["remote", "get-url", "origin"], signal),
    repo = repository(remote);
  const prefix =
    "https://" + repo.host + "/" + repo.project + (repo.host === "github.com" ? "/pull/" : "/-/merge_requests/");
  if (!target.url.startsWith(prefix) || !/^\d+$/.test(target.url.slice(prefix.length)))
    throw Error("合入记录与目标仓库不匹配");
  const parent = join(root, ".runtime", "merge-validation");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const work = await mkdtemp(join(parent, "check-"));
  const checkout = join(work, "source");
  try {
    await run(work, "git", ["check-ref-format", "refs/heads/" + target.targetBranch], signal);
    await run(work, "git", ["init", "-q", checkout], signal);
    await run(
      checkout,
      "git",
      ["fetch", "--no-tags", remote, "refs/heads/" + target.targetBranch],
      signal,
      180000,
    );
    await run(checkout, "git", ["merge-base", "--is-ancestor", merged, "FETCH_HEAD"], signal);
    await run(checkout, "git", ["checkout", "--detach", merged], signal);
    const assertHead = async () => {
      if ((await run(checkout, "git", ["rev-parse", "HEAD"], signal)) !== merged)
        throw Error("验证目录的提交已变化");
    };
    await assertHead();
    const checks = await validationChecks(checkout, true);
    const prepared = new Set<string>();
    const base = await realpath(checkout);
    for (const [index, check] of checks.entries()) {
      signal.throwIfAborted();
      const cwd = await realpath(resolve(checkout, check.cwd));
      if (cwd !== base && !cwd.startsWith(base + sep)) throw Error("验证目录超出合入工作副本");
      const label = [check.cwd || ".", check.command, ...check.args].join(" ");
      const log = join(work, "check-" + index + ".log");
      try {
        if (!prepared.has(cwd)) {
          if (await exists(join(cwd, "pnpm-lock.yaml")))
            await run(cwd, "pnpm", ["install", "--frozen-lockfile"], signal, 300000);
          else if (await exists(join(cwd, "package-lock.json")))
            await run(cwd, "npm", ["ci", "--no-audit", "--no-fund"], signal, 300000);
          prepared.add(cwd);
        }
        const localPython = join(path, ".venv", "bin", "python");
        const executable =
          ["python", "python3"].includes(check.command) && (await exists(localPython))
            ? localPython
            : check.command;
        const output = await run(cwd, executable, check.args, signal, 1800000, {
          PYTHONPATH: join(checkout, "backend"),
        });
        await assertHead();
        await writeFile(log, output, { mode: 0o600 });
        await progress(label, true);
      } catch (err) {
        const output = err as { stdout?: string; stderr?: string };
        await writeFile(log, [output.stdout, output.stderr].filter(Boolean).join("\n"), { mode: 0o600 });
        signal.throwIfAborted();
        await progress(label, false);
        throw Error("验证未通过：" + label + "（记录 " + work.split(sep).at(-1) + "/check-" + index + ".log）");
      }
    }
  } finally {
    await rm(checkout, { recursive: true, force: true });
  }
}
