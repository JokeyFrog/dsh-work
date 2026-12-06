#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(SCRIPT_DIR, "../..");

function readToolchain(root = REPO_ROOT) {
  const file = path.join(root, "codegraph/toolchain.json");
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function readJsonSafe(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

export function bundleEntry(bundleDir, cliArgs, platform = process.platform) {
  if (platform === "win32") {
    const nodeExe = path.join(bundleDir, "node.exe");
    const entry = path.join(bundleDir, "lib", "dist", "bin", "codegraph.js");
    if (fs.existsSync(nodeExe) && fs.existsSync(entry)) {
      return {
        command: nodeExe,
        args: ["--liftoff-only", "--disable-warning=ExperimentalWarning", entry, ...cliArgs],
      };
    }
    return undefined;
  }
  const binary = path.join(bundleDir, "bin", "codegraph");
  if (fs.existsSync(binary)) {
    return { command: binary, args: cliArgs };
  }
  return undefined;
}

function matchingPlatformBundle(dir, expectedVersion, cliArgs, platform) {
  if (!dir || !fs.existsSync(dir)) return undefined;
  const pkg = readJsonSafe(path.join(dir, "package.json"));
  if (pkg?.version && pkg.version !== expectedVersion) return undefined;
  return bundleEntry(dir, cliArgs, platform);
}

function npxCacheRoots(env = process.env, platform = process.platform, homeDir = os.homedir()) {
  const roots = [];
  if (env.npm_config_cache) roots.push(path.join(env.npm_config_cache, "_npx"));
  if (platform === "win32") {
    if (env.LOCALAPPDATA) roots.push(path.join(env.LOCALAPPDATA, "npm-cache", "_npx"));
    if (env.APPDATA) roots.push(path.join(env.APPDATA, "npm-cache", "_npx"));
  }
  roots.push(path.join(homeDir, ".npm", "_npx"));
  return [...new Set(roots)];
}

export function resolveLocalCodegraph(cliArgs, options = {}) {
  const root = options.root ?? REPO_ROOT;
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const homeDir = options.homeDir ?? os.homedir();
  const version = options.version ?? readToolchain(root).npm_version;

  if (env.CODEGRAPH_BIN) {
    if (/\.(cmd|bat|ps1)$/i.test(env.CODEGRAPH_BIN)) {
      throw new Error("CODEGRAPH_BIN must point to a native executable, not a shell wrapper");
    }
    return { command: env.CODEGRAPH_BIN, args: cliArgs };
  }

  const target = `${platform}-${arch}`;
  const packageSubpath = path.join("node_modules", "@colbymchenry", `codegraph-${target}`);
  const directCandidates = [
    path.join(root, ".runtime", "codegraph", "npm", packageSubpath),
    path.join(root, packageSubpath),
    path.join(env.CODEGRAPH_INSTALL_DIR || path.join(homeDir, ".codegraph"), "bundles", `${target}-${version}`),
  ];

  for (const candidate of directCandidates) {
    const found = matchingPlatformBundle(candidate, version, cliArgs, platform);
    if (found) return found;
  }

  for (const npxRoot of npxCacheRoots(env, platform, homeDir)) {
    if (!fs.existsSync(npxRoot)) continue;
    let subdirs = [];
    try {
      subdirs = fs.readdirSync(npxRoot, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .map(entry => path.join(npxRoot, entry.name));
    } catch {
      continue;
    }
    for (const subdir of subdirs) {
      const candidate = path.join(subdir, packageSubpath);
      const found = matchingPlatformBundle(candidate, version, cliArgs, platform);
      if (found) return found;
    }
  }

  return undefined;
}

function findNpmCli(nodeExec = process.execPath, env = process.env, platform = process.platform) {
  const dirs = [
    path.dirname(nodeExec),
    path.resolve(path.dirname(nodeExec), ".."),
    ...String(env.PATH ?? env.Path ?? "").split(platform === "win32" ? ";" : ":"),
  ].filter(Boolean);

  for (const rawDir of dirs) {
    const cleanDir = rawDir.replace(/^"(.*)"$/, "$1");
    for (const rel of [
      path.join("node_modules", "npm", "bin", "npm-cli.js"),
      path.join("lib", "node_modules", "npm", "bin", "npm-cli.js"),
    ]) {
      const script = path.join(cleanDir, rel);
      if (fs.existsSync(script)) return [nodeExec, [script]];
    }
  }
  return [platform === "win32" ? "npm.cmd" : "npm", []];
}

export function installLocalCodegraph(options = {}) {
  const root = options.root ?? REPO_ROOT;
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const runner = options.spawnSyncImpl ?? spawnSync;
  const toolchain = options.toolchain ?? readToolchain(root);
  const installPrefix = path.join(root, ".runtime", "codegraph", "npm");
  fs.mkdirSync(installPrefix, { recursive: true });
  fs.writeFileSync(
    path.join(installPrefix, "package.json"),
    JSON.stringify({ name: "codegraph-local-runtime", private: true }, null, 2) + "\n",
    "utf8",
  );

  const [npmCmd, npmPrefix] = findNpmCli(process.execPath, env, platform);
  const spec = `${toolchain.npm_package}@${toolchain.npm_version}`;
  const baseArgs = [
    ...npmPrefix,
    "install",
    "--prefix", installPrefix,
    "--save-exact",
    "--no-audit",
    "--no-fund",
    "--fetch-timeout=25000",
    "--fetch-retries=1",
    spec,
  ];
  const registries = [undefined, "https://registry.npmjs.org"];
  let lastError = "";
  for (const registry of registries) {
    const args = registry ? [...baseArgs, `--registry=${registry}`] : baseArgs;
    const result = runner(npmCmd, args, {
      cwd: installPrefix,
      env: { ...env, CODEGRAPH_TELEMETRY: "0", DO_NOT_TRACK: "1", NO_UPDATE_NOTIFIER: "1" },
      encoding: "utf8",
      windowsHide: true,
      shell: npmCmd.endsWith(".cmd"),
      timeout: 90_000,
    });
    const resolved = resolveLocalCodegraph([], { root, env, platform, arch, version: toolchain.npm_version });
    if (result.status === 0 && resolved) return resolved;
    lastError = result.error?.message || result.stderr || result.stdout || `exit ${result.status}`;
  }
  throw new Error(`Unable to prepare ${spec} locally: ${String(lastError).trim().slice(0, 400)}`);
}

export function ensureCodegraphCommand(cliArgs, options = {}) {
  return resolveLocalCodegraph(cliArgs, options) ?? (() => {
    installLocalCodegraph(options);
    const resolved = resolveLocalCodegraph(cliArgs, options);
    if (!resolved) throw new Error("CodeGraph bundle remained unavailable after local install");
    return resolved;
  })();
}

function runMain() {
  const cliArgs = process.argv.slice(2);
  let resolved;
  try {
    resolved = ensureCodegraphCommand(cliArgs);
  } catch (error) {
    process.stderr.write(`codegraph launcher: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }

  const childEnv = {
    ...process.env,
    CODEGRAPH_TELEMETRY: "0",
    DO_NOT_TRACK: "1",
    ...(process.env.CODEGRAPH_HOST_PPID ? {} : { CODEGRAPH_HOST_PPID: String(process.ppid) }),
  };

  const child = spawn(resolved.command, resolved.args, {
    cwd: process.cwd(),
    env: childEnv,
    stdio: "inherit",
    windowsHide: true,
  });

  const forwardSignal = signal => {
    if (child.exitCode === null && child.signalCode === null) {
      try { child.kill(signal); } catch {}
    }
  };
  process.on("SIGINT", () => forwardSignal("SIGINT"));
  process.on("SIGTERM", () => forwardSignal("SIGTERM"));
  child.on("error", error => {
    process.stderr.write(`codegraph launcher: ${error.message}\n`);
    process.exit(1);
  });
  child.on("exit", (code, signal) => {
    if (signal) process.exit(1);
    process.exit(code ?? 0);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runMain();
}