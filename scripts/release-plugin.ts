import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { zipSync, type Zippable } from "fflate";
import { githubAssetId, githubAssetUrl, githubBytes, githubReleaseAssetByTag, githubReleaseCommit, githubReleaseToken,
  RELEASE_API_URL, RELEASE_REPOSITORY_URL, WORKBENCH_REPOSITORY } from "../src/github-release-client.js";
import { MAX_PACKAGE_BYTES, PLUGIN_NAME, RELEASE_MANIFEST, RELEASE_PREFIX, pluginArchiveName, releaseManifest } from "../src/plugin-release.js";
import { hostPlatform } from "../src/host-platform.js";
import { RELEASE_UPLOAD_BYTES_PER_SECOND, publishReleaseFiles } from "./release-upload.js";

const exec = promisify(execFile);
const root = resolve(import.meta.dirname, "..");
const run = async (command: string, args: string[], cwd = root, maxBuffer = 4 * 1024 * 1024) => {
  // npm.cmd cannot be spawned directly on Windows. Use the official Node entry.
  if (hostPlatform.windows && command === "npm") {
    const candidates = [process.env.npm_execpath, ...[dirname(process.execPath), ...(process.env.PATH ?? process.env.Path ?? "").split(";")]
      .filter(Boolean).map(dir => join(dir.replace(/^"(.*)"$/, "$1"), "node_modules", "npm", "bin", "npm-cli.js"))];
    let cli: string | undefined;
    for (const candidate of candidates) {
      if (candidate && basename(candidate) === "npm-cli.js" && (await lstat(candidate).catch(() => undefined))?.isFile()) { cli = candidate; break; }
    }
    if (!cli) throw Error("未找到 npm 的 Node 入口，请安装 Node.js 后重试。");
    args = [cli, ...args]; command = process.execPath;
  }
  return (await exec(command, args, { cwd, maxBuffer, timeout: 300_000, windowsHide: true })).stdout.trim();
};
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export async function zipRuntime(directory: string) {
  const files: Zippable = {};
  async function walk(dir: string) {
    for (const name of (await readdir(dir)).sort()) {
      if (name === ".bin") continue;
      const file = join(dir, name), info = await lstat(file);
      if (info.isSymbolicLink()) throw Error("发布包包含符号链接：" + relative(directory, file));
      if (info.isDirectory()) await walk(file);
      else if (info.isFile()) files[relative(directory, file).split("\\").join("/")] = [new Uint8Array(await readFile(file)), { os: 3, attrs: (0o100000 | (info.mode & 0o111 ? 0o755 : 0o644)) << 16 }];
    }
  }
  await walk(directory);
  return Buffer.from(zipSync(files, { level: 6 }));
}

async function cleanCommit() {
  if (await run("git", ["status", "--porcelain"])) throw Error("请先提交本次发布改动，再生成发布包。");
  const origin = (await run("git", ["remote", "get-url", "origin"])).replace(/\.git$/, "").toLowerCase();
  if (![RELEASE_REPOSITORY_URL, `git@github.com:${WORKBENCH_REPOSITORY}`, `ssh://git@github.com/${WORKBENCH_REPOSITORY}`]
    .some(expected => expected.toLowerCase() === origin)) throw Error("当前 origin 不是工作台 GitHub 发布仓库。");
  return run("git", ["rev-parse", "HEAD"]);
}

export async function ensureCastPortable() {
  const manifest = JSON.parse(await readFile(join(root, "src", "cast-portable-manifest.json"), "utf8"));
  const destination = join(root, ".runtime", "artifacts", "AmrMeetingCast.exe");
  const matches = (bytes: Buffer) => bytes.length === manifest.bytes && digest(bytes) === manifest.sha256;
  try { if (matches(await readFile(destination))) return; } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  if (manifest.fileName !== "AmrMeetingCast.exe" || manifest.tag !== `meeting-cast-v${manifest.version}` ||
      !Number.isSafeInteger(manifest.bytes) || manifest.bytes <= 0 || manifest.bytes > MAX_PACKAGE_BYTES || !/^[a-f0-9]{64}$/.test(manifest.sha256))
    throw Error("投屏分发资源来源不正确。");
  const bytes = await githubReleaseAssetByTag(manifest.tag, manifest.fileName, manifest.bytes);
  if (!matches(bytes)) throw Error("GitHub 投屏分发资产与固定来源清单不一致，未生成发布包。");
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, bytes, { mode: 0o600 });
}

