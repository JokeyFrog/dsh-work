import { execFile } from "node:child_process";
import https from "node:https";
import * as tls from "node:tls";

export const WORKBENCH_REPOSITORY = "JokeyFrog/dsh-work";
export const RELEASE_REPOSITORY_URL = `https://github.com/${WORKBENCH_REPOSITORY}`;
export const RELEASE_API_URL = `https://api.github.com/repos/${WORKBENCH_REPOSITORY}`;
const assetHosts = new Set(["objects.githubusercontent.com", "release-assets.githubusercontent.com"]);
const tagPattern = /^(?:workbench-v\d+\.\d+\.\d+|meeting-cast-v[0-9][0-9.a-z-]*|v2\.3\.0-cast)$/;
const shaPattern = /^[a-f0-9]{40}$/;
const idPattern = /^[1-9]\d*$/;

export class UpdateError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

export function validGitHubToken(token: string | undefined): token is string {
  return Boolean(token && /^[\x21-\x7e]+$/.test(token));
}

export function githubTlsOptions(): tls.ConnectionOptions {
  const ca = typeof tls.getCACertificates === "function"
    ? [...tls.getCACertificates("default"), ...tls.getCACertificates("system")]
    : undefined;
  return { rejectUnauthorized: true, ca };
}

/** Reuse a GitHub token or the existing gh login; never start a login flow. */
export async function githubReleaseToken(signal?: AbortSignal): Promise<string | undefined> {
  const configured = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (configured) {
    if (!validGitHubToken(configured)) throw new UpdateError("GITHUB_AUTH", "GitHub 访问凭据格式无效，请检查 GH_TOKEN 或 GITHUB_TOKEN。");
    return configured;
  }
  return new Promise(resolve => {
    execFile("gh", ["auth", "token", "--hostname", "github.com"], {
      timeout: 8000, maxBuffer: 16 * 1024, windowsHide: true, signal,
      env: { ...process.env, GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0" },
    }, (error, stdout) => {
      const token = stdout.trim();
      resolve(!error && validGitHubToken(token) ? token : undefined);
    });
  });
}

export function githubReleaseListUrl(page: number) {
  if (!Number.isInteger(page) || page < 1 || page > 10) throw new UpdateError("UPDATE_SOURCE", "更新分页超出允许范围。");
  return `${RELEASE_API_URL}/releases?per_page=100&page=${page}`;
}
export function githubReleaseTagUrl(tag: string) {
  if (!tagPattern.test(tag)) throw new UpdateError("UPDATE_SOURCE", "发布标签不属于工作台。");
  return `${RELEASE_API_URL}/releases/tags/${tag}`;
}
export function githubAssetUrl(id: number) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new UpdateError("UPDATE_SOURCE", "发布资产编号无效。");
  return `${RELEASE_API_URL}/releases/assets/${id}`;
}
export function githubAssetId(release: unknown, file: string) {
  const assets = (release as { assets?: {name?: unknown; id?: unknown; state?: unknown}[] } | undefined)?.assets;
  const candidates = Array.isArray(assets) ? assets.filter(asset => asset?.name === file) : [];
  if (!candidates.length) return undefined;
  const [asset] = candidates;
  if (candidates.length !== 1 || typeof asset.id !== "number" || !Number.isSafeInteger(asset.id) || asset.id <= 0 || asset.state !== "uploaded")
    throw new UpdateError("UPDATE_MANIFEST", `GitHub Release 资产未上传完成或重复：${file}。`);
  return asset.id;
}

function sourceType(url: string): "asset" | "json" {
  if (url.startsWith(RELEASE_API_URL + "/")) {
    const route = url.slice(RELEASE_API_URL.length);
    if (route.startsWith("/releases/assets/") && idPattern.test(route.slice("/releases/assets/".length))) return "asset";
    if (/^\/releases\?per_page=100&page=(?:[1-9]|10)$/.test(route) ||
        (route.startsWith("/releases/tags/") && tagPattern.test(route.slice("/releases/tags/".length))) ||
        (route.startsWith("/git/ref/tags/") && tagPattern.test(route.slice("/git/ref/tags/".length))) ||
        (route.startsWith("/git/tags/") && shaPattern.test(route.slice("/git/tags/".length)))) return "json";
  }
  throw new UpdateError("UPDATE_SOURCE", "下载地址不属于工作台 GitHub 发布仓库。");
}

function assetRedirect(location: string | undefined): URL {
  let url: URL;
  try { url = new URL(location ?? ""); }
  catch { throw new UpdateError("UPDATE_SOURCE", "GitHub 发布资产重定向无效。"); }
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash || !assetHosts.has(url.hostname))
    throw new UpdateError("UPDATE_SOURCE", "GitHub 发布资产跳转到不受信任的地址。");
  return url;
}

