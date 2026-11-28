import { execFile } from "node:child_process";
import { mkdir, readFile, readdir, readlink, lstat, access, rename, writeFile, rm } from "node:fs/promises";
import { join, win32 } from "node:path";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import type { WorkerWait } from "./codex-503.js";
import { cleanDeadRequestBodies } from "./codex-request-body.js";
import { z } from "zod";
import { codexLaunch } from "./host-platform.js";
import { installCodex, supportsCodexInstall } from "./codex-install.js";

const retrySchema = z.object({
  enabled: z.boolean(),
  idempotentProviders: z.array(z.string().trim().min(1).max(256)).max(128).optional(),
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
/** PowerShell chosen for one Codex executor; reused while the executor stays alive. */
export type CodexShellLaunch = { shell?: PowerShell; fingerprint: string; manual?: { path: string; identity?: string }; revision: number; checkedAt: number; warning?: string };
export type CodexRuntimeStatus = { platform: string; cli: {path?: string; version?: string; origin?: "configured" | "managed" | "system"; health: "ready" | "broken" | "missing"; installable: boolean; error?: string}; retry: CodexRetryConfig; retryError?: string; config: Config; candidates: PowerShell[]; selected?: PowerShell; error?: string };
type Options = { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; arch?: string; candidates?: () => Promise<string[]>; probe?: (path: string, signal?: AbortSignal) => Promise<PowerShell>; exists?: (path: string) => Promise<boolean> };
type ManualProbe = { path: string; result: Promise<{ selected: PowerShell; error?: undefined } | { selected?: undefined; error: string }> };
type Discovery = { found: PowerShell[]; failure?: string };
const probeTimeout = 15_000;
const fallbackRecheck = 60_000;

function validPath(path: string) {
  return win32.isAbsolute(path) && /^pwsh\.exe$/i.test(win32.basename(path)) && !/[\x00-\x1f]/.test(path);
}
function reason(error: unknown) { return error instanceof Error ? error.message : String(error); }
function exists(path: string) { return access(path).then(() => true, () => false); }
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
async function probe(path: string, signal?: AbortSignal): Promise<PowerShell> {
  if (!validPath(path)) throw Error("请选择 PowerShell 7 或更高版本的 pwsh.exe 绝对路径");
  const command = '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); @{ path = (Join-Path $PSHOME "pwsh.exe"); version = $PSVersionTable.PSVersion.ToString() } | ConvertTo-Json -Compress';
  const output = await new Promise<string>((resolve, reject) => execFile(path,
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command],
    { signal, windowsHide: true, timeout: probeTimeout, maxBuffer: 8192, encoding: "utf8" },
    (error, stdout) => error ? reject(Error("PowerShell 路径不可用（" + (error.killed ? probeTimeout / 1000 + " 秒内未响应" : "启动失败" + (error.code !== undefined ? " " + error.code : "")) + "），请重新检测或选择路径")) : resolve(stdout)));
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
  let failure: string | undefined;
  for (const root of new Set(roots)) {
    try { for (const entry of (await readdir(root, { withFileTypes: true })).slice(0, 64)) if (entry.isDirectory()) paths.push(win32.join(root, entry.name, "pwsh.exe")); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") failure ??= reason(error); }
  }
  const unique = [...new Map(paths.map(p => [p.toLowerCase(), p])).values()].slice(0, 128);
  // Most PATH entries contain no pwsh.exe. Check the files before starting processes.
  const present = await Promise.all(unique.map(path => access(path).then(() => true, () => false)));
  const existing = unique.filter((_, i) => present[i]);
  // Store aliases are links to one package executable; probe each installation once.
  const targets = await Promise.all(existing.map(async path => {
    const link = await readlink(path).catch(() => undefined);
    const target = link ? win32.resolve(win32.dirname(path), link) : path;
    return win32.toNamespacedPath(target).toLowerCase();
  }));
  return { paths: existing.filter((_, i) => targets.indexOf(targets[i]!) === i), failure };
}

// File identity also detects a replaced Store alias while its old PSHOME remains installed.
async function entryIdentity(path: string) {
  const stat = await lstat(path, { bigint: true }).catch(() => undefined);
  return stat && [stat.dev, stat.ino, stat.ctimeNs, stat.size, await readlink(path).catch(() => "")].join("/");
}

function waitForProbe<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

/** Local plugin preference. No global PATH, Terminal defaults or Codex config are changed. */
export class CodexRuntime {
  readonly terminals = new Map<string, import("./codex-terminals.js").CodexTerminals>();
  private retryValue: CodexRetryConfig = defaultRetry;
  private cleanupError?: string;
  private retryLoaded?: Promise<void>;
  private retryError?: string;
  private retryDisabled = new AbortController();
  readonly bodyRoot: string;
  workerWait?: (sessionId: string, canYield: () => boolean) => WorkerWait | undefined;
  private waits = new Map<string, () => void>();
  registerWait(id: string, stop: () => void) {
    this.waits.set(id, stop);
    return () => { this.waits.delete(id); };
  }
  hasWait(id: string) { return this.waits.has(id); }
  stopWait(id: string) {
    const stop = this.waits.get(id);
    stop?.();
    return { stopped: Boolean(stop) };
  }
  private installation?: Promise<void>;
  private readonly platform;
  private readonly env;
  private discovery?: { revision: number; at: number; value: Promise<Discovery>; control: AbortController; waiting: number; complete: boolean };
  private installRevision = 0;
  get cliPreference() { return [this.env.AMR_CODEX_BIN, this.installRevision]; }
  private revision = 0;
  private writes: Promise<unknown> = Promise.resolve();
  constructor(private root: string, private options: Options = {}) {
    this.bodyRoot = join(root, "codex-requests");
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
  cliLaunch() {
    return codexLaunch({ platform: this.platform, arch: this.options.arch, env: this.env, managedRoot: this.root });
  }
  private cliProbe?: { at: number; result: Promise<CodexRuntimeStatus["cli"]> };
  cliStatus(refresh = false) {
    if (refresh || !this.cliProbe || Date.now() - this.cliProbe.at > 15_000)
      this.cliProbe = { at: Date.now(), result: this.probeCli() };
    return this.cliProbe.result;
  }
  private async probeCli(): Promise<CodexRuntimeStatus["cli"]> {
    const arch = this.options.arch ?? process.arch;
    const installable = supportsCodexInstall(this.platform, arch);
    let launch;
    try { launch = await this.cliLaunch(); }
    catch {
      return { health: "missing", installable, ...(this.env.AMR_CODEX_BIN ? { path: this.env.AMR_CODEX_BIN, origin: "configured", error: "指定的 CLI 路径不可用。" } : {}) };
    }
    const entry = { path: launch.executable, origin: launch.origin };
    try {
      const { stdout } = await promisify(execFile)(launch.command, [...launch.args, "--version"], {
        env: launch.env, timeout: 5000, windowsHide: true, maxBuffer: 8192,
      });
      const match = /^codex-cli (\d+\.\d+\.\d+[\w.+-]*)$/.exec(stdout.trim());
      if (match) return { ...entry, health: "ready", version: match[1], installable: false };
    } catch { /* Expose a repair action for an existing but unusable executable. */ }
    return { ...entry, health: "broken", installable, error: "Codex CLI 版本检测失败，可安装插件专用副本进行修复。" };
  }
  async install() {
    this.installation ??= (async () => {
      const current = await this.cliStatus(true);
      if (current.health === "ready") return;
      if (!current.installable) throw Error(current.error ?? "此主机暂不支持自动安装 Codex CLI");
      await installCodex(this.root, this.platform, this.options.arch ?? process.arch, this.env.AMR_CODEX_BIN);
      this.installRevision++;
      if ((await this.cliStatus(true)).health !== "ready") throw Error("安装完成后 CLI 仍无法启动，请重新检测");
    })().finally(() => { this.installation = undefined; });
    await this.installation;
    return this.status();
  }
  async cleanRequests() {
    try { await cleanDeadRequestBodies(this.bodyRoot); this.cleanupError = undefined; }
    catch { this.cleanupError = "未能清理上次退出留下的加密暂存文件。请检查插件数据目录权限后重新检测。"; }
  }
  private async config(): Promise<Config> {
    try { return powershellConfigSchema.parse(JSON.parse(await readFile(join(this.root, "codex-runtime.json"), "utf8"))); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return { mode: "auto" }; throw Error("PowerShell 设置无法读取，请重新保存设置"); }
  }
  private async scan(signal: AbortSignal, manual?: ManualProbe): Promise<Discovery> {
    const entries = this.options.candidates ? { paths: await this.options.candidates(), failure: undefined } : await candidates(this.env);
    const found = new Map<string, PowerShell>();
    let failure = entries.failure;
    for (let i = 0; i < entries.paths.length; i += 8) {
      signal.throwIfAborted();
      const results = await Promise.allSettled(entries.paths.slice(i, i + 8).map(async path => {
        if (manual && path.toLowerCase() === manual.path.toLowerCase()) {
          const result = await manual.result;
          if (result.selected) return result.selected;
          throw Error(result.error);
        }
        return this.probeShell(path, signal);
      }));
      for (const result of results) {
        if (result.status === "fulfilled") found.set(result.value.path.toLowerCase(), result.value);
        else failure ??= reason(result.reason);
      }
    }
    return { found: [...found.values()].sort(newest), failure };
  }
  private async probeShell(path: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    return validated(await (this.options.probe ?? probe)(path, signal));
  }
  private checkManual(path: string, signal?: AbortSignal): ManualProbe {
    const result = this.probeShell(path, signal).then(selected => ({ selected }),
      error => ({ error: "所选 PowerShell 路径不可用：" + reason(error) }));
    return { path, result };
  }
  private async discover(refresh: boolean, signal?: AbortSignal, manual?: ManualProbe) {
    signal?.throwIfAborted();
    let entry = this.discovery;
    const stale = entry?.complete && Date.now() - entry.at >= fallbackRecheck;
    if (!entry || entry.revision !== this.revision || stale || (refresh && entry.complete)) {
      const control = new AbortController();
      const value = this.scan(control.signal, manual).catch(error => ({ found: [], failure: reason(error) }));
      const current = { revision: this.revision, at: Date.now(), value, control, waiting: 0, complete: false };
      this.discovery = entry = current;
      void value.then(result => {
        current.complete = true;
        current.at = Date.now();
        if (!result.found.length && this.discovery === current) this.discovery = undefined;
      });
    }
    entry.waiting++;
    try { return await waitForProbe(entry.value, signal); }
    finally {
      if (--entry.waiting === 0 && !entry.complete) {
        if (this.discovery === entry) this.discovery = undefined;
        entry.control.abort();
      }
    }
  }
  settingsStatus(refresh = false) { return this.readSettings(refresh); }
  private async readSettings(refresh: boolean, saved?: ManualProbe): Promise<Omit<CodexRuntimeStatus, "cli">> {
    if (refresh) this.revision++;
    if (refresh && this.cleanupError) await this.cleanRequests();
    const [shell] = await Promise.all([this.shellStatus(refresh, true, undefined, saved), this.loadRetry()]);
    const retryError = [this.retryError, this.cleanupError].filter(Boolean).join(" ");
    return { ...shell, retry: { ...this.retryValue }, ...(retryError ? { retryError } : {}) };
  }
  status(refresh = false) { return this.readStatus(refresh); }
  private async readStatus(refresh: boolean, saved?: ManualProbe): Promise<CodexRuntimeStatus> {
    const [settings, cli] = await Promise.all([this.readSettings(refresh, saved), this.cliStatus(refresh)]);
    return { ...settings, cli };
  }
  private async shellStatus(refresh = false, manualList = true, signal?: AbortSignal, saved?: ManualProbe): Promise<Omit<CodexRuntimeStatus, "cli" | "retry" | "retryError">> {
    await this.writes.catch(() => {});
    if (this.platform !== "win32") return { platform: this.platform, config: { mode: "auto" }, candidates: [] };
    const config = await this.config();
    signal?.throwIfAborted();
    const manual = config.mode === "manual" ? (saved?.path === config.path ? saved : this.checkManual(config.path, signal)) : undefined;
    const { found, failure } = manualList || !manual ? await this.discover(refresh, signal, manual) : { found: [], failure: undefined };
    if (manual) return { platform: this.platform, config, candidates: found, ...await manual.result };
    if (found[0]) return { platform: this.platform, config, candidates: found, selected: found[0] };
    return { platform: this.platform, config, candidates: found, error: failure
      ? "PowerShell 7 检测失败：" + failure
      : "未找到可用的 PowerShell 7，请先安装或填写 pwsh.exe 路径" };
  }
  async configure(value: unknown) {
    const config = powershellConfigSchema.parse(value);
    let saved: ManualProbe | undefined;
    const operation = this.writes.catch(() => {}).then(async () => {
      if (this.platform !== "win32") throw Error("PowerShell 设置仅适用于 Windows 主机");
      if (config.mode === "manual") {
        if (!validPath(config.path)) throw Error("请选择 PowerShell 7 或更高版本的 pwsh.exe 绝对路径");
        saved = this.checkManual(config.path);
        const check = await saved.result;
        if (!check.selected) throw Error(check.error);
      }
      await saveConfig(this.root, "codex-runtime.json", config);
      this.revision++;
      this.discovery = undefined;
    });
    this.writes = operation;
    await operation;
    return this.readStatus(false, saved);
  }
  /**
   * Choose the PowerShell for a Codex executor. An idle executor keeps its shell without a
   * new process probe until settings or detection change, or its pwsh.exe disappears.
   */
  async launch(current?: CodexShellLaunch, signal?: AbortSignal): Promise<CodexShellLaunch> {
    signal?.throwIfAborted();
    return waitForProbe(this.selectShell(current, signal), signal);
  }
  private async selectShell(current?: CodexShellLaunch, signal?: AbortSignal): Promise<CodexShellLaunch> {
    await Promise.all([this.writes.catch(() => {}), this.loadRetry()]);
    signal?.throwIfAborted();
    const revision = this.revision;
    if (this.platform !== "win32") return current ?? { fingerprint: "null", revision, checkedAt: Date.now() };
    const present = this.options.exists ?? exists;
    const shellExists = current?.shell && await present(current.shell.path);
    if (current && current.revision === revision && (!current.shell || shellExists)
        && (!current.warning || Date.now() - current.checkedAt < fallbackRecheck)) {
      const entry = current.manual;
      if (!entry || (await present(entry.path) && entry.identity === await entryIdentity(entry.path))) return current;
    }

    // A previously verified automatic candidate may have been uninstalled since discovery.
    const cached = this.discovery?.complete ? this.discovery : undefined;
    let status = await this.shellStatus(Boolean(current?.shell && !shellExists), false, signal);
    if (cached && this.discovery === cached && status.config.mode === "auto" && status.selected && !await present(status.selected.path))
      status = await this.shellStatus(true, false, signal);
    signal?.throwIfAborted();
    if (status.config.mode === "manual" && !status.selected) throw Error(status.error);
    const shell = status.selected ?? (shellExists ? current?.shell : undefined);
    const manual = status.config.mode === "manual" ? { path: status.config.path, identity: await entryIdentity(status.config.path) } : undefined;
    const result: CodexShellLaunch = { shell, manual, fingerprint: JSON.stringify(shell ?? null), revision, checkedAt: Date.now() };
    if (status.error) result.warning = status.error + (shell ? "。继续使用当前 PowerShell " + shell.version : "。本轮未指定 PowerShell，由 Codex 按主机默认环境运行");
    return result;
  }
}

export function powershellEnvironment(env: NodeJS.ProcessEnv, path: string): NodeJS.ProcessEnv {
  const result = { ...env };
  const key = Object.keys(result).find(k => k.toLowerCase() === "path");
  const current = key ? result[key] : "";
  for (const name of Object.keys(result)) if (name.toLowerCase() === "path") delete result[name];
  return { ...result, PATH: win32.dirname(path) + (current ? ";" + current : ""), PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" };
}
