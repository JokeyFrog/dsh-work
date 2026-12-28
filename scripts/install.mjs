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
  realpath,
  rm,
  stat,
} from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { resolve, join, dirname, isAbsolute, relative, sep } from "node:path";

const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const hasBom = (bytes) => bytes.length >= 3 && bytes.subarray(0, 3).equals(BOM);
const stripBom = (bytes) => (hasBom(bytes) ? bytes.subarray(3) : bytes);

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
try {
  await copyFile(join(profile, "pnpm-lock.yaml"), join(backup, "pnpm-lock.yaml"));
  await chmod(join(backup, "pnpm-lock.yaml"), 0o600);
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const notes = [];
const manifest = await readFile(join(profile, "package.json"));
let pkg;
try {
  pkg = JSON.parse(stripBom(manifest).toString("utf8"));
} catch (error) {
  throw new Error(`profile package.json 不是合法 JSON，未修改；备份在 ${backup}。${error.message}`);
}
if (pkg === null || typeof pkg !== "object" || Array.isArray(pkg))
  throw new Error(`profile package.json 必须是 JSON 对象，未修改；备份在 ${backup}。`);
if (hasBom(manifest)) notes.push("profile package.json 已去除 UTF-8 BOM");

// pnpm rebuilds node_modules from the profile lockfile, so an entry this script
// leaves behind would relink the plugin to an older build on the next install.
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

const nodeModules = join(profile, "node_modules"),
  link = join(nodeModules, "dsh-amr-test-work");
const patchRaw = await readFile(join(profile, "cordis.patch.yml"));
if (hasBom(patchRaw)) notes.push("cordis.patch.yml 已去除 UTF-8 BOM");
let patch = stripBom(patchRaw).toString("utf8");
const legacy =
  "\n# HikWork local plugin\n- insert:\n    - id: hikwork\n      name: dsh-hikwork\n";
const block =
  "\n# amr-test-work local plugin\n- insert:\n    - id: amr-test-work\n      name: dsh-amr-test-work\n";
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
const written = await readFile(join(profile, "package.json"));
if (hasBom(written)) throw new Error("写入后 profile package.json 仍含 UTF-8 BOM");
JSON.parse(written.toString("utf8"));
await writeFile(join(profile, "cordis.patch.yml.tmp"), patch, { mode: 0o600 });
await rename(
  join(profile, "cordis.patch.yml.tmp"),
  join(profile, "cordis.patch.yml"),
);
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
  } else if (found.state === "link") {
    const lines = lockText.split("\n");
    const recorded = found.entry.version.slice("link:".length);
    const target = await realpath(root);
    const next = "link:" + (isAbsolute(recorded)
      ? root
      : relative(await realpath(profile), target).split(sep).join("/"));
    const replace = (index, key, value) => {
      const raw = lines[index];
      const carriage = raw.endsWith("\r") ? "\r" : "";
      const match = new RegExp(`^(\\s*${key}:\\s*)(.*)$`).exec(body(raw));
      if (!match) return;
      const quote = /^(['"])/.exec(match[2].trim())?.[1];
      lines[index] = match[1] + (quote ? quote + value + quote : value) + carriage;
    };
    replace(found.entry.specifierLine, "specifier", "link:" + root);
    replace(found.entry.versionLine, "version", next);
    nextLock = lines.join("\n");
    if (nextLock !== lockText) lockNote = "pnpm-lock.yaml 中本插件条目已指向当前安装。";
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
  "amr-test-work installed. Existing user data retained. Backup: " + backup +
    (notes.length ? " " + notes.join("；") + "。" : ""),
);