export async function githubBytes(url: string, maxBytes: number, signal?: AbortSignal, progress?: (bytes: number) => void, token?: string | null): Promise<Buffer> {
  const type = sourceType(url);
  const abort = AbortSignal.any([AbortSignal.timeout(180_000), ...(signal ? [signal] : [])]);
  const credential = token === undefined ? await githubReleaseToken(abort) : token ?? undefined;
  if (credential !== undefined && !validGitHubToken(credential)) throw new UpdateError("GITHUB_AUTH", "GitHub 访问凭据格式无效。");
  const headers = { "user-agent": "dsh-amr-test-work", "x-github-api-version": "2022-11-28",
    accept: type === "asset" ? "application/octet-stream" : "application/vnd.github+json",
    ...(credential ? { authorization: `Bearer ${credential}` } : {}) };
  const get = (destination: URL, fromApi: boolean): Promise<Buffer> => new Promise((resolve, reject) => {
    const req = https.request(destination, { ...githubTlsOptions(), headers: fromApi ? headers : undefined, signal: abort }, res => {
      const status = res.statusCode ?? 0;
      if (type === "asset" && fromApi && [302, 303, 307, 308].includes(status)) {
        res.destroy();
        try { resolve(get(assetRedirect(res.headers.location), false)); } catch (error) { reject(error); }
        return;
      }
      if (status !== 200) {
        res.destroy();
        reject(new UpdateError("GITHUB_READ", [401, 403, 404].includes(status)
          ? `无法读取工作台 GitHub Release 或对应资产（HTTP ${status}）。请确认已发布且 DSH 主机具有 ${WORKBENCH_REPOSITORY} 读取权限，可设置 GH_TOKEN / GITHUB_TOKEN 或登录 gh。`
          : `GitHub 发布读取失败（HTTP ${status}），请稍后重试。`));
        return;
      }
      if (Number(res.headers["content-length"]) > maxBytes) {
        res.destroy(); reject(new UpdateError("UPDATE_SIZE", "发布文件超过允许大小。")); return;
      }
      let size = 0;
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) { reject(new UpdateError("UPDATE_SIZE", "发布文件超过允许大小。")); res.destroy(); return; }
        chunks.push(chunk); progress?.(size);
      });
      res.once("end", () => resolve(Buffer.concat(chunks)));
      res.once("error", reject);
      res.once("aborted", () => reject(new UpdateError("UPDATE_DOWNLOAD", "发布文件下载中断，请重试。")));
    });
    req.once("error", reject);
    req.setTimeout(30_000, () => req.destroy(new Error("请求超时")));
    req.end();
  });
  try { return await get(new URL(url), true); }
  catch (error) {
    if (error instanceof UpdateError) throw error;
    if (abort.aborted) throw new UpdateError("UPDATE_DOWNLOAD", "GitHub 发布读取已取消或超时，请重试。");
    if (/CERT|SELF_SIGNED|VERIFY|ISSUER/.test((error as NodeJS.ErrnoException).code ?? ""))
      throw new UpdateError("UPDATE_CERTIFICATE", "GitHub HTTPS 证书校验失败，请检查 DSH 主机的受信任证书。");
    throw new UpdateError("UPDATE_NETWORK", "无法连接 GitHub，请检查网络、证书和仓库读取权限后重试。");
  }
}

/** Resolve the exact Git tag (including annotated tags), not a mutable target branch. */
export async function githubReleaseCommit(tag: string, read: (url: string, maxBytes: number) => Promise<Buffer>) {
  if (!tagPattern.test(tag)) throw new UpdateError("UPDATE_SOURCE", "发布标签不属于工作台。");
  const ref = JSON.parse((await read(`${RELEASE_API_URL}/git/ref/tags/${tag}`, 64 * 1024)).toString());
  let object = ref?.ref === `refs/tags/${tag}` ? ref.object : undefined;
  for (let depth = 0; depth < 5 && typeof object?.sha === "string" && shaPattern.test(object.sha); depth++) {
    if (object.type === "commit") return object.sha as string;
    if (object.type !== "tag") break;
    const tagObject = JSON.parse((await read(`${RELEASE_API_URL}/git/tags/${object.sha}`, 64 * 1024)).toString());
    object = tagObject?.sha === object.sha ? tagObject?.object : undefined;
  }
  throw new UpdateError("UPDATE_MANIFEST", "GitHub Release 标签没有指向有效的源码提交。");
}

export async function githubReleaseAssetByTag(tag: string, file: string, maxBytes: number, signal?: AbortSignal) {
  const token = (await githubReleaseToken(signal)) ?? null;
  const release = JSON.parse((await githubBytes(githubReleaseTagUrl(tag), 4 * 1024 * 1024, signal, undefined, token)).toString());
  const asset = release?.tag_name === tag && release.draft === false ? githubAssetId(release, file) : undefined;
  if (!asset) throw new UpdateError("GITHUB_READ", `GitHub Release ${tag} 尚无已发布资产 ${file}。`);
  return githubBytes(githubAssetUrl(asset), maxBytes, signal, undefined, token);
}
