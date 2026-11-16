import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { zipSync, type Zippable } from "fflate";
import { GITLAB_ORIGIN, WORKBENCH_PROJECT } from "../src/gitlab-client.js";
import { MAX_PACKAGE_BYTES, PLUGIN_NAME, RELEASE_MANIFEST, RELEASE_PREFIX, packageUrl, releaseManifest } from "../src/plugin-release.js";
import { hostPlatform } from "../src/host-platform.js";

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
  const origin = await run("git", ["remote", "get-url", "origin"]);
  if (!/iris\.hikvision\.com\.cn[:/]chenzhijie5\/amr-test-work(?:\.git)?$/.test(origin)) throw Error("当前仓库不是工作台发布仓库。");
  return run("git", ["rev-parse", "HEAD"]);
}

export async function ensureCastPortable() {
  const manifest = JSON.parse(await readFile(join(root, "src", "cast-portable-manifest.json"), "utf8"));
  const destination = join(root, ".runtime", "artifacts", "AmrMeetingCast.exe");
  const matches = (bytes: Buffer) => bytes.length === manifest.bytes && digest(bytes) === manifest.sha256;
  try { if (matches(await readFile(destination))) return; } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const url = new URL(manifest.url);
  if (manifest.fileName !== "AmrMeetingCast.exe" || url.origin !== GITLAB_ORIGIN || !url.pathname.startsWith(`/api/v4/projects/${WORKBENCH_PROJECT}/packages/generic/meeting-cast/`)) throw Error("投屏分发资源来源不正确。");
  const bytes = (await exec("glab", ["api", url.pathname.slice("/api/v4/".length)], { cwd: root, encoding: "buffer", maxBuffer: MAX_PACKAGE_BYTES + 1024, timeout: 180_000, windowsHide: true })).stdout;
  if (!matches(bytes)) throw Error("投屏分发资源与固定来源清单不一致，未生成发布包。");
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
  const targets: ("darwin-arm64" | "darwin-x64" | "win32-x64" | "win32-arm64")[] = ["win32-x64", "win32-arm64"];
  if (hostPlatform.mac) {
    const helpers = [];
    for (const arch of ["arm64", "x86_64"]) {
      const helper = join(output, "cloud-login-" + arch);
      await run("xcrun", ["swiftc", "native/CloudLogin.swift", "-target", arch + "-apple-macosx13.0", "-o", helper, "-framework", "Cocoa", "-framework", "WebKit"]);
      helpers.push(helper);
    }
    await run("xcrun", ["lipo", "-create", ...helpers, "-output", join(staging, "lib", "cloud-login")]);
    const archs = await run("xcrun", ["lipo", "-archs", join(staging, "lib", "cloud-login")]);
    if (!archs.includes("arm64") || !archs.includes("x86_64")) throw Error("macOS 登录组件未包含两种架构。");
    targets.push("darwin-arm64", "darwin-x64");
  } else {
    // A Windows build publishes Windows targets; it never advertises an unbuilt Mac helper.
    const { rm } = await import("node:fs/promises");
    await rm(join(staging, "lib", "cloud-login"), { force: true });
  }
  await writeFile(join(staging, "release.json"), JSON.stringify({ name: PLUGIN_NAME, version, commit }) + "\n");
  const bytes = await zipRuntime(staging);
  if (bytes.length > MAX_PACKAGE_BYTES) throw Error("发布包超过 100 MB，请检查构建内容。");
  const manifest = releaseManifest.parse({ schema: 1, name: PLUGIN_NAME, version, commit, targets, file: `${PLUGIN_NAME}-${version}.zip`, bytes: bytes.length, sha256: digest(bytes) });
  await writeFile(join(output, manifest.file), bytes, { mode: 0o600 });
  await writeFile(join(output, RELEASE_MANIFEST), JSON.stringify(manifest, null, 2) + "\n", { mode: 0o600 });
  console.log(JSON.stringify({ result: "prepared", directory: output, ...manifest }, null, 2));
}

