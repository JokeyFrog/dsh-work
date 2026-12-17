// Installed DSH SDK and real installer, isolated profile; no live account or requests.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, writeFile, realpath, lstat } from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import { pathToFileURL } from "node:url";

const sdk = process.argv[2] ?? "/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules";
const load = name => import(pathToFileURL(join(sdk, "@deepseek-ai", name, "lib/index.js")));
const { PluginManager } = await load("dsh-plugin-manager");
const { readProfilePatches, composeEntries } = await load("dsh-app-boot");
await mkdir(".runtime/plugin-contract", { recursive: true });
const root = await mkdtemp(resolve(".runtime/plugin-contract/run-"));
const source = join(root, "package"), home = join(root, "home");
const profile = join(home, ".dsh/profiles/desktop"), name = "dsh-amr-test-work";
await mkdir(join(source, "scripts"), { recursive: true });
await mkdir(profile, { recursive: true });
for (const file of ["package.json", "scripts/install.mjs", "scripts/uninstall.mjs"])
  await cp(file, join(source, file));
try { await cp("cordis.patch.yml", join(source, "cordis.patch.yml")); }
catch (error) { if (error.code !== "ENOENT") throw error; }
for (const file of ["lib/index.js", "dist/index.html"]) {
  await mkdir(dirname(join(source, file)), { recursive: true });
  await writeFile(join(source, file), "");
}
await cp("lib/platform.js", join(source, "lib/platform.js"));
const original = { name: "test-profile", private: true, custom: { retained: true },
  dependencies: {}, dsh: { profile: { bundles: ["@deepseek-ai/dsh-base"], retained: "yes" } } };
const unrelated = "# Preserve existing settings\n- id: terminal\n  config:\n    timeout: 12345\n";
const legacy = "\n# amr-test-work local plugin\n- insert:\n    - id: amr-test-work\n      name: dsh-amr-test-work\n";
await writeFile(join(profile, "package.json"), JSON.stringify(original));
await writeFile(join(profile, "cordis.yml"), "[]\n");
await writeFile(join(profile, "cordis.patch.yml"), unrelated + legacy);
await mkdir(join(home, ".dsh/hikwork"), { recursive: true });
const data = join(home, ".dsh/hikwork/state.json");
await writeFile(data, '{"keep":"existing user data"}\n');
// Override the OS API only in the child, never the real HOME or desktop profile.
const preload = join(root, "home.mjs");
await writeFile(preload, `import os from 'node:os'; import {syncBuiltinESMExports} from 'node:module'; os.homedir=()=>${JSON.stringify(home)}; syncBuiltinESMExports();`);
function run(script) {
  const result = spawnSync(process.execPath, ["--import", pathToFileURL(preload).href, join(source, "scripts", script)], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
}
run("install.mjs");
const context = Object.create(PluginManager.prototype);
context.profile = { dir: profile, home: join(home, ".dsh"), patchPath: join(profile, "cordis.patch.yml"),
  overlays: [], overlayPaths: [], installAnchor: join(dirname(sdk), "package.json") };
context.managementBundles = new Set();
context.ctx = { loader: { entries: () => [] }, get: () => undefined };
const listed = (await context.listBundles()).find(item => item.name === name);
assert.ok(listed, "installed local plugin must appear in the actual DSH listBundles()");
assert.equal(listed.error, undefined);
assert.equal(listed.enabled, true);
assert.equal(listed.installed, true);
assert.deepEqual(listed.rows.map(row => row.rowId), ["amr-test-work"]);
const composed = composeEntries([readProfilePatches("dsh", context.profile)]);
assert.equal(composed.filter(entry => entry.name === name).length, 1, "migration must not load the plugin twice");
assert.equal(await readFile(join(profile, "cordis.patch.yml"), "utf8"), unrelated);
const migrated = JSON.parse(await readFile(join(profile, "package.json"), "utf8"));
assert.deepEqual(migrated.custom, original.custom);
assert.equal(migrated.dsh.profile.retained, "yes");
assert.deepEqual(migrated.dsh.profile.bundles, ["@deepseek-ai/dsh-base", name]);
assert.equal(await realpath(join(profile, "node_modules", name)), source);
const beforeRepeat = await readFile(join(profile, "package.json"), "utf8");
run("install.mjs");
assert.equal(await readFile(join(profile, "package.json"), "utf8"), beforeRepeat);
assert.equal(await readFile(join(profile, "cordis.patch.yml"), "utf8"), unrelated);
run("uninstall.mjs");
assert.deepEqual(JSON.parse(await readFile(join(profile, "package.json"), "utf8")), original);
assert.equal(await readFile(join(profile, "cordis.patch.yml"), "utf8"), unrelated);
assert.equal(await readFile(data, "utf8"), '{"keep":"existing user data"}\n');
assert.ok(!(await context.listBundles()).some(item => item.name === name));
const customized = unrelated + legacy.replace("name: dsh-amr-test-work\n", "name: dsh-amr-test-work\n      config:\n        custom: true\n");
await writeFile(join(profile, "cordis.patch.yml"), customized);
const rejected = spawnSync(process.execPath, ["--import", preload, join(source, "scripts/install.mjs")], { encoding: "utf8" });
assert.notEqual(rejected.status, 0, "customized legacy configuration must not be silently discarded");
assert.deepEqual(JSON.parse(await readFile(join(profile, "package.json"), "utf8")), original);
assert.equal(await readFile(join(profile, "cordis.patch.yml"), "utf8"), customized);
assert.equal(await readFile(data, "utf8"), '{"keep":"existing user data"}\n');
await assert.rejects(lstat(join(profile, "node_modules", name)), { code: "ENOENT" });
const refusedRemoval = spawnSync(process.execPath, ["--import", preload, join(source, "scripts/uninstall.mjs")], { encoding: "utf8" });
assert.notEqual(refusedRemoval.status, 0);
assert.equal(await readFile(join(profile, "cordis.patch.yml"), "utf8"), customized);
console.log("PASS: DSH bundle discovery, single activation, migration, repeat install, uninstall, custom-config rejection and data/config preservation");
