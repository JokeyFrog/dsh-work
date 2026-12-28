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
  rm,
  stat,
} from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { resolve, join } from "node:path";

const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const hasBom = (bytes) => bytes.length >= 3 && bytes.subarray(0, 3).equals(BOM);
const stripBom = (bytes) => (hasBom(bytes) ? bytes.subarray(3) : bytes);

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
try {
  await copyFile(join(profile, "pnpm-lock.yaml"), join(backup, "pnpm-lock.yaml"));
  await chmod(join(backup, "pnpm-lock.yaml"), 0o600);
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const notes = [];
const patchFile = join(profile, "cordis.patch.yml");
const patchRaw = await readFile(patchFile);
const patchBom = hasBom(patchRaw);
const patch = stripBom(patchRaw).toString("utf8");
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
if (patchBom) notes.push("cordis.patch.yml 已去除 UTF-8 BOM");

// pnpm rebuilds node_modules from the profile lockfile, so an entry this script
// leaves behind would keep pointing at a removed installation.
const unquote = (value) => {
  const trimmed = value.trim();
  const quoted = /^(['"])(.*)\1$/.exec(trimmed);
  return quoted ? quoted[2] : trimmed;
};
const body = (line) => (line.endsWith("\r") ? line.slice(0, -1) : line);
const indentOf = (line) => line.length - line.trimStart().length;
/** Read the root importer's `link:` entry for this plugin, mirroring src/plugin-lockfile.ts. */
function lockEntry(text) {
  const lines = text.split("\n");
  let section = "", importer = "", found;
  for (let index = 0; index < lines.length; index++) {
    const line = body(lines[index]);
    if (line.trim() !== "" && indentOf(line) === 0 && line.trimEnd().endsWith(":")) {
      section = line.slice(0, line.indexOf(":")).trim();
      importer = "";
      continue;
    }
    if (section !== "importers") continue;
    const importerKey = /^ {2}(\S+):\s*$/.exec(line);
    if (importerKey) {
      importer = importerKey[1];
      continue;
    }
    const key = new RegExp(`^(\\s+)(['"]?)dsh-amr-test-work\\2:\\s*$`).exec(line);
    if (!key) continue;
    if (found) return { state: "unrecognized" };
    const indent = key[1].length;
    let specifierLine = -1, versionLine = -1, specifier = "", version = "";
    for (let next = index + 1; next < lines.length; next++) {
      const candidate = body(lines[next]);
      if (candidate.trim() === "" || indentOf(candidate) <= indent) break;
      const specifierMatch = /^\s+specifier:\s*(.*)$/.exec(candidate);
      if (specifierMatch) {
        if (specifierLine >= 0) return { state: "unrecognized" };
        specifierLine = next;
        specifier = unquote(specifierMatch[1]);
        continue;
      }
      const versionMatch = /^\s+version:\s*(.*)$/.exec(candidate);
      if (versionMatch) {
        if (versionLine >= 0) return { state: "unrecognized" };
        versionLine = next;
        version = unquote(versionMatch[1]);
      }
    }
    if (specifierLine < 0 || versionLine < 0 || !specifier.startsWith("link:") || !version.startsWith("link:"))
      return { state: "unrecognized" };
    found = { keyLine: index, indent, specifier, version, specifierLine, versionLine };
  }
  return found ? { state: "link", entry: found } : { state: "absent" };
}
async function replaceLockfile(path, content) {
  const mode = (await stat(path)).mode & 0o777;
  const temporary = path + ".new-" + randomUUID();
  await writeFile(temporary, content, { mode, flag: "wx" });
  try {
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true }).catch(() => {});
  }
}

const manifestRaw = await readFile(join(profile, "package.json"));
let pkg;
try {
  pkg = JSON.parse(stripBom(manifestRaw).toString("utf8"));
} catch (error) {
  throw new Error(`profile package.json 不是合法 JSON，未修改；备份在 ${backup}。${error.message}`);
}
if (hasBom(manifestRaw)) notes.push("profile package.json 已去除 UTF-8 BOM");
let removed = false;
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
  const written = await readFile(join(profile, "package.json"));
  if (hasBom(written)) throw new Error("写入后 profile package.json 仍含 UTF-8 BOM");
  JSON.parse(written.toString("utf8"));
  removed = true;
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
const lockfile = join(profile, "pnpm-lock.yaml");
const lockRaw = await readFile(lockfile).catch((error) => {
  if (error.code !== "ENOENT") throw error;
});
if (lockRaw !== undefined) {
  const lockBom = hasBom(lockRaw);
  const lockText = stripBom(lockRaw).toString("utf8");
  let nextLock = lockText;
  let lockNote = "";
  const found = lockEntry(lockText);
  if (found.state === "unrecognized") {
    lockNote = "pnpm-lock.yaml 中本插件条目无法识别，未改动，请在 DSH 插件管理中核对。";
  } else if (found.state === "link" && !removed) {
    lockNote = "pnpm-lock.yaml 仍记录本插件，未改动，请核对 profile 依赖。";
  } else if (found.state === "link") {
    const lines = lockText.split("\n");
    const drop = new Set([found.entry.keyLine]);
    for (let next = found.entry.keyLine + 1; next < lines.length; next++) {
      const candidate = body(lines[next]);
      if (candidate.trim() === "" || indentOf(candidate) <= found.entry.indent) break;
      drop.add(next);
    }
    nextLock = lines.filter((_, index) => !drop.has(index)).join("\n");
    lockNote = "pnpm-lock.yaml 中的本插件条目已移除。";
  }
  if (nextLock !== lockText || lockBom) {
    await replaceLockfile(lockfile, nextLock);
    if (lockBom) notes.push("pnpm-lock.yaml 已去除 UTF-8 BOM");
    if (lockNote) notes.push(lockNote);
  } else if (lockNote) {
    notes.push(lockNote);
  }
}
console.log(
  "amr-test-work plugin removed. Restart DSH. User data and backups were retained. Backup: " +
    backup +
    (notes.length ? " " + notes.join("；") + "。" : ""),
);