async function prepare() {
  const commit = await cleanCommit(), pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  const version = releaseManifest.shape.version.parse(pkg.version);
  console.log("正在校验随包分发的 Windows 投屏程序…");
  await ensureCastPortable();
  console.log("正在运行发布检查与构建…");
  await run("npm", ["test"]);
  await run("npm", ["run", "build"]);
  await run(hostPlatform.windows ? "python" : "python3", ["tests/portal_copy.py"]);
  if (await cleanCommit() !== commit) throw Error("源码在构建期间发生变化，请重新生成发布包。");
  const output = join(root, ".runtime", "plugin-releases", version);
  await mkdir(output, { recursive: true, mode: 0o700 });
  const staging = await mkdtemp(join(output, "runtime-"));
  const pack = JSON.parse(await run("npm", ["pack", "--dry-run", "--ignore-scripts", "--json"]));
  for (const { path } of pack[0].files) {
    const source = join(root, path), target = join(staging, path);
    await mkdir(dirname(target), { recursive: true });
    await cp(source, target);
  }
  await cp(join(root, "package-lock.json"), join(staging, "package-lock.json"));
  await run("npm", ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"], staging);
  const targets = ["win32-x64", "win32-arm64", "darwin-arm64", "darwin-x64"];
  await writeFile(join(staging, "release.json"), JSON.stringify({ name: PLUGIN_NAME, version, commit }) + "\n");
  const bytes = await zipRuntime(staging);
  if (bytes.length > MAX_PACKAGE_BYTES) throw Error("发布包超过 100 MB，请检查构建内容。");
  const manifest = releaseManifest.parse({ schema: 1, name: PLUGIN_NAME, version, commit, targets, file: pluginArchiveName(version), bytes: bytes.length, sha256: digest(bytes) });
  await writeFile(join(output, manifest.file), bytes, { mode: 0o600 });
  await writeFile(join(output, RELEASE_MANIFEST), JSON.stringify(manifest, null, 2) + "\n", { mode: 0o600 });
  console.log(JSON.stringify({ result: "prepared", directory: output, ...manifest }, null, 2));
}

type GitHubRelease = { id: number; tag_name: string; target_commitish: string; draft: boolean; prerelease: boolean };
async function api(endpoint: string, args: string[] = []) {
  return run("gh", ["api", "--hostname", "github.com", "--header", "X-GitHub-Api-Version: 2022-11-28",
    `repos/${WORKBENCH_REPOSITORY}/${endpoint}`, ...args]);
}
async function existingRelease(tag: string): Promise<GitHubRelease | undefined> {
  let found: GitHubRelease | undefined;
  for (let page = 1; page <= 10; page++) {
    const releases: GitHubRelease[] = JSON.parse(await api(`releases?per_page=100&page=${page}`));
    if (!Array.isArray(releases)) throw Error("GitHub 未返回有效的发布列表。");
    for (const release of releases) if (release.tag_name === tag) {
      if (found) throw Error("GitHub 存在同名 Release，请先核对远端状态。");
      found = release;
    }
    if (releases.length < 100) return found;
  }
  throw Error("GitHub Release 列表超过验证范围，未修改远端。");
}
async function existingTagCommit(tag: string) {
  const absent = new Error("missing tag");
  try {
    return await githubReleaseCommit(tag, async url => {
      const endpoint = url.slice(RELEASE_API_URL.length + 1);
      try { return Buffer.from(await api(endpoint)); }
      catch (error) {
        if (endpoint.startsWith("git/ref/tags/") && /HTTP 404/.test(String((error as { stderr?: string }).stderr))) throw absent;
        throw error;
      }
    });
  } catch (error) { if (error !== absent) throw error; }
}
async function readRelease(id: number) {
  if (!Number.isSafeInteger(id) || id <= 0) throw Error("GitHub Release ID 无效。");
  return JSON.parse(await api(`releases/${id}`));
}
async function publish() {
  const current = await cleanCommit(), pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  const directory = join(root, ".runtime", "plugin-releases", pkg.version);
  const manifest = releaseManifest.parse(JSON.parse(await readFile(join(directory, RELEASE_MANIFEST), "utf8")));
  if (manifest.commit !== current || manifest.version !== pkg.version) throw Error("发布包与当前提交不一致，请重新执行 release:prepare。");
  const archive = await readFile(join(directory, manifest.file));
  if (archive.length !== manifest.bytes || digest(archive) !== manifest.sha256) throw Error("本地发布包校验失败。");
  if (manifest.file !== pluginArchiveName(manifest.version)) throw Error("发布文件名与版本不一致。");
  await run("git", ["fetch", "--no-tags", "origin", "refs/heads/develop"]);
  await run("git", ["merge-base", "--is-ancestor", manifest.commit, "FETCH_HEAD"]);
  const tag = RELEASE_PREFIX + manifest.version, token = await githubReleaseToken();
  if (!token) throw Error("缺少发布凭据，请登录 GitHub CLI 或设置 GH_TOKEN / GITHUB_TOKEN。");
  let release = await existingRelease(tag);
  const tagCommit = await existingTagCommit(tag);
  if ((tagCommit && tagCommit !== manifest.commit) || (release && !release.draft && tagCommit !== manifest.commit) ||
      (release?.draft && release.target_commitish !== manifest.commit) || release?.prerelease)
    throw Error("GitHub 上的同名标签或 Release 指向其他提交或为预发布，未修改远端。");
  if (!release) {
    const body = { name: `AMR 工作台 ${manifest.version}`, tag_name: tag, target_commitish: manifest.commit, draft: true, prerelease: false,
      body: `工作台 ${manifest.version}\n\n源码提交：${manifest.commit}\n\n支持：${manifest.targets.join("、")}。发布包包含运行依赖；工作台可检测并安装更新，重启 DSH 生效。\n\nSHA256：${manifest.sha256}` };
    const input = join(directory, "release-request.json");
    await writeFile(input, JSON.stringify(body), { mode: 0o600 });
    release = JSON.parse(await api("releases", ["--method", "POST", "--input", input]));
  }
  if (!release || !Number.isSafeInteger(release.id) || release.id <= 0 || release.tag_name !== tag || typeof release.draft !== "boolean" ||
      (release.draft && release.target_commitish !== manifest.commit) || release.prerelease !== false) throw Error("GitHub Release 标识无效。");
  const { id, draft: wasDraft } = release;
  console.log(`发布上传限速：${RELEASE_UPLOAD_BYTES_PER_SECOND * 8 / 1000} kbit/s（${RELEASE_UPLOAD_BYTES_PER_SECOND} 字节/秒）`);
  const assetIds = new Map<string, number>();
  const sameRelease = (value: GitHubRelease | undefined, draft: boolean) => value?.id === id && value.tag_name === tag &&
    value.draft === draft && value.prerelease === false && (!draft || value.target_commitish === manifest.commit);
  const sameAssets = (value: unknown) => [RELEASE_MANIFEST, manifest.file].every(file =>
    assetIds.has(file) && githubAssetId(value, file) === assetIds.get(file));
  const readAsset = async (file: string) => {
    const currentRelease = await readRelease(id);
    if (!sameRelease(currentRelease, wasDraft)) throw Error("GitHub Release 在上传期间变化。");
    const asset = githubAssetId(currentRelease, file);
    if (assetIds.has(file) && assetIds.get(file) !== asset) throw Error("GitHub Release 资产在上传期间变化。");
    if (!asset) return;
    const bytes = await githubBytes(githubAssetUrl(asset), file === RELEASE_MANIFEST ? 64 * 1024 : MAX_PACKAGE_BYTES, undefined, undefined, token);
    assetIds.set(file, asset);
    return bytes;
  };
  await publishReleaseFiles(directory, manifest, release, readAsset, token);
  if (wasDraft) {
    const draft = await readRelease(id), latestTag = await existingTagCommit(tag);
    if (!sameRelease(draft, true) || !sameAssets(draft) || (latestTag && latestTag !== manifest.commit))
      throw Error("GitHub Release 草稿、标签或资产在发布前变化，已停止。");
    await api(`releases/${id}`, ["--method", "PATCH", "--field", "draft=false"]);
  }
  const published = await readRelease(id), resolved = await existingTagCommit(tag);
  if (!sameRelease(published, false) || !sameAssets(published) || resolved !== manifest.commit) throw Error("GitHub Release 回读验收失败。");
  const result = { result: "published", version: manifest.version, commit: manifest.commit, sha256: manifest.sha256,
    uploadLimitBytesPerSecond: RELEASE_UPLOAD_BYTES_PER_SECOND,
    url: `${RELEASE_REPOSITORY_URL}/releases/tag/${tag}` };
  await writeFile(join(directory, "published.json"), JSON.stringify(result, null, 2) + "\n", { mode: 0o600 });
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const action = process.argv[2];
  if (action === "prepare") await prepare();
  else if (action === "publish") await publish();
  else { console.log("用法：pnpm run release:prepare；合入 develop 后执行 pnpm run release:publish。"); process.exitCode = action === "--help" ? 0 : 1; }
}
