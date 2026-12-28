// The shipped install and uninstall scripts run against an isolated HOME and package root;
// no desktop profile, account or release directory is touched.
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { promisify } from "node:util";
import { PLUGIN_NAME } from "../src/plugin-release.js";

function lockfileEntry(text: string) {
  const pattern = new RegExp(`^[ \\t]+${PLUGIN_NAME}:[ \\t]*\\r?\\n[ \\t]+specifier:[ \\t]*(.*?)\\r?\\n[ \\t]+version:[ \\t]*(.*?)\\r?$`, "m");
  const match = pattern.exec(text);
  if (!match) return undefined;
  const unquote = (value: string) => value.trim().replace(/^(['"])(.*)\1$/, "$2");
  return { specifier: unquote(match[1]!), version: unquote(match[2]!) };
}

const run = promisify(execFile);
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const other = "      other:\n        specifier: link:/tmp/other\n        version: link:../../other\n";
const packages = "\npackages:\n\n  other@1.0.0:\n    resolution: {integrity: sha512-x}\n";
const lock = (entry: string) =>
  "lockfileVersion: '9.0'\n\nsettings:\n  autoInstallPeers: false\n  excludeLinksFromLockfile: false\n\nimporters:\n\n  .:\n    dependencies:\n" +
  other + entry + packages;
const pluginEntry = (specifier: string, version: string) =>
  `      ${PLUGIN_NAME}:\n        specifier: ${specifier}\n        version: ${version}\n`;

async function workspace(context: test.TestContext, entry?: string) {
  const base = await mkdtemp(join(tmpdir(), "plugin-scripts "));
  context.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, "package"), home = join(base, "home");
  const profile = join(home, ".dsh/profiles/desktop");
  await Promise.all([
    mkdir(join(root, "scripts"), { recursive: true }), mkdir(join(root, "lib"), { recursive: true }),
    mkdir(join(root, "dist"), { recursive: true }), mkdir(join(profile, "node_modules"), { recursive: true }),
  ]);
  await Promise.all([
    writeFile(join(root, "scripts/install.mjs"), await readFile("scripts/install.mjs")),
    writeFile(join(root, "scripts/uninstall.mjs"), await readFile("scripts/uninstall.mjs")),
    writeFile(join(root, "lib/platform.js"), 'export const platformInfo = (platform) => ({ directoryLink: platform === "win32" ? "junction" : "dir" });\n'),
    writeFile(join(root, "lib/index.js"), "// stub\n"),
    writeFile(join(root, "dist/index.html"), "<!doctype html>\n"),
    writeFile(join(root, "cordis.patch.yml"), "[]\n"),
    writeFile(join(profile, "cordis.patch.yml"), "[]\n"),
    writeFile(join(profile, "package.json"), JSON.stringify({
      dependencies: { other: "link:/tmp/other" }, dsh: { profile: { bundles: ["other"] } },
    }, null, 2) + "\n"),
  ]);
  if (entry !== undefined) await writeFile(join(profile, "pnpm-lock.yaml"), lock(entry));
  // Node canonicalizes the module path, so the scripts install from the resolved package root.
  const canonical = await realpath(root);
  const script = (name: string) => run(process.execPath, [join(canonical, "scripts", name)], {
    cwd: canonical, env: { ...process.env, HOME: home, USERPROFILE: home },
  });
  return { root: canonical, profile, lockfile: join(profile, "pnpm-lock.yaml"), script };
}

test("a manual install points a stale lock entry at the installed build", async context => {
  const f = await workspace(context, pluginEntry("link:/tmp/release-OLD", "link:../../release-OLD"));
  const { stdout } = await f.script("install.mjs");
  assert.match(stdout, /已指向当前安装/);
  const installed = await realpath(join(f.profile, "node_modules", PLUGIN_NAME));
  assert.equal(installed, await realpath(f.root));
  const manifest = JSON.parse(await readFile(join(f.profile, "package.json"), "utf8"));
  assert.equal(manifest.dependencies[PLUGIN_NAME], "link:" + f.root);
  const text = await readFile(f.lockfile, "utf8");
  const entry = lockfileEntry(text)!;
  assert.equal(entry.specifier, "link:" + f.root);
  assert.equal(entry.version, "link:" + relative(await realpath(f.profile), await realpath(f.root)).split(sep).join("/"));
  assert.ok(text.includes(other), "another dependency keeps its entry");
  assert.ok(text.includes("  other@1.0.0:"), "the packages section is untouched");
});

test("a manual install keeps an absolute recorded version absolute", async context => {
  const f = await workspace(context, pluginEntry("'link:/tmp/release-OLD'", "link:/tmp/release-OLD"));
  await f.script("install.mjs");
  const text = await readFile(f.lockfile, "utf8");
  const entry = lockfileEntry(text)!;
  assert.equal(entry.specifier, "link:" + f.root);
  assert.equal(entry.version, "link:" + f.root);
  assert.match(text, /specifier: 'link:/);
});

test("a manual install never invents or rewrites an entry pnpm would not relink from", async context => {
  const unsupported = await workspace(context, pluginEntry("0.3.138", "0.3.138"));
  const before = await readFile(unsupported.lockfile, "utf8");
  const { stdout } = await unsupported.script("install.mjs");
  assert.match(stdout, /无法识别/);
  assert.equal(await readFile(unsupported.lockfile, "utf8"), before);

  const absent = await workspace(context, "");
  const empty = await readFile(absent.lockfile, "utf8");
  const installed = await absent.script("install.mjs");
  assert.doesNotMatch(installed.stdout, /pnpm-lock\.yaml/);
  assert.equal(await readFile(absent.lockfile, "utf8"), empty);
  assert.equal(await realpath(join(absent.profile, "node_modules", PLUGIN_NAME)), await realpath(absent.root));
});

test("a manual install heals a UTF-8 BOM and keeps the original bytes as a backup", async context => {
  const f = await workspace(context, pluginEntry("link:/tmp/release-OLD", "link:../../release-OLD"));
  const manifestPath = join(f.profile, "package.json");
  const body = await readFile(manifestPath);
  await writeFile(manifestPath, Buffer.concat([BOM, body]));
  const cordisPath = join(f.profile, "cordis.patch.yml");
  await writeFile(cordisPath, Buffer.concat([BOM, await readFile(cordisPath)]));
  await writeFile(f.lockfile, Buffer.concat([BOM, await readFile(f.lockfile)]));
  const { stdout } = await f.script("install.mjs");
  assert.match(stdout, /已去除 UTF-8 BOM/);
  assert.equal((await readFile(manifestPath)).subarray(0, 3).equals(BOM), false);
  assert.equal((await readFile(cordisPath)).subarray(0, 3).equals(BOM), false);
  assert.equal((await readFile(f.lockfile)).subarray(0, 3).equals(BOM), false);
  const backupsRoot = join(f.root, ".runtime/install-backups");
  const [stamp] = await readdir(backupsRoot);
  assert.deepEqual(await readFile(join(backupsRoot, stamp!, "package.json")), Buffer.concat([BOM, body]));
});

test("a manual install refuses invalid JSON without rewriting the manifest", async context => {
  const f = await workspace(context);
  const manifestPath = join(f.profile, "package.json");
  const broken = Buffer.from("{broken");
  await writeFile(manifestPath, broken);
  await assert.rejects(f.script("install.mjs"), (error: unknown) => {
    assert.match(String((error as { stderr?: string }).stderr), /不是合法 JSON/);
    return true;
  });
  assert.deepEqual(await readFile(manifestPath), broken);
  const backupsRoot = join(f.root, ".runtime/install-backups");
  const [stamp] = await readdir(backupsRoot);
  assert.deepEqual(await readFile(join(backupsRoot, stamp!, "package.json")), broken);
});

test("a manual uninstall removes the recorded entry and keeps every other line", async context => {
  const f = await workspace(context, pluginEntry("link:" + "OLD", "link:../../OLD"));
  await writeFile(join(f.profile, "package.json"), JSON.stringify({
    dependencies: { other: "link:/tmp/other", [PLUGIN_NAME]: "link:" + f.root },
    dsh: { profile: { bundles: ["other", PLUGIN_NAME] } },
  }, null, 2) + "\n");
  await symlink(f.root, join(f.profile, "node_modules", PLUGIN_NAME), "dir");
  const { stdout } = await f.script("uninstall.mjs");
  assert.match(stdout, /本插件条目已移除/);
  const manifest = JSON.parse(await readFile(join(f.profile, "package.json"), "utf8"));
  assert.equal(manifest.dependencies[PLUGIN_NAME], undefined);
  assert.deepEqual(manifest.dsh.profile.bundles, ["other"]);
  assert.equal((await lstat(join(f.profile, "node_modules", PLUGIN_NAME)).catch(error => error.code)), "ENOENT");
  const text = await readFile(f.lockfile, "utf8");
  assert.equal(lockfileEntry(text), undefined);
  assert.equal(text, lock(""));
});

test("a manual uninstall leaves a lock entry that belongs to another installation", async context => {
  const f = await workspace(context, pluginEntry("link:/tmp/release-OLD", "link:../../release-OLD"));
  const before = await readFile(f.lockfile, "utf8");
  const { stdout } = await f.script("uninstall.mjs");
  assert.match(stdout, /仍记录本插件/);
  assert.equal(await readFile(f.lockfile, "utf8"), before);
});
