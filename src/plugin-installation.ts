import { lstat, mkdir, open, readFile, realpath, rename, symlink, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { hostPlatform } from "./host-platform.js";
import { PLUGIN_NAME } from "./plugin-release.js";
import { UpdateError } from "./github-release-client.js";

const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

/** Parse a profile manifest; a leading UTF-8 BOM is tolerated because the switch writes a BOM-free manifest. */
export function parseProfileManifest(original: Buffer) {
  const bom = original.length >= 3 && original.subarray(0, 3).equals(BOM);
  let pkg: any;
  try {
    pkg = JSON.parse((bom ? original.subarray(3) : original).toString("utf8"));
  } catch {
    throw new UpdateError("UPDATE_INSTALLATION", bom
      ? "DSH profile package.json 含 UTF-8 BOM 且不是合法 JSON，请核对备份后修复。"
      : "DSH profile package.json 不是合法 JSON，请核对备份后修复。");
  }
  if (pkg === null || typeof pkg !== "object" || Array.isArray(pkg))
    throw new UpdateError("UPDATE_INSTALLATION", "DSH profile package.json 必须是 JSON 对象，请核对备份后修复。");
  return pkg;
}

export async function switchPlugin(profile: string, currentRoot: string, nextRoot: string, backup: string, record?: () => Promise<void>) {
  const link = join(profile, "node_modules", PLUGIN_NAME), manifest = join(profile, "package.json");
  if (!(await lstat(link)).isSymbolicLink() || await realpath(link) !== await realpath(currentRoot))
    throw new UpdateError("UPDATE_INSTALLATION", "插件安装位置已变化，请重启 DSH 后重新检查更新。");
  const original = await readFile(manifest);
  await mkdir(backup, { recursive: true, mode: 0o700 });
  await writeFile(join(backup, "package.json"), original, { mode: 0o600, flag: "wx" });
  const pkg = parseProfileManifest(original);
  if (!pkg.dsh?.profile?.bundles?.includes(PLUGIN_NAME) || !pkg.dependencies?.[PLUGIN_NAME])
    throw new UpdateError("UPDATE_INSTALLATION", "未识别到当前插件安装，请先按项目说明安装工作台。");
  await writeFile(join(backup, "installation.json"), JSON.stringify({ profile, previous: await realpath(link), next: nextRoot }), { mode: 0o600, flag: "wx" });
  const id = randomUUID(), temporary = link + ".new-" + id, previous = link + ".previous-" + id, nextManifest = manifest + ".new-" + id;
  const target = await realpath(nextRoot);
  pkg.dependencies[PLUGIN_NAME] = "link:" + target;
  await symlink(target, temporary, hostPlatform.directoryLink);
  await writeFile(nextManifest, JSON.stringify(pkg, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  let moved = false, activated = false, manifestChanged = false;
  try {
    // Check again after staging; another profile operation must not be overwritten.
    if (!(await readFile(manifest)).equals(original) || await realpath(link) !== await realpath(currentRoot))
      throw new UpdateError("UPDATE_INSTALLATION", "DSH 安装配置正在变化，请稍后重试。");
    await rename(link, previous); moved = true;
    await rename(temporary, link); activated = true;
    await rename(nextManifest, manifest);
    manifestChanged = true;
    await record?.();
  } catch (error) {
    try {
      if (activated) await unlink(link);
      if (moved) await rename(previous, link);
      if (manifestChanged) {
        await writeFile(nextManifest, original, { mode: 0o600 });
        await rename(nextManifest, manifest);
      }
    } catch { throw new UpdateError("UPDATE_ROLLBACK", "安装切换与恢复未完成，请保留 updates 目录并根据备份恢复插件安装。"); }
    throw error;
  } finally {
    await unlink(temporary).catch(() => {});
    await unlink(nextManifest).catch(() => {});
  }
  // The old directory and a rollback link remain; only this install link was switched.
  return { previousLink: previous, backup };
}

export async function updateLock<T>(dir: string, action: () => Promise<T>) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, "install.lock");
  let handle;
  try { handle = await open(file, "wx", 0o600); }
  catch { throw new UpdateError("UPDATE_BUSY", "另一个插件更新正在进行，请稍后重试。"); }
  try { await handle.writeFile(JSON.stringify({ pid: process.pid, at: new Date().toISOString() })); return await action(); }
  finally { await handle.close(); await unlink(file).catch(() => {}); }
}
