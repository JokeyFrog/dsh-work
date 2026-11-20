import { createReadStream } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import https from "node:https";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout as delay } from "node:timers/promises";
import { join } from "node:path";
import { WORKBENCH_REPOSITORY, githubTlsOptions, validGitHubToken } from "../src/github-release-client.js";
import { MAX_PACKAGE_BYTES, PLUGIN_NAME, pluginArchiveName, RELEASE_MANIFEST, type PluginRelease } from "../src/plugin-release.js";

export const RELEASE_UPLOAD_BYTES_PER_SECOND = 1_000_000; // 8000 kbit/s, decimal units.

async function* uploadBody(file: string, signal: AbortSignal) {
  let nextChunkAt = performance.now();
  for await (const chunk of createReadStream(file, { highWaterMark: 64 * 1024, signal })) {
    // Pace before releasing bytes, including the first chunk; backpressure never earns a burst.
    nextChunkAt = Math.max(nextChunkAt, performance.now()) + chunk.length / RELEASE_UPLOAD_BYTES_PER_SECOND * 1000;
    const wait = Math.ceil(nextChunkAt - performance.now());
    if (wait > 0) await delay(wait, undefined, { signal });
    signal.throwIfAborted();
    yield chunk;
  }
}

const uploadRoot = `https://uploads.github.com/repos/${WORKBENCH_REPOSITORY}/releases`;
export function releaseUploadUrl(id: number, name: string) {
  if (!Number.isSafeInteger(id) || id <= 0 || (name !== RELEASE_MANIFEST && !new RegExp(`^${PLUGIN_NAME}-\\d+\\.\\d+\\.\\d+\\.zip$`).test(name)))
    throw Error("发布上传地址不属于工作台发布包。");
  return `${uploadRoot}/${id}/assets?name=${name}`;
}

/** Fixed-rate upload to a GitHub release owned by the workbench repository. */
export async function uploadReleaseFile(file: string, url: string, token: string) {
  const source = new URL(url);
  if (url !== releaseUploadUrl(Number(source.pathname.split("/").at(-2)), source.searchParams.get("name") ?? ""))
    throw Error("发布上传地址不属于工作台发布包。");
  const info = await lstat(file);
  if (!info.isFile() || !info.size || info.size > MAX_PACKAGE_BYTES) throw Error("发布上传文件无效或超过大小限制。");
  if (!validGitHubToken(token)) throw Error("发布上传缺少有效的 GitHub 凭据。");
  const lifetime = new AbortController();
  const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(300_000)]);
  let responseFailure: Error | undefined;
  try {
    const req = https.request(url, { ...githubTlsOptions(), method: "POST", signal,
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28",
        "user-agent": "dsh-amr-test-work", "content-type": "application/octet-stream", "content-length": info.size } });
    req.setTimeout(30_000, () => req.destroy(Error("发布上传连接超时。")));
    const response = new Promise<void>((resolve, reject) => {
      req.once("error", reject);
      req.once("response", res => {
        if (res.statusCode !== 201) {
          responseFailure = Error(`GitHub 发布上传失败（HTTP ${res.statusCode ?? 0}）。`);
          res.resume(); reject(responseFailure); return;
        }
        let bytes = 0;
        res.on("data", (chunk: Buffer) => { if ((bytes += chunk.length) > 64 * 1024) res.destroy(Error("发布上传响应超过大小限制。")); });
        res.once("end", resolve); res.once("error", reject);
        res.once("aborted", () => reject(Error("发布上传响应中断。")));
      });
    });
    await Promise.all([response, pipeline(Readable.from(uploadBody(file, signal)), req, { signal })]);
  } catch {
    throw responseFailure ?? Error("限速发布上传未完成，请保留制品并核对 GitHub Release 草稿和资产后重试。");
  } finally { lifetime.abort(); }
}

/** Both package artifacts share the mandatory limiter and byte-for-byte retry checks. */
export async function publishReleaseFiles(directory: string, manifest: Pick<PluginRelease, "version" | "file">,
  release: { id: number; draft: boolean }, readRemote: (file: string) => Promise<Buffer | undefined>, token: string) {
  if (manifest.file !== pluginArchiveName(manifest.version)) throw Error("发布文件名与版本不一致。");
  for (const file of [manifest.file, RELEASE_MANIFEST]) {
    const local = await readFile(join(directory, file));
    const remote = await readRemote(file);
    if (remote && !remote.equals(local)) throw Error("GitHub 中已存在不同内容的同版本文件，请增加版本号。");
    if (remote) continue;
    if (!release.draft) throw Error("已发布的 GitHub Release 缺少附件，不修改已发布版本。");
    await uploadReleaseFile(join(directory, file), releaseUploadUrl(release.id, file), token);
    const verified = await readRemote(file);
    if (!verified?.equals(local)) throw Error("GitHub 发布文件回读校验失败，Release 草稿未发布。");
  }
}
