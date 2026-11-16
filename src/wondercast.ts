import { hostPlatform } from "./host-platform.js";
import { platformInfo } from "./platform.js";
import http from "node:http";
import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { WebSocket, WebSocketServer } from "ws";
import { CAST_PACKAGE, CastError, castInstallDir, castSupported, installCastPackage } from "./cast-package.js";

export interface WonderCastUser { userName: string; shortName: string; }
interface DriverOptions {
  platform: string;
  arch: string;
  install: typeof installCastPackage;
  launch: (file: string, args: string[], options: SpawnOptions) => ChildProcess;
  startupTimeoutMs: number;
}
interface RunningCast {
  server: http.Server;
  wss: WebSocketServer;
  ws?: WebSocket;
  child?: ChildProcess;
  closed: boolean;
  reject?: (error: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
}

/** Owns only the component it starts; stop never kills the desktop or official HikLink. */
export class WonderCastDriver {
  private options: DriverOptions;
  private run?: RunningCast;
  private starting?: Promise<boolean>;
  private installing?: Promise<void>;
  private online?: Promise<{ ok: true }>;
  private abort = new AbortController();
  private cleanups = new Set<Promise<void>>();
  constructor(private dataRoot: string, options: Partial<DriverOptions> = {}) {
    this.options = { platform: hostPlatform.platform, arch: hostPlatform.arch,
      install: installCastPackage, launch: spawn, startupTimeoutMs: 10_000, ...options };
  }
  get isConnected() { return this.run?.ws?.readyState === WebSocket.OPEN; }
  status() {
    const { platform, arch } = this.options;
    const supported = castSupported(platform, arch);
    return { platform, arch, supported, installed: supported && !!this.detectExecutable(),
      downloadAvailable: supported, downloadUrl: CAST_PACKAGE.url, releaseUrl: CAST_PACKAGE.releaseUrl,
      message: supported ? undefined : platformInfo(platform, arch).mac
        ? "当前发布包尚未提供真正的 macOS 投屏组件，不能在 Mac 上下载安装；需补齐并验证官方 Mac 组件。"
        : `当前发布包暂不支持此系统或架构（${platform}/${arch}）。` };
  }
  detectExecutable(): { exePath: string; cwd: string; isApp: false } | null {
    if (!castSupported(this.options.platform, this.options.arch)) return null;
    const cwd = castInstallDir(this.dataRoot);
    const exePath = join(cwd, "HikWonderCast.exe");
    try {
      const receipt = JSON.parse(readFileSync(join(cwd, "installed.json"), "utf8"));
      if (receipt.sha256 !== CAST_PACKAGE.sha256 || receipt.version !== CAST_PACKAGE.version) return null;
      for (const name of ["HikWonderCast.exe", "Qt5Core.dll", "Qt5Gui.dll", "Qt5Widgets.dll", "platforms/qwindows.dll"])
        if (!statSync(join(cwd, name)).isFile()) return null;
      return { exePath, cwd, isApp: false };
    } catch { return null; }
  }
  private requireSupported() {
    const s = this.status();
    if (!s.supported) throw new CastError("UNSUPPORTED_PLATFORM", s.message!);
    if (this.abort.signal.aborted) throw new CastError("STOPPED", "投屏服务已停止，请刷新后重试。");
  }
  async downloadAndInstallOnline(): Promise<void> {
    this.requireSupported();
    if (this.detectExecutable()) return;
    if (this.installing) return this.installing;
    const operation = this.options.install(this.dataRoot, this.abort.signal);
    this.installing = operation;
    try { await operation; }
    finally { if (this.installing === operation) this.installing = undefined; }
  }
  /** One user action installs, handshakes and opens the window, without another confirmation. */
  async downloadAndOpen(user: WonderCastUser): Promise<{ ok: true }> {
    if (this.online) return this.online;
    const operation = (async () => {
      await this.downloadAndInstallOnline();
      return this.openProjection(user);
    })();
    this.online = operation;
    try { return await operation; }
    finally { if (this.online === operation) this.online = undefined; }
  }
  async ensureStarted(user: WonderCastUser): Promise<boolean> {
    this.requireSupported();
    if (this.isConnected) return true;
    if (this.starting) return this.starting;
    const executable = this.detectExecutable();
    if (!executable) throw new CastError("MISSING_PACKAGE", "未安装会议投屏组件，请点击“下载并投屏”。");
    const operation = this.start(executable, user);
    this.starting = operation;
    try { return await operation; }
    finally { if (this.starting === operation) this.starting = undefined; }
  }
  private start(executable: { exePath: string; cwd: string }, user: WonderCastUser): Promise<boolean> {
    const server = http.createServer((_req, res) => { res.writeHead(404); res.end(); });
    const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024, perMessageDeflate: false });
    const run: RunningCast = { server, wss, closed: false };
    this.run = run;
    return new Promise<boolean>((resolve, reject) => {
      const fail = (error: Error) => this.closeRun(run, error);
      run.reject = reject;
      run.timer = setTimeout(() => fail(new CastError("START_TIMEOUT", "等待投屏助手连接超时，请检查系统是否阻止了投屏组件启动后重试。")), this.options.startupTimeoutMs);
      server.on("error", () => fail(new CastError("START_FAILED", "无法建立本地投屏连接，请重试。")));
      wss.on("error", () => fail(new CastError("START_FAILED", "本地投屏连接失败，请重试。")));
      server.on("upgrade", (req, socket, head) => {
        // Native helper sends no Origin. Never let a website claim this local socket.
        if (run.closed || run.ws || !run.child || req.headers.origin || req.url !== "/hiklinkWonderCastrelease" ||
            !["127.0.0.1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "")) {
          socket.destroy(); return;
        }
        wss.handleUpgrade(req, socket, head, ws => {
          if (run.closed || run.ws) { ws.terminate(); return; }
          run.ws = ws;
          ws.on("error", () => fail(new CastError("CONNECTION_CLOSED", "投屏组件连接已中断，请重试。")));
          ws.on("close", () => this.closeRun(run, new CastError("CONNECTION_CLOSED", "投屏组件已退出，请重试。")));
          ws.send(JSON.stringify({ msgType: "screenProjection", msgName: "getUserInfo",
            userInfo: { shortName: user.shortName || "user", userName: user.userName || "用户", userEnglishName: user.shortName || "user" },
            hiklinkInfo: { lang: "zh" } }), error => {
            if (error) { fail(new CastError("START_FAILED", "投屏助手握手失败，请重试。")); return; }
            if (run.closed) return;
            clearTimeout(run.timer);
            run.reject = undefined;
            resolve(true);
          });
        });
      });
      server.listen(0, "127.0.0.1", () => {
        if (run.closed) return;
        const address = server.address();
        if (!address || typeof address === "string") { fail(new CastError("START_FAILED", "无法获取本地投屏端口。")); return; }
        try {
          run.child = this.options.launch(executable.exePath,
            [`hiklinkWonderCastrelease_${address.port}`, "release", CAST_PACKAGE.version],
            { cwd: executable.cwd, stdio: "ignore", windowsHide: false });
          run.child.on("error", () => fail(new CastError("START_FAILED", "无法启动投屏程序，请检查系统安全提示或重新安装组件。")));
          run.child.on("exit", () => this.closeRun(run, new CastError("COMPONENT_EXITED", "投屏组件已退出，请检查系统安全提示后重试。")));
        } catch { fail(new CastError("START_FAILED", "无法启动投屏程序，请重试。")); }
      });
    });
  }
  async openProjection(user: WonderCastUser): Promise<{ ok: true }> {
    await this.ensureStarted(user);
    const ws = this.run?.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) throw new CastError("CONNECTION_CLOSED", "投屏助手尚未就绪，请重试。");
    await new Promise<void>((resolve, reject) => ws.send(JSON.stringify({ msgType: "screenProjection", msgName: "startHikWonderCast" }),
      error => error ? reject(new CastError("CONNECTION_CLOSED", "发送投屏指令失败，请重试。")) : resolve()));
    return { ok: true };
  }
  private closeRun(run: RunningCast, error: Error) {
    if (run.closed) return;
    run.closed = true;
    clearTimeout(run.timer);
    run.reject?.(error);
    run.reject = undefined;
    run.ws?.terminate();
    run.wss.close();
    run.server.close();
    run.server.closeAllConnections();
    if (run.child) {
      const task = this.terminateChild(run.child);
      this.cleanups.add(task);
      void task.then(() => this.cleanups.delete(task), () => this.cleanups.delete(task));
    }
    if (this.run === run) this.run = undefined;
  }
  private async terminateChild(child: ChildProcess): Promise<void> {
    if (child.exitCode !== null || child.signalCode !== null) return;
    if (!hostPlatform.windows || !child.pid) { child.kill(); return; }
    // The Windows helper starts HChangeSoundCard/vscman children. Kill ONLY the
    // live PID we spawned and its descendants, never by image name or desktop PID.
    await new Promise<void>(resolve => {
      const killer = spawn(join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe"),
        ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      const timer = setTimeout(() => { killer.kill(); child.kill(); resolve(); }, 5000);
      const finish = (failed: boolean) => { clearTimeout(timer); if (failed) child.kill(); resolve(); };
      killer.once("error", () => finish(true));
      killer.once("exit", code => finish(code !== 0));
    });
  }
  async stop(): Promise<void> {
    this.abort.abort();
    if (this.run) this.closeRun(this.run, new CastError("STOPPED", "投屏服务已停止。"));
    await Promise.allSettled([...this.cleanups]);
  }
}
