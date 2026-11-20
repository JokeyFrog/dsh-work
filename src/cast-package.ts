import { platformInfo } from "./platform.js";
import { githubReleaseAssetByTag, RELEASE_REPOSITORY_URL, UpdateError } from "./github-release-client.js";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import * as yauzl from "yauzl";

// Pin the original component bytes and install only their verified Windows subtree.
const tag = "v2.3.0-cast";
const fileName = "wondercast-multiplatform-kit.zip";
export const CAST_PACKAGE = Object.freeze({
  version: "2.3.0", tag, fileName,
  url: `${RELEASE_REPOSITORY_URL}/releases/download/${tag}/${fileName}`,
  releaseUrl: `${RELEASE_REPOSITORY_URL}/releases/tag/${tag}`,
  sha256: "b505e1d6cf35638eb7ce277b9450f397ac03141e472184852d3a84077e2be76f",
  maxBytes: 80 * 1024 * 1024,
});
export class CastError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

export function castSupported(platform: string, arch: string) {
  return platformInfo(platform, arch).cast;
}

/** Verify the pinned cast asset before writing its owned temporary file. */
export async function downloadCastPackage(destination: string, signal?: AbortSignal): Promise<void> {
  return downloadVerifiedCastFile(CAST_PACKAGE, destination, signal);
}
export async function downloadVerifiedCastFile(release: { tag: string; fileName: string; sha256: string; maxBytes: number }, destination: string, signal?: AbortSignal): Promise<void> {
  if (!((release.tag === tag && release.fileName === fileName) ||
      (/^meeting-cast-v[0-9][0-9.a-z-]*$/.test(release.tag) && release.fileName === "AmrMeetingCast.exe")) ||
      !/^[a-f0-9]{64}$/.test(release.sha256) || !Number.isSafeInteger(release.maxBytes) || release.maxBytes <= 0 || release.maxBytes > 80 * 1024 * 1024)
    throw new CastError("PACKAGE_SOURCE", "投屏程序发布信息无效。");
  try {
    const bytes = await githubReleaseAssetByTag(release.tag, release.fileName, release.maxBytes, signal);
    if (!bytes.length || createHash("sha256").update(bytes).digest("hex") !== release.sha256)
      throw new CastError("CHECKSUM", "投屏组件校验失败，未安装。请稍后重新下载或联系管理员核实发布包。");
    await writeFile(destination, bytes, { flag: "wx", mode: 0o600, signal });
  } catch (error) {
    if (error instanceof CastError) throw error;
    if (signal?.aborted) throw new CastError("DOWNLOAD_CANCELLED", "投屏组件下载已取消，请重试。");
    if (error instanceof UpdateError) {
      const codes: Record<string, string> = { GITHUB_READ: "GITHUB_AUTH", GITHUB_AUTH: "GITHUB_AUTH", UPDATE_SIZE: "PACKAGE_SIZE",
        UPDATE_CERTIFICATE: "CERTIFICATE", UPDATE_SOURCE: "PACKAGE_SOURCE" };
      throw new CastError(codes[error.code] ?? "DOWNLOAD_FAILED", error.message);
    }
    throw new CastError("DOWNLOAD_FAILED", "无法下载或保存投屏组件，请检查 GitHub 访问权限和本地目录后重试。");
  }
}

function zipOpen(path: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => yauzl.open(path, {
    lazyEntries: true, autoClose: false, validateEntrySizes: true, strictFileNames: true,
  }, (error, zip) => error || !zip ? reject(error ?? new Error("无效 ZIP")) : resolve(zip)));
}
function entryStream(zip: yauzl.ZipFile, entry: yauzl.Entry) {
  return new Promise<import("node:stream").Readable>((resolve, reject) =>
    zip.openReadStream(entry, (error, stream) => error || !stream ? reject(error ?? new Error("无法读取 ZIP")) : resolve(stream)));
}

