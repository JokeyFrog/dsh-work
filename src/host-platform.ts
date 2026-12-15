import { execFile } from "node:child_process";
import { constants, existsSync } from "node:fs";
import { access, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { platformInfo } from "./platform.js";

export const hostPlatform = platformInfo(process.platform, process.arch);

/** Electron on Windows may ship a separate Node; Electron itself also supports run-as-node. */
export function nodeExecutable(execPath = process.execPath) {
  if (hostPlatform.windows && !/^node(?:\.exe)?$/i.test(path.basename(execPath))) {
    const root = path.dirname(execPath);
    for (const parts of [["resources", "runtime", "primary-runtime", "dependencies", "node", "bin", "node.exe"], ["resources", "runtime", "bin", "node.exe"], ["node.exe"]]) {
      const candidate = path.join(root, ...parts);
      if (existsSync(candidate)) return candidate;
    }
  }
  return execPath;
}

export interface ExecutableLookup {
  platform?: string;
  arch?: string;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  home?: string;
  managedRoot?: string;
  exists?: (file: string) => Promise<boolean>;
  read?: (file: string) => Promise<string>;
  probeVersion?: typeof probeCodexVersion;
}

export async function probeCodexVersion(command: string, env: NodeJS.ProcessEnv, args: string[] = []) {
  try {
    const { stdout } = await promisify(execFile)(command, [...args, "--version"], {
      env, timeout: 5000, windowsHide: true, maxBuffer: 8192,
    });
    return /^codex-cli (\d+\.\d+\.\d+[\w.+-]*)$/.exec(stdout.trim())?.[1];
  } catch { return undefined; }
}

export async function locateCodex(options: ExecutableLookup = {}) {
  const os = platformInfo(options.platform ?? process.platform, options.arch ?? process.arch);
  const p = os.windows ? path.win32 : path.posix;
  const env = options.env ?? process.env, home = options.home ?? homedir();
  const exists = options.exists ?? (async file => { try { await access(file, os.windows ? constants.F_OK : constants.X_OK); return (await stat(file)).isFile(); } catch { return false; } });
  const read = options.read ?? (file => readFile(file, "utf8"));
  const configured = env.AMR_CODEX_BIN;
  const executable = os.windows ? "codex.exe" : "codex";
  const managed: string[] = [];
  let repairedOverride: string | undefined;
  if (options.managedRoot) {
    try {
      const pointer = JSON.parse(await read(p.join(options.managedRoot, "codex-cli-active.json")));
      if (/^codex-cli-[0-9a-f-]{36}$/.test(pointer.directory)) {
        managed.push(p.join(options.managedRoot, pointer.directory, "bin", executable));
        repairedOverride = pointer.override;
      }
    } catch { /* A previous installation may only have the legacy layout. */ }
    managed.push(p.join(options.managedRoot, "codex-cli", "bin", executable));
  }
  const explicit = configured && p.isAbsolute(configured) ? [configured] : [];
  const bundled = os.mac && !configured ? ["/Applications", p.join(home, "Applications")].map(dir =>
    p.join(dir, "ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex")) : [];
  const dirs = (env.PATH ?? env.Path ?? "").split(os.pathDelimiter).filter(Boolean).map(dir => dir.replace(/^"(.*)"$/, "$1"));
  const candidates = configured ? (repairedOverride === configured ? [...managed, ...explicit] : [...explicit, ...managed]) : [
    ...managed,
    ...bundled,
    ...dirs.flatMap(dir => (os.windows ? ["codex.exe", "codex.cmd", "codex.ps1"] : ["codex"]).map(name => p.join(dir, name))),
    ...(os.windows ? [p.join(env.APPDATA ?? p.join(home, "AppData", "Roaming"), "npm", "codex.cmd"), p.join(env.PNPM_HOME ?? p.join(home, "AppData", "Local", "pnpm"), "codex.cmd"), p.join(home, ".local", "bin", "codex.exe")]
      : [p.join(home, ".local", "bin", "codex"), "/opt/homebrew/bin/codex", "/usr/local/bin/codex"]),
  ];
  for (const candidate of [...new Set(candidates)]) {
    if (!await exists(candidate)) continue;
    const origin = managed.includes(candidate) ? "managed" as const : candidate === configured ? "configured" as const : "system" as const;
    // A broken or partially updated ChatGPT installation must not mask a working PATH CLI.
    if (bundled.includes(candidate)) {
      const version = await (options.probeVersion ?? probeCodexVersion)(candidate, env);
      if (version) return { executable: candidate, origin, version };
      continue;
    }
    if (!/\.(cmd|ps1)$/i.test(candidate)) return { executable: candidate, origin };
    // Resolve npm/pnpm shims as data; never run command text through a shell.
    const dir = p.dirname(candidate);
    const scripts = [p.join(dir, "node_modules", "@openai", "codex", "bin", "codex.js"), p.resolve(dir, "..", "@openai", "codex", "bin", "codex.js")];
    try {
      const source = await read(candidate);
      for (const match of source.matchAll(/(?:%~dp0|%dp0%|%basedir%|\$basedir)[/\\]([^"\r\n]*?[/\\]@openai[/\\]codex[/\\]bin[/\\]codex\.js)/gi)) scripts.push(p.resolve(dir, match[1]));
    } catch {}
    for (const script of scripts) if (await exists(script)) return { executable: script, origin };
  }
  if (configured && !p.isAbsolute(configured)) throw Error("AMR_CODEX_BIN 必须是 Codex CLI 可执行文件的绝对路径");
  throw Error("未找到 Codex CLI，请在 DSH 运行主机安装 Codex CLI，或通过 AMR_CODEX_BIN 指定可执行文件");
}

export async function findCodex(options: ExecutableLookup = {}) {
  return (await locateCodex(options)).executable;
}

export async function codexLaunch(options: ExecutableLookup = {}) {
  const { executable, origin, version } = await locateCodex(options);
  const script = /\.(?:m?js|cjs)$/i.test(executable);
  return { executable, origin, version, command: script ? nodeExecutable() : executable, args: script ? [executable] : [],
    env: { ...(options.env ?? process.env), ...(script ? { ELECTRON_RUN_AS_NODE: "1" } : {}) } };
}

/** Resolve PATH directory-by-directory and preserve argv; never interpret a shell shim. */
export async function commandLaunch(command: string, options: ExecutableLookup = {}) {
  const os = platformInfo(options.platform ?? process.platform, options.arch ?? process.arch);
  const p = os.windows ? path.win32 : path.posix;
  const env = options.env ?? process.env;
  if (!command || /[\x00-\x1f\x7f]/.test(command) || /\.(?:cmd|bat|ps1)$/i.test(command)) throw Error("外部命令入口不受支持");
  const absolute = p.isAbsolute(command), extension = p.extname(command);
  if ((!absolute && /[\\/:]/.test(command)) || (os.windows && extension && !/^\.(?:exe|com|cjs|mjs|js)$/i.test(extension)))
    throw Error("外部命令入口不受支持");
  const exists = options.exists ?? (async (file: string) => {
    try {
      await access(file, os.windows ? constants.F_OK : /\.(?:cjs|mjs|js)$/i.test(file) ? constants.R_OK : constants.X_OK);
      return (await stat(file)).isFile();
    } catch { return false; }
  });
  const names = extension ? [command] : os.windows
    ? [command + ".exe", command + ".com", command + ".cjs", command + ".mjs", command + ".js"]
    : [command, command + ".cjs", command + ".mjs", command + ".js"];
  const directories = (env.PATH ?? env.Path ?? "").split(os.pathDelimiter).filter(Boolean).map(dir => dir.replace(/^"(.*)"$/, "$1"));
  const candidates = absolute ? [command] : directories.flatMap(dir => names.map(name => p.resolve(options.cwd ?? process.cwd(), dir, name)));
  for (const executable of [...new Set(candidates)]) {
    if (!await exists(executable)) continue;
    const script = /\.(?:cjs|mjs|js)$/i.test(executable);
    return { executable, command: script ? nodeExecutable() : executable, args: script ? [executable] : [],
      env: { ...env, ...(script ? { ELECTRON_RUN_AS_NODE: "1" } : {}) } };
  }
  throw Error("未找到可直接启动的外部命令");
}
