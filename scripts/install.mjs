import { platformInfo } from "../lib/platform.js";
import {
  readFile,
  writeFile,
  mkdir,
  copyFile,
  symlink,
  lstat,
  readlink,
  rename,
  chmod,
  unlink,
} from "node:fs/promises";
import { homedir } from "node:os";
import { resolve, join, dirname } from "node:path";
const root = resolve(import.meta.dirname, ".."),
  profile = join(homedir(), ".dsh/profiles/desktop");
const backup = join(
  root,
  ".runtime/install-backups",
  new Date().toISOString().replaceAll(":", "-"),
);
await readFile(join(root, "lib/index.js"));
await readFile(join(root, "dist/index.html"));
await readFile(join(root, "cordis.patch.yml"));
await mkdir(backup, { recursive: true, mode: 0o700 });
for (const file of ["package.json", "cordis.patch.yml"]) {
  await copyFile(join(profile, file), join(backup, file));
  await chmod(join(backup, file), 0o600);
}
const pkg = JSON.parse(await readFile(join(profile, "package.json"), "utf8"));
const nodeModules = join(profile, "node_modules"),
  link = join(nodeModules, "dsh-amr-test-work");
const legacy =
  "\n# HikWork local plugin\n- insert:\n    - id: hikwork\n      name: dsh-hikwork\n";
const block =
  "\n# amr-test-work local plugin\n- insert:\n    - id: amr-test-work\n      name: dsh-amr-test-work\n";
let patch = await readFile(join(profile, "cordis.patch.yml"), "utf8");
for (const [id, generated] of [["hikwork", legacy], ["amr-test-work", block]]) {
  if (!patch.includes("id: " + id)) continue;
  const offset = patch.indexOf(generated);
  const next = offset < 0 ? undefined : patch.slice(offset + generated.length)
    .split("\n").find(line => line.trim() && !line.trimStart().startsWith("#"));
  // An indented continuation belongs to the old entry; never discard its config.
  if (offset < 0 || (next && /^\s/.test(next)))
    throw new Error("插件加载配置已被手动修改，请先核对后迁移，避免丢失配置");
  patch = patch.replace(generated, "");
}
pkg.dependencies ??= {};
pkg.dependencies["dsh-amr-test-work"] = "link:" + root;
pkg.dsh ??= {};
pkg.dsh.profile ??= {};
pkg.dsh.profile.bundles ??= [];
if (!pkg.dsh.profile.bundles.includes("dsh-amr-test-work"))
  pkg.dsh.profile.bundles.push("dsh-amr-test-work");
await mkdir(nodeModules, { recursive: true });
try {
  if (
    !(await lstat(link)).isSymbolicLink() ||
    resolve(nodeModules, await readlink(link)) !== root
  )
    throw new Error("已有其他 amr-test-work 安装，请先检查");
} catch (e) {
  if (e.code === "ENOENT") await symlink(root, link, platformInfo(process.platform).directoryLink);
  else throw e;
}
const oldLink = join(nodeModules, "dsh-hikwork"),
  oldRoot = join(dirname(root), "hikwork-dsh-plugin");
try {
  if (
    (await lstat(oldLink)).isSymbolicLink() &&
    [root, oldRoot].includes(resolve(nodeModules, await readlink(oldLink)))
  ) {
    await unlink(oldLink);
    delete pkg.dependencies["dsh-hikwork"];
  }
} catch (e) {
  if (e.code !== "ENOENT") throw e;
}
await writeFile(
  join(profile, "package.json"),
  JSON.stringify(pkg, null, 2) + "\n",
  { mode: 0o600 },
);
await writeFile(join(profile, "cordis.patch.yml.tmp"), patch, { mode: 0o600 });
await rename(
  join(profile, "cordis.patch.yml.tmp"),
  join(profile, "cordis.patch.yml"),
);
console.log(
  "amr-test-work installed. Existing user data retained. Backup: " + backup,
);
