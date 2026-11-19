import { execFile } from "node:child_process";
import { mkdir, readFile, readdir, rename, writeFile, rm } from "node:fs/promises";
import { join, win32 } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { findCodex } from "./host-platform.js";
import { installCodex, supportsCodexInstall } from "./codex-install.js";

const retrySchema = z.object({
  enabled: z.boolean(),
  intervalSeconds: z.number().int().min(1).max(3600),
}).strict();
export type CodexRetryConfig = z.infer<typeof retrySchema>;
const defaultRetry: CodexRetryConfig = { enabled: false, intervalSeconds: 15 };

async function saveConfig(root: string, name: string, value: unknown) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const file = join(root, name), temporary = file + "." + randomUUID() + ".tmp";
  try { await writeFile(temporary, JSON.stringify(value), { mode: 0o600 }); await rename(temporary, file); }
  finally { await rm(temporary, { force: true }); }
}

export const powershellConfigSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("auto") }).strict(),
  z.object({ mode: z.literal("manual"), path: z.string().trim().min(1).max(2048) }).strict(),
]);
type Config = z.infer<typeof powershellConfigSchema>;
export type PowerShell = { path: string; version: string };
export type CodexRuntimeStatus = { platform: string; cli: {path?: string; installable: boolean; error?: string}; retry: CodexRetryConfig; retryError?: string; config: Config; candidates: PowerShell[]; selected?: PowerShell; error?: string };
type Options = { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; arch?: string; candidates?: () => Promise<string[]>; probe?: (path: string) => Promise<PowerShell> };

