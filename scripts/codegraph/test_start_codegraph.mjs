import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import test from "node:test";
import { installLocalCodegraph, resolveLocalCodegraph } from "./start-codegraph.mjs";

test("resolveLocalCodegraph locates cached _npx win32 and darwin bundles without network and rejects version mismatches", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cg-launcher-"));
  try {
    const winBundle = path.join(tempRoot, "cache", "_npx", "hash1", "node_modules", "@colbymchenry", "codegraph-win32-x64");
    fs.mkdirSync(path.join(winBundle, "lib", "dist", "bin"), { recursive: true });
    fs.writeFileSync(path.join(winBundle, "node.exe"), "stub");
    fs.writeFileSync(path.join(winBundle, "lib", "dist", "bin", "codegraph.js"), "stub");
    fs.writeFileSync(path.join(winBundle, "package.json"), JSON.stringify({ version: "1.6.0" }));

    const resolvedWin = resolveLocalCodegraph(["serve", "--mcp"], {
      root: tempRoot,
      env: { npm_config_cache: path.join(tempRoot, "cache") },
      platform: "win32",
      arch: "x64",
      homeDir: tempRoot,
      version: "1.6.0",
    });
    assert.ok(resolvedWin);
    assert.equal(resolvedWin.command, path.join(winBundle, "node.exe"));
    assert.deepEqual(resolvedWin.args.slice(-2), ["serve", "--mcp"]);

    const wrongVersion = resolveLocalCodegraph(["serve"], {
      root: tempRoot,
      env: { npm_config_cache: path.join(tempRoot, "cache") },
      platform: "win32",
      arch: "x64",
      homeDir: tempRoot,
      version: "1.7.0",
    });
    assert.equal(wrongVersion, undefined);

    const macBundle = path.join(tempRoot, ".codegraph", "bundles", "darwin-arm64-1.6.0");
    fs.mkdirSync(path.join(macBundle, "bin"), { recursive: true });
    fs.writeFileSync(path.join(macBundle, "bin", "codegraph"), "stub");
    const resolvedMac = resolveLocalCodegraph(["--version"], {
      root: tempRoot,
      env: {},
      platform: "darwin",
      arch: "arm64",
      homeDir: tempRoot,
      version: "1.6.0",
    });
    assert.deepEqual(resolvedMac, {
      command: path.join(macBundle, "bin", "codegraph"),
      args: ["--version"],
    });

    assert.throws(() => resolveLocalCodegraph([], {
      root: tempRoot,
      env: { CODEGRAPH_BIN: "C:\\bad\\codegraph.cmd" },
      platform: "win32",
      arch: "x64",
      homeDir: tempRoot,
      version: "1.6.0",
    }), /native executable/);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("installLocalCodegraph falls back to official registry.npmjs.org when default mirror times out", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cg-install-fallback-"));
  try {
    const calls = [];
    const fakeSpawnSync = (_cmd, args) => {
      calls.push(args);
      if (!args.some(arg => String(arg).includes("registry.npmjs.org"))) {
        return { status: 1, stdout: "", stderr: "ETIMEDOUT registry.npmmirror.com" };
      }
      const bundleDir = path.join(tempRoot, ".runtime", "codegraph", "npm", "node_modules", "@colbymchenry", "codegraph-darwin-arm64");
      fs.mkdirSync(path.join(bundleDir, "bin"), { recursive: true });
      fs.writeFileSync(path.join(bundleDir, "bin", "codegraph"), "stub");
      fs.writeFileSync(path.join(bundleDir, "package.json"), JSON.stringify({ version: "1.6.0" }));
      return { status: 0, stdout: "installed", stderr: "" };
    };

    const resolved = installLocalCodegraph({
      root: tempRoot,
      env: {},
      platform: "darwin",
      arch: "arm64",
      toolchain: { npm_package: "@colbymchenry/codegraph", npm_version: "1.6.0" },
      spawnSyncImpl: fakeSpawnSync,
    });
    assert.equal(calls.length, 2);
    assert.ok(calls[1].some(arg => String(arg).includes("https://registry.npmjs.org")));
    assert.ok(resolved.command.endsWith(path.join("bin", "codegraph")));
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});