async function api(endpoint: string, args: string[] = [], maxBuffer = 4 * 1024 * 1024) {
  return run("glab", ["api", endpoint, ...args], root, maxBuffer);
}
async function optionalRelease(tag: string) {
  try { return JSON.parse(await api(`projects/${WORKBENCH_PROJECT}/releases/${tag}`)); }
  catch (error) { if (/HTTP 404/.test(String((error as { stderr?: string }).stderr))) return undefined; throw error; }
}
async function publish() {
  const current = await cleanCommit(), pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  const directory = join(root, ".runtime", "plugin-releases", pkg.version);
  const manifest = releaseManifest.parse(JSON.parse(await readFile(join(directory, RELEASE_MANIFEST), "utf8")));
  if (manifest.commit !== current || manifest.version !== pkg.version) throw Error("发布包与当前提交不一致，请重新执行 release:prepare。");
  const archive = await readFile(join(directory, manifest.file));
  if (archive.length !== manifest.bytes || digest(archive) !== manifest.sha256) throw Error("本地发布包校验失败。");
  await run("git", ["fetch", "origin", "develop"]);
  await run("git", ["merge-base", "--is-ancestor", manifest.commit, "origin/develop"]);
  const tag = RELEASE_PREFIX + manifest.version, existing = await optionalRelease(tag);
  if (existing && existing.commit?.id !== manifest.commit) throw Error("该版本已发布其他提交，请增加版本号；已发布版本不覆盖。");
  for (const file of [manifest.file, RELEASE_MANIFEST]) {
    const endpoint = `projects/${WORKBENCH_PROJECT}/packages/generic/${PLUGIN_NAME}/${manifest.version}/${file}`;
    const local = await readFile(join(directory, file));
    let remote: Buffer | undefined;
    try { remote = (await exec("glab", ["api", endpoint], { cwd: root, encoding: "buffer", maxBuffer: MAX_PACKAGE_BYTES + 1024, timeout: 180_000 })).stdout; }
    catch (error) { if (!/HTTP 404/.test(String((error as { stderr?: string }).stderr))) throw error; }
    if (remote && digest(remote) !== digest(local)) throw Error("GitLab 中已存在不同内容的同版本文件，请增加版本号。");
    if (!remote) await api(endpoint, ["--method", "PUT", "--input", join(directory, file), "--header", "Content-Type: application/octet-stream"]);
    const verified = (await exec("glab", ["api", endpoint], { cwd: root, encoding: "buffer", maxBuffer: MAX_PACKAGE_BYTES + 1024, timeout: 180_000 })).stdout;
    if (!verified.equals(local)) throw Error("GitLab 发布文件回读校验失败，未创建 Release。");
  }
  if (!existing) {
    const body = { name: `AMR 工作台 ${manifest.version}`, tag_name: tag, ref: manifest.commit,
      description: `工作台 ${manifest.version}\n\n源码提交：${manifest.commit}\n\n支持：${manifest.targets.join("、")}。发布包包含运行依赖；工作台可检测并安装更新，重启 DSH 生效。\n\nSHA256：${manifest.sha256}`,
      assets: { links: [manifest.file, RELEASE_MANIFEST].map(file => ({ name: file, url: packageUrl(manifest.version, file), link_type: "package" })) } };
    const input = join(directory, "release-request.json");
    await writeFile(input, JSON.stringify(body), { mode: 0o600 });
    await api(`projects/${WORKBENCH_PROJECT}/releases`, ["--method", "POST", "--input", input, "--header", "Content-Type: application/json"]);
  }
  const release = await optionalRelease(tag);
  if (release?.commit?.id !== manifest.commit || !release.assets?.links?.some((link: { url: string }) => link.url === packageUrl(manifest.version, RELEASE_MANIFEST))) throw Error("Release 回读验收失败。");
  const result = { result: "published", version: manifest.version, commit: manifest.commit, sha256: manifest.sha256,
    url: `${GITLAB_ORIGIN}/chenzhijie5/amr-test-work/-/releases/${tag}` };
  await writeFile(join(directory, "published.json"), JSON.stringify(result, null, 2) + "\n", { mode: 0o600 });
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const action = process.argv[2];
  if (action === "prepare") await prepare();
  else if (action === "publish") await publish();
  else { console.log("用法：pnpm run release:prepare；合入 develop 后执行 pnpm run release:publish。"); process.exitCode = action === "--help" ? 0 : 1; }
}
