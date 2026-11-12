import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { request } from "node:https";
import { dirname, join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { getCACertificates } from "node:tls";
import * as yauzl from "yauzl";

// The existing release contains a macOS README placeholder, NOT a Mac executable.
// Pin its exact bytes and install only the verified Windows subtree.
export const CAST_PACKAGE = Object.freeze({
  version: "2.3.0",
  url: "https://iris.hikvision.com.cn/api/v4/projects/9123/packages/generic/wondercast-kit/2.3.0/wondercast-multiplatform-kit.zip",
  releaseUrl: "https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/v2.3.0-cast",
  sha256: "b505e1d6cf35638eb7ce277b9450f397ac03141e472184852d3a84077e2be76f",
  maxBytes: 80 * 1024 * 1024,
});
export class CastError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

export function castSupported(platform: string, arch: string) {
  return platform === "win32" && (arch === "x64" || arch === "ia32");
}

/** Never invokes an interactive login or stores/returns credentials to the client. */
export async function gitlabCredential(signal?: AbortSignal): Promise<Record<string, string>> {
  return new Promise(resolve => {
    const child = execFile("git", ["-c", "core.askPass=", "credential", "fill"], {
      timeout: 8000, maxBuffer: 16 * 1024, windowsHide: true, signal,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_ASKPASS: "", SSH_ASKPASS: "" },
    }, (error, stdout) => {
      if (error) return resolve({});
      const password = stdout.split(/\r?\n/).find(line => line.startsWith("password="))?.slice(9);
      resolve(password ? { "PRIVATE-TOKEN": password } : {});
    });
    child.stdin?.on("error", () => {});
    child.stdin?.end("protocol=https\nhost=iris.hikvision.com.cn\n\n");
  });
}

/** Fixed HTTPS origin, no redirects, trusted system CA + Node CA, bounded streaming. */
export async function downloadCastPackage(destination: string, signal?: AbortSignal): Promise<void> {
  return downloadVerifiedCastFile(CAST_PACKAGE, destination, signal);
}
export async function downloadVerifiedCastFile(release: {url:string;sha256:string;maxBytes:number}, destination: string, signal?: AbortSignal): Promise<void> {
  const source=new URL(release.url);
  if(source.origin!=="https://iris.hikvision.com.cn" || !/^[a-f0-9]{64}$/.test(release.sha256) || !Number.isSafeInteger(release.maxBytes) || release.maxBytes<=0 || release.maxBytes>80*1024*1024)
    throw new CastError("PACKAGE_SOURCE","投屏程序发布信息无效。");
  const abort = AbortSignal.any([AbortSignal.timeout(180_000), ...(signal ? [signal] : [])]);
  const headers = await gitlabCredential(abort);
  let ca: string[];
  try { ca = [...getCACertificates("default"), ...getCACertificates("system")]; }
  catch { throw new CastError("CERTIFICATE", "无法加载系统受信任证书，请检查 DSH 的 Node.js 版本和公司 CA 配置。"); }
  try {
    await new Promise<void>((resolve, reject) => {
      const req = request(release.url, {
        method: "GET", headers, ca, rejectUnauthorized: true, signal: abort,
      }, res => {
        if (res.statusCode !== 200) {
          res.destroy();
          const status = res.statusCode;
          reject(new CastError(status === 401 || status === 403 || status === 404 ? "GITLAB_AUTH" : "DOWNLOAD_FAILED",
            status === 401 || status === 403 || status === 404
              ? "GitLab 私有包需要读取权限。请先使用当前系统的 Git 凭据管理器登录公司 GitLab，再点击重试；无需复制令牌到工作台。"
              : `GitLab 下载失败（HTTP ${status}），请稍后重试。`));
          return;
        }
        const length = Number(res.headers["content-length"]);
        if (length > release.maxBytes) {
          res.destroy(); reject(new CastError("PACKAGE_SIZE", "投屏组件包超过允许大小。")); return;
        }
        const hash = createHash("sha256");
        let size = 0;
        const verify = new Transform({ transform(chunk: Buffer, _encoding, cb) {
          size += chunk.length;
          if (size > release.maxBytes) return cb(new CastError("PACKAGE_SIZE", "投屏组件包超过允许大小。"));
          hash.update(chunk); cb(null, chunk);
        } });
        void pipeline(res, verify, createWriteStream(destination, { flags: "wx", mode: 0o600 }), { signal: abort })
          .then(() => {
            if (!size || hash.digest("hex") !== release.sha256)
              throw new CastError("CHECKSUM", "投屏组件校验失败，未安装。请稍后重新下载或联系管理员核实发布包。");
          }).then(resolve, reject);
      });
      req.on("error", reject);
      req.setTimeout(30_000, () => req.destroy(new Error("下载连接超时")));
      req.end();
    });
  } catch (error) {
    if (error instanceof CastError) throw error;
    if (abort.aborted) throw new CastError("DOWNLOAD_CANCELLED", "投屏组件下载已取消或超时，请重试。");
    const code = (error as NodeJS.ErrnoException).code ?? "";
    if (/CERT|SELF_SIGNED|VERIFY|ISSUER/.test(code))
      throw new CastError("CERTIFICATE", "GitLab HTTPS 证书校验失败，请检查系统是否信任公司 CA；不会绕过证书校验。");
    throw new CastError("DOWNLOAD_FAILED", "无法下载投屏组件，请检查公司网络和 GitLab 访问权限后重试。");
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
