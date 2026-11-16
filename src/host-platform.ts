import { existsSync } from "node:fs";
import { access, readFile } from "node:fs/promises";
import { constants } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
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
  home?: string;
  exists?: (file: string) => Promise<boolean>;
  read?: (file: string) => Promise<string>;
}
export async function findCodex(options: ExecutableLookup = {}) {
  const os = platformInfo(options.platform ?? process.platform, options.arch ?? process.arch);
  const p = os.windows ? path.win32 : path.posix;
  const env = options.env ?? process.env, home = options.home ?? homedir();
  const exists = options.exists ?? (async file => { try { await access(file, os.windows ? constants.F_OK : constants.X_OK); return true; } catch { return false; } });
  const read = options.read ?? (file => readFile(file, "utf8"));
  const configured = env.AMR_CODEX_BIN;
  if (configured && !p.isAbsolute(configured)) throw Error("AMR_CODEX_BIN 必须是 Codex CLI 可执行文件的绝对路径");
  const dirs = (env.PATH ?? env.Path ?? "").split(os.pathDelimiter).filter(Boolean).map(dir => dir.replace(/^"(.*)"$/, "$1"));
  const candidates = configured ? [configured] : [
    ...dirs.flatMap(dir => (os.windows ? ["codex.exe", "codex.cmd", "codex.ps1"] : ["codex"]).map(name => p.join(dir, name))),
    ...(os.windows ? [p.join(env.APPDATA ?? p.join(home, "AppData", "Roaming"), "npm", "codex.cmd"), p.join(env.PNPM_HOME ?? p.join(home, "AppData", "Local", "pnpm"), "codex.cmd"), p.join(home, ".local", "bin", "codex.exe")]
      : [p.join(home, ".local", "bin", "codex"), "/opt/homebrew/bin/codex", "/usr/local/bin/codex"]),
  ];
  for (const candidate of [...new Set(candidates)]) {
    if (!await exists(candidate)) continue;
    if (!/\.(cmd|ps1)$/i.test(candidate)) return candidate;
    // Resolve npm/pnpm shims as data; never run command text through a shell.
    const dir = p.dirname(candidate);
    const scripts = [p.join(dir, "node_modules", "@openai", "codex", "bin", "codex.js"), p.resolve(dir, "..", "@openai", "codex", "bin", "codex.js")];
    try {
      const source = await read(candidate);
      for (const match of source.matchAll(/(?:%~dp0|%dp0%|%basedir%|\$basedir)[/\\]([^"\r\n]*?[/\\]@openai[/\\]codex[/\\]bin[/\\]codex\.js)/gi)) scripts.push(p.resolve(dir, match[1]));
    } catch {}
    for (const script of scripts) if (await exists(script)) return script;
  }
  throw Error("未找到 Codex CLI，请在 DSH 运行主机安装 Codex CLI，或通过 AMR_CODEX_BIN 指定可执行文件");
}

export async function codexLaunch(options: ExecutableLookup = {}) {
  const executable = await findCodex(options);
  const script = /\.(?:m?js|cjs)$/i.test(executable);
  return { executable, command: script ? nodeExecutable() : executable, args: script ? [executable] : [],
    env: { ...process.env, ...(script ? { ELECTRON_RUN_AS_NODE: "1" } : {}) } };
}