/** Validate ALL paths/types/sizes, extract only Windows files into a new private staging directory. */
export async function extractCastZip(zipPath: string, staging: string, signal?: AbortSignal): Promise<void> {
  const zip = await zipOpen(zipPath);
  const seen = new Set<string>();
  let total = 0, count = 0, executable = false;
  try {
    await new Promise<void>((resolve, reject) => {
      zip.on("error", reject);
      zip.on("end", () => executable ? resolve() : reject(new CastError("PACKAGE_CONTENT", "发布包缺少 Windows 投屏程序。")));
      zip.on("entry", (entry: yauzl.Entry) => {
        void (async () => {
          signal?.throwIfAborted();
          // bsdtar ZIP uses ./ prefix and a ./ root entry.
          const raw = entry.fileName;
          const name = raw.startsWith("./") ? raw.slice(2) : raw;
          if (!name && raw === "./") { zip.readEntry(); return; }
          const parts = name.replace(/\/$/, "").split("/");
          const type = (entry.externalFileAttributes >>> 16) & 0xf000;
          if (!name || name.includes("\\") || parts.some(p => !p || p === "." || p === ".." || /[:\x00-\x1f]/.test(p) || /[. ]$/.test(p) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p)) ||
              (type !== 0 && type !== 0x8000 && type !== 0x4000) || entry.generalPurposeBitFlag & 1)
            throw new CastError("PACKAGE_PATH", "投屏包包含不安全的路径、链接或加密条目，未安装。");
          const key = name.replace(/\/$/, "").toLowerCase();
          if (seen.has(key)) throw new CastError("PACKAGE_PATH", "投屏包包含重复路径。");
          seen.add(key);
          total += entry.uncompressedSize;
          if (++count > 5000 || total > 400 * 1024 * 1024 || entry.uncompressedSize > 100 * 1024 * 1024)
            throw new CastError("PACKAGE_SIZE", "投屏包解压大小超过限制。");
          const prefix = "win32/HikWonderCast/";
          if (name.startsWith(prefix) && name.length > prefix.length) {
            const relative = name.slice(prefix.length);
            const target = join(staging, relative);
            if (name.endsWith("/")) await mkdir(target, { recursive: true, mode: 0o700 });
            else {
              await mkdir(dirname(target), { recursive: true, mode: 0o700 });
              await pipeline(await entryStream(zip, entry), createWriteStream(target, { flags: "wx", mode: 0o600 }), { signal });
              if (relative === "HikWonderCast.exe") executable = true;
            }
          }
          zip.readEntry();
        })().catch(reject);
      });
      zip.readEntry();
    });
    // Reject a README renamed to an EXE, or an unsupported PE image.
    const exe = await readFile(join(staging, "HikWonderCast.exe"));
    const offset = exe.length >= 64 && exe.toString("ascii", 0, 2) === "MZ" ? exe.readUInt32LE(0x3c) : -1;
    if (offset < 0 || offset + 6 > exe.length || exe.readUInt32LE(offset) !== 0x4550 || ![0x14c, 0x8664].includes(exe.readUInt16LE(offset + 4)))
      throw new CastError("PACKAGE_CONTENT", "投屏程序不是有效的 Windows PE 文件。");
    for (const name of ["Qt5Core.dll", "Qt5Gui.dll", "Qt5Widgets.dll", "platforms/qwindows.dll"])
      if (!(await stat(join(staging, name))).isFile()) throw new CastError("PACKAGE_CONTENT", "发布包缺少必要的投屏运行依赖。");
  } finally { zip.close(); }
}

export function castInstallDir(root: string) { return join(root, "components", "wondercast", "2.3.0-win32"); }

/** Staging is under user data, never the (potentially read-only) plugin directory. */
export async function installCastPackage(root: string, signal?: AbortSignal): Promise<void> {
  const target = castInstallDir(root);
  const parent = dirname(target);
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const temporary = await mkdtemp(join(parent, ".install-"));
  let keepRecoveryCopy = false;
  try {
    const zip = join(temporary, "package.zip");
    await downloadCastPackage(zip, signal);
    const staging = join(temporary, "payload");
    await mkdir(staging, { mode: 0o700 });
    await extractCastZip(zip, staging, signal);
    signal?.throwIfAborted();
    await writeFile(join(staging, "installed.json"), JSON.stringify({ version: CAST_PACKAGE.version, sha256: CAST_PACKAGE.sha256 }), { mode: 0o600 });
    // A previous complete install is never destroyed by an interrupted download.
    // Rename old/incomplete data aside, publish atomically, then remove only that backup.
    const backup = join(temporary, "previous");
    let previous = false;
    try { await rename(target, backup); previous = true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    try { await rename(staging, target); }
    catch (error) {
      if (previous) {
        try { await rename(backup, target); }
        catch {
          keepRecoveryCopy = true;
          throw new CastError("INSTALL_RECOVERY", "安装未完成，旧组件恢复副本已保留在投屏数据目录，请联系管理员核对；不会删除旧组件数据。");
        }
      }
      throw error;
    }
  } finally {
    // Exact mkdtemp child we created; never touches unrelated application data.
    if (!keepRecoveryCopy) await rm(temporary, { recursive: true, force: true });
  }
}

export async function verifyCastZipChecksum(path: string): Promise<boolean> {
  const hash = createHash("sha256");
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    bytes += chunk.length;
    if (bytes > CAST_PACKAGE.maxBytes) return false;
    hash.update(chunk);
  }
  return bytes > 0 && hash.digest("hex") === CAST_PACKAGE.sha256;
}
