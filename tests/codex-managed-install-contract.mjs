// Downloads the pinned host package into an isolated DSH data directory.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexRuntime } from "../src/codex-runtime.ts";
import { codexInstallVersion } from "../src/codex-install.ts";
import { codexLaunch } from "../src/host-platform.ts";

const root = await mkdtemp(join(tmpdir(), "amr-cli-repair-"));
try {
  const external = join(root, "external.mjs");
  const source = "process.exit(1);";
  await writeFile(external, source, { mode: 0o700 });
  await mkdir(join(root, "codex-cli", "bin"), { recursive: true });
  const legacy = join(root, "codex-cli", "legacy");
  await writeFile(legacy, "preserve");
  const env = { ...process.env, AMR_CODEX_BIN: external };
  const runtime = new CodexRuntime(root, { env });
  assert.equal((await runtime.status()).cli.health, "broken");
  const [one, two] = await Promise.all([runtime.install(), runtime.install()]);
  assert.equal(one.cli.health, "ready");
  assert.equal(one.cli.origin, "managed");
  assert.equal(one.cli.version, codexInstallVersion);
  assert.deepEqual(two.cli, one.cli);
  assert.deepEqual((await new CodexRuntime(root, { env }).status()).cli, one.cli);
  assert.equal((await codexLaunch({ env, managedRoot: root })).executable, one.cli.path);
  assert.equal(await readFile(external, "utf8"), source);
  assert.equal(await readFile(legacy, "utf8"), "preserve");
  console.log("PASS", process.platform, process.arch, one.cli.version, "repair, concurrent install, restart and external file preservation");
} finally { await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