function validPath(path: string) {
  return win32.isAbsolute(path) && /^pwsh\.exe$/i.test(win32.basename(path)) && !/[\x00-\x1f]/.test(path);
}
function version(value: string) { return /^(\d+)\.(\d+)\.(\d+)(.*)$/.exec(value); }
function validated(shell: PowerShell): PowerShell {
  if (!validPath(shell.path) || !version(shell.version) || Number(version(shell.version)![1]) < 7) throw Error("请选择有效的 PowerShell 7 或更高版本 pwsh.exe 路径");
  return shell;
}
function newest(a: PowerShell, b: PowerShell) {
  const av = version(a.version)!, bv = version(b.version)!;
  // Prefer released versions; preview builds remain available for explicit selection.
  if (Boolean(av[4]) !== Boolean(bv[4])) return av[4] ? 1 : -1;
  for (const i of [1, 2, 3]) if (Number(av[i]) !== Number(bv[i])) return Number(bv[i]) - Number(av[i]);
  return b.version.localeCompare(a.version, undefined, { numeric: true }) || a.path.localeCompare(b.path);
}
async function probe(path: string): Promise<PowerShell> {
  if (!validPath(path)) throw Error("请选择 PowerShell 7 或更高版本的 pwsh.exe 绝对路径");
  const command = '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); @{ path = (Join-Path $PSHOME "pwsh.exe"); version = $PSVersionTable.PSVersion.ToString() } | ConvertTo-Json -Compress';
  const output = await new Promise<string>((resolve, reject) => execFile(path,
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command],
    { windowsHide: true, timeout: 5000, maxBuffer: 8192, encoding: "utf8" },
    (error, stdout) => error ? reject(Error("PowerShell 路径不可用，请重新检测或选择路径")) : resolve(stdout)));
  return validated(z.object({ path: z.string(), version: z.string() }).parse(JSON.parse(output.replace(/^\uFEFF/, "").trim())));
}
async function candidates(env: NodeJS.ProcessEnv) {
  const get = (key: string) => Object.entries(env).find(([name]) => name.toLowerCase() === key.toLowerCase())?.[1];
  const paths = (get("PATH") ?? "").split(";").map(p => p.trim().replace(/^"|"$/g, "")).filter(win32.isAbsolute).map(p => win32.join(p, "pwsh.exe"));
  const roots = [get("ProgramFiles"), get("ProgramW6432"), get("ProgramFiles(x86)")].filter((p): p is string => !!p).map(p => win32.join(p, "PowerShell"));
  if (get("LOCALAPPDATA")) {
    paths.push(win32.join(get("LOCALAPPDATA")!, "Microsoft", "WindowsApps", "pwsh.exe"));
    roots.push(win32.join(get("LOCALAPPDATA")!, "Microsoft", "PowerShell"));
  }
  for (const root of new Set(roots)) {
    try { for (const entry of (await readdir(root, { withFileTypes: true })).slice(0, 64)) if (entry.isDirectory()) paths.push(win32.join(root, entry.name, "pwsh.exe")); }
    catch (error) { if (!["ENOENT", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error; }
  }
  return [...new Map(paths.map(p => [p.toLowerCase(), p])).values()].slice(0, 128);
}

/** Local plugin preference. No global PATH, Terminal defaults or Codex config are changed. */
export class CodexRuntime {
  private retryValue: CodexRetryConfig = defaultRetry;
  private retryLoaded?: Promise<void>;
  private retryError?: string;
  private retryDisabled = new AbortController();
  private installation?: Promise<void>;
  private readonly platform;
  private readonly env;
  private discovery?: { at: number; value: Promise<PowerShell[]> };
  private writes: Promise<unknown> = Promise.resolve();
  constructor(private root: string, private options: Options = {}) {
    this.platform = options.platform ?? process.platform;
    this.env = options.env ?? process.env;
  }
  private loadRetry() {
    return this.retryLoaded ??= readFile(join(this.root, "codex-retry.json"), "utf8")
      .then(raw => { this.retryValue = retrySchema.parse(JSON.parse(raw)); })
      .catch(error => {
        if (error.code === "ENOENT") return;
        this.retryError = "503 重试设置无法读取，当前已关闭自动重试。重新保存可修复设置。";
      });
  }
  get retry() { return { ...this.retryValue, disabled: this.retryDisabled.signal }; }
  async configureRetry(value: unknown) {
    const config = retrySchema.parse(value);
    const operation = this.writes.catch(() => {}).then(async () => {
      await this.loadRetry();
      await saveConfig(this.root, "codex-retry.json", config);
      this.retryValue = config;
      this.retryError = undefined;
      if (!config.enabled) { this.retryDisabled.abort(); this.retryDisabled = new AbortController(); }
    });
    this.writes = operation;
    await operation;
    return this.status();
  }
  private async cli(): Promise<CodexRuntimeStatus["cli"]> {
    const arch = this.options.arch ?? process.arch;
    try {
      const path = await findCodex({ platform: this.platform, arch, env: this.env, managedRoot: this.root });
      return { path, installable: false };
    } catch {
      return { installable: supportsCodexInstall(this.platform, arch),
        ...(this.env.AMR_CODEX_BIN ? { error: "AMR_CODEX_BIN 指定的 CLI 无法使用，请修正路径或安装插件专用 CLI。" } : {}) };
    }
  }
  async install() {
    this.installation ??= (async () => {
      const current = await this.cli();
      if (current.path) return;
      if (!current.installable) throw Error(current.error ?? "此主机暂不支持自动安装 Codex CLI");
      try { await installCodex(this.root, this.platform, this.options.arch ?? process.arch); }
      catch (error) { if (!(await this.cli()).path) throw error; }
    })().finally(() => { this.installation = undefined; });
    await this.installation;
    return this.status();
  }
  private async config(): Promise<Config> {
    try { return powershellConfigSchema.parse(JSON.parse(await readFile(join(this.root, "codex-runtime.json"), "utf8"))); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return { mode: "auto" }; throw Error("PowerShell 设置无法读取，请重新保存设置"); }
  }
  private async discover(refresh: boolean) {
    if (refresh || !this.discovery || Date.now() - this.discovery.at > 60_000) this.discovery = { at: Date.now(), value: (async () => {
      const found: PowerShell[] = [], paths = await (this.options.candidates?.() ?? candidates(this.env));
      // Bound simultaneous process probes, including unavailable Store aliases.
      for (let i = 0; i < paths.length; i += 8) {
        const results = await Promise.allSettled(paths.slice(i, i + 8).map(p => (this.options.probe ?? probe)(p).then(validated)));
        for (const result of results) if (result.status === "fulfilled") found.push(result.value);
      }
      return [...new Map(found.map(p => [p.path.toLowerCase(), p])).values()].sort(newest);
    })() };
    return this.discovery.value;
  }
  async status(refresh = false): Promise<CodexRuntimeStatus> {
    const [shell, cli] = await Promise.all([this.shellStatus(refresh), this.cli(), this.loadRetry()]);
    return { ...shell, cli, retry: { ...this.retryValue }, ...(this.retryError ? { retryError: this.retryError } : {}) };
  }
  private async shellStatus(refresh = false): Promise<Omit<CodexRuntimeStatus, "cli" | "retry" | "retryError">> {
    await this.writes.catch(() => {});
    const config = await this.config();
    if (this.platform !== "win32") return { platform: this.platform, config, candidates: [] };
    const found = await this.discover(refresh);
    try {
      const selected = config.mode === "manual" ? validated(await (this.options.probe ?? probe)(config.path)) : found[0];
      if (!selected) throw Error("未找到可用的 PowerShell 7，请先安装或填写 pwsh.exe 路径");
      return { platform: this.platform, config, candidates: found, selected };
    } catch { return { platform: this.platform, config, candidates: found, error: config.mode === "manual" ? "所选 PowerShell 路径不可用，请重新检测或切换路径" : "未找到可用的 PowerShell 7，请先安装或填写 pwsh.exe 路径" }; }
  }
  async configure(value: unknown) {
    const config = powershellConfigSchema.parse(value);
    const operation = this.writes.catch(() => {}).then(async () => {
      if (this.platform !== "win32") throw Error("PowerShell 设置仅适用于 Windows 主机");
      if (config.mode === "manual") {
        if (!validPath(config.path)) throw Error("请选择 PowerShell 7 或更高版本的 pwsh.exe 绝对路径");
        validated(await (this.options.probe ?? probe)(config.path));
      }
      await saveConfig(this.root, "codex-runtime.json", config);
    });
    this.writes = operation;
    await operation;
    return this.status();
  }
  async launch() {
    let [status] = await Promise.all([this.shellStatus(), this.loadRetry()]);
    if (status.error) throw Error(status.error);
    // Re-probe even a cached automatic candidate before launching a new turn.
    let verified: PowerShell | undefined;
    if (status.selected) {
      try { verified = validated(await (this.options.probe ?? probe)(status.selected.path)); }
      catch {
        if (status.config.mode === "manual") throw Error("所选 PowerShell 路径不可用，请重新检测或切换路径");
        status = await this.shellStatus(true);
        if (!status.selected || status.error) throw Error(status.error ?? "未找到可用的 PowerShell 7");
        verified = validated(await (this.options.probe ?? probe)(status.selected.path));
      }
    }
    return { shell: verified, fingerprint: JSON.stringify(verified ?? null),
      env: verified ? powershellEnvironment(this.env, verified.path) : this.env };
  }
}

export function powershellEnvironment(env: NodeJS.ProcessEnv, path: string): NodeJS.ProcessEnv {
  const result = { ...env };
  const key = Object.keys(result).find(k => k.toLowerCase() === "path");
  const current = key ? result[key] : "";
  for (const name of Object.keys(result)) if (name.toLowerCase() === "path") delete result[name];
  return { ...result, PATH: win32.dirname(path) + (current ? ";" + current : ""), PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" };
}
