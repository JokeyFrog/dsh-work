import { readProjectCommand } from "./project-command.js";
import type { ProjectRepository, WorkProject } from "./types.js";
import { sameRepository } from "./project-memory-match.js";
import { GITLAB_ORIGIN } from "./gitlab-client.js";

const gitlabHost = new URL(GITLAB_ORIGIN).hostname;
const segment = /^[\p{L}\p{N}_.-]+$/u;

// A single-label host can be a different SSH alias on each machine.
function isNetworkHost(host: string) {
  return host.includes(".") && !host.startsWith("127.") && !host.toLowerCase().endsWith(".localhost") &&
    host.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label));
}

/** Only retain network host and namespace. Never persist the clone URL or local checkout path. */
export function repositoryLocator(remote: string, directory: string): ProjectRepository | undefined {
  if (/[\s\\?#\x00-\x1f]/u.test(remote) || /[\\\x00-\x1f]/u.test(directory)) return;
  const subdir = directory.replace(/\/$/, "");
  if (subdir.length > 4096) return;
  if (subdir && subdir.split("/").some(s => !s || s === "." || s === "..")) return;
  let host: string, path: string;
  const url = /^(https?|ssh):\/\/(?:[^/@]+@)?([a-z0-9.-]+)(?::(\d+))?\/(.+)$/i.exec(remote);
  if (url) {
    const protocol = url[1]!.toLowerCase();
    host = url[2]!.toLowerCase();
    const port = url[3];
    if (!isNetworkHost(host)) return;
    if (port && (+port < 1 || +port > 65535)) return;
    if (port && +port !== ({ http: 80, https: 443, ssh: 22 })[protocol]) host = protocol + "://" + host + ":" + Number(port);
    path = url[4]!;
  } else {
    const scp = /^(?:[\w.-]+@)?([a-z0-9.-]+):([^/:].*)$/i.exec(remote);
    if (!scp || !isNetworkHost(scp[1]!)) return;
    host = scp[1]!.toLowerCase();
    path = scp[2]!;
  }
  path = path.replace(/\/$/, "").replace(/\.git$/i, "");
  if (host.length > 320 || path.length > 4096) return;
  const parts = path.split("/");
  if (host === "github.com" && parts.length !== 2) return;
  if (parts.length < 2 || parts.some(s => !segment.test(s) || s === "." || s === "..")) return;
  return { host, path: host === "github.com" ? path.toLowerCase() : path, directory: subdir };
}

async function read(cwd: string, cmd: string, args: string[]) {
  const stdout = await readProjectCommand(cwd, cmd, args, 3500);
  return stdout.replace(/\r?\n$/, "");
}

async function providerId(repo: ProjectRepository, cwd: string, run: typeof read) {
  const github = repo.host === "github.com";
  if (!github && repo.host !== gitlabHost && repo.host !== "gitlab.com") return;
  const endpoint = github ? "repos/" + repo.path.split("/").map(encodeURIComponent).join("/") : "projects/" + encodeURIComponent(repo.path);
  try {
    const data = JSON.parse(await run(cwd, github ? "gh" : "glab", ["api", "--hostname", repo.host, endpoint]));
    const name = github ? data.full_name : data.path_with_namespace;
    if (typeof name === "string" && name.includes("/") && Number.isSafeInteger(data.id) && data.id > 0)
      return (github ? "github:" : "gitlab:") + data.id;
  } catch { /* The clone address remains usable when the provider CLI is unavailable. */ }
}

export async function discoverRepository(cwd: string, verifyId = true, run = read) {
  try {
    const [urls, directory] = await Promise.all([
      run(cwd, "git", ["remote", "get-url", "--all", "origin"]),
      run(cwd, "git", ["rev-parse", "--show-prefix"]),
    ]);
    const repo = repositoryLocator(urls, directory);
    if (!repo) return;
    const id = verifyId && await providerId(repo, cwd, run);
    return id ? { ...repo, providerId: id } : repo;
  } catch { return; }
}

export async function inspectProjectRepositories(projects: WorkProject[], verifyId: boolean) {
  let changed = false;
  await Promise.all(projects.map(async p => {
    if (p.controller || p.target.kind !== "local") return;
    const previous = p.repository;
    const current = await discoverRepository(p.target.path, verifyId);
    if (previous && (!current || !sameRepository(previous, current))) {
      if (!p.repositoryChanged) changed = true;
      p.repositoryChanged = true;
      return;
    }
    if (p.repositoryChanged && previous?.providerId && !current?.providerId) return;
    if (p.repositoryChanged) {
      changed = true;
      p.memoryRestorePending = true;
    }
    delete p.repositoryChanged;
    if (current) {
      const next = { ...current, providerId: current.providerId ?? previous?.providerId };
      if (!previous || previous.path !== next.path || previous.providerId !== next.providerId) changed = true;
      p.repository = next;
    }
  }));
  return changed;
}
