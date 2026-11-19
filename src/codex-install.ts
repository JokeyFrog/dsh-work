import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

const run = promisify(execFile);
export const codexInstallVersion = "0.169.0";
// SHA-512 of the official @openai/codex platform distributions for this tested CLI.
const packages: Record<string, [string, string]> = {
  "darwin-arm64": ["aarch64-apple-darwin", "5WsWFBbVP78D+6FvNo1MMVxLPZdmcoQlqVJFrF4qx/TmvneLnMQKtLyXkUo54XOTDfoYKpNouTJ/F7gTVA8FnQ=="],
  "darwin-x64": ["x86_64-apple-darwin", "K1FKSsSLl9v3z5TeagBQXyQRDBIGB5Jncy5dxsRxwT3aaTqN3AI8VrCfoxBxKMOOU9O2QX1vg7WkBwNVth/s9A=="],
  "win32-arm64": ["aarch64-pc-windows-msvc", "nTN9SpkacGohq60+I80R3t0R8Mhbnlt3OVYNahgAv1Gu77KFwhPc0vz9Ou/DAGDtYhKVWA/jiYXJXnlzkwb/JA=="],
  "win32-x64": ["x86_64-pc-windows-msvc", "nC+McFU8xRNL9tk3IhxcKdhcyOElwF/HhPO+gzSQCY7yjh3XdzSajX+MYWcHUVHWRHajfwn3/WgJYJK2wS+XWg=="],
};
export function supportsCodexInstall(platform: string, arch: string) { return Object.hasOwn(packages, platform + "-" + arch); }

export async function installCodex(root: string, platform: string, arch: string, override?: string) {
  const tag = platform + "-" + arch, pkg = packages[tag];
  if (!pkg) throw Error("此主机系统或处理器暂不支持自动安装 Codex CLI");
  await mkdir(root, { recursive: true, mode: 0o700 });
  const stage = await mkdtemp(join(root, ".codex-install-"));
  try {
    const archive = join(stage, "codex.tgz"), hash = createHash("sha512");
    const url = "https://registry.npmjs.org/@openai/codex/-/codex-" + codexInstallVersion + "-" + tag + ".tgz";
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(600_000) })
      .catch(() => { throw Error("无法连接 Codex CLI 官方下载源，请检查主机网络后重试"); });
    if (!response.ok || !response.body) throw Error("Codex CLI 安装包下载失败（HTTP " + response.status + "）");
    await pipeline(response.body, async function* (chunks) {
      for await (const chunk of chunks) { hash.update(chunk); yield chunk; }
    }, createWriteStream(archive, { mode: 0o600 })).catch(() => { throw Error("Codex CLI 安装包下载未完成，请检查网络和磁盘空间后重试"); });
    if (hash.digest("base64") !== pkg[1]) throw Error("Codex CLI 安装包校验失败，请重新安装");
    const tar = platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "/usr/bin/tar";
    const member = "package/vendor/" + pkg[0];
    await run(tar, ["-xzf", archive, "-C", stage, member], { windowsHide: true, timeout: 180_000 })
      .catch(() => { throw Error("系统 tar 无法解包 Codex CLI，请检查系统解包工具和磁盘空间"); });
    const directory = "codex-cli-" + randomUUID(), destination = join(root, directory);
    const pointer = join(stage, "active.json");
    await writeFile(pointer, JSON.stringify({ directory, override }), { mode: 0o600 });
    await rename(join(stage, member), destination);
    try {
      const executable = join(destination, "bin", platform === "win32" ? "codex.exe" : "codex");
      const { stdout } = await run(executable, ["--version"], { windowsHide: true, timeout: 15_000 });
      if (stdout.trim() !== "codex-cli " + codexInstallVersion) throw Error("Codex CLI 安装后的版本检查失败");
      await rename(pointer, join(root, "codex-cli-active.json"));
    } catch (error) {
      await rm(destination, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      throw error;
    }
  } finally { await rm(stage, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
}
