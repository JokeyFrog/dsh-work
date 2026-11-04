import {
  readFile,
  writeFile,
  readlink,
  unlink,
  lstat,
  mkdir,
  copyFile,
  rename,
  chmod,
} from "node:fs/promises";
import { homedir } from "node:os";
import { resolve, join } from "node:path";
const root = resolve(import.meta.dirname, ".."),
  profile = join(homedir(), ".dsh/profiles/desktop");
const link = join(profile, "node_modules/dsh-amr-test-work");
const backup = join(
  root,
  ".runtime/uninstall-backups",
  new Date().toISOString().replaceAll(":", "-"),
);
await mkdir(backup, { recursive: true, mode: 0o700 });
for (const name of ["package.json", "cordis.patch.yml"]) {
  await copyFile(join(profile, name), join(backup, name));
  await chmod(join(backup, name), 0o600);
}
const patchFile = join(profile, "cordis.patch.yml"),
  patch = await readFile(patchFile, "utf8");
const block =
  "\n# amr-test-work local plugin\n- insert:\n    - id: amr-test-work\n      name: dsh-amr-test-work\n";
const offset = patch.indexOf(block);
const next = offset < 0 ? undefined : patch.slice(offset + block.length)
  .split("\n").find(line => line.trim() && !line.trimStart().startsWith("#"));
if (patch.includes("id: amr-test-work") && (offset < 0 || (next && /^\s/.test(next))))
  throw new Error(
    "插件配置已被手动修改；请在 DSH 插件页移除 amr-test-work，避免覆盖其他配置。",
  );
await writeFile(patchFile + ".tmp", patch.replace(block, ""), { mode: 0o600 });
await rename(patchFile + ".tmp", patchFile);
const pkg = JSON.parse(await readFile(join(profile, "package.json"), "utf8"));
if (pkg.dependencies?.["dsh-amr-test-work"] === "link:" + root) {
  delete pkg.dependencies["dsh-amr-test-work"];
  if (pkg.dsh?.profile?.bundles)
    pkg.dsh.profile.bundles = pkg.dsh.profile.bundles.filter(
      name => name !== "dsh-amr-test-work",
    );
  await writeFile(
    join(profile, "package.json"),
    JSON.stringify(pkg, null, 2) + "\n",
    { mode: 0o600 },
  );
}
try {
  if (
    (await lstat(link)).isSymbolicLink() &&
    resolve(join(profile, "node_modules"), await readlink(link)) === root
  )
    await unlink(link);
} catch (e) {
  if (e.code !== "ENOENT") throw e;
}
console.log(
  "amr-test-work plugin removed. Restart DSH. User data and backups were retained. Backup: " +
    backup,
);
