import http from "node:http";
import crypto from "node:crypto";
import type { Duplex } from "node:stream";
import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { existsSync, mkdirSync, createWriteStream } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface WonderCastUser {
  userName: string;
  shortName: string;
}

/**
 * 极简标准 WebSocket 服务端封装（纯 Node 原生实现，无外部第三方依赖）
 */
class MiniWebSocketServer {
  private server: http.Server;
  private onConnectCallback?: (socket: MiniWebSocket) => void;

  constructor(server: http.Server) {
    this.server = server;
    this.server.on("upgrade", (req, socket, head) => {
      this.handleUpgrade(req, socket, head);
    });
  }

  onConnection(cb: (socket: MiniWebSocket) => void) {
    this.onConnectCallback = cb;
  }

  private handleUpgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer) {
    const key = req.headers["sec-websocket-key"];
    if (!key) {
      socket.destroy();
      return;
    }
    const digest = crypto
      .createHash("sha1")
      .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
      .digest("base64");

    const headers = [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${digest}`,
      "\r\n",
    ];

    socket.write(headers.join("\r\n"));
    const ws = new MiniWebSocket(socket);
    this.onConnectCallback?.(ws);
  }

  close() {
    this.server.close();
  }
}

class MiniWebSocket {
  private socket: Duplex;
  private onMessageCallback?: (data: string) => void;
  private onCloseCallback?: () => void;

  constructor(socket: Duplex) {
    this.socket = socket;
    let buffer = Buffer.alloc(0);

    this.socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 2) {
        const byte1 = buffer[0];
        const byte2 = buffer[1];
        const opcode = byte1 & 0x0f;
        const isMasked = (byte2 & 0x80) !== 0;
        let payloadLen = byte2 & 0x7f;
        let offset = 2;

        if (payloadLen === 126) {
          if (buffer.length < offset + 2) break;
          payloadLen = buffer.readUInt16BE(offset);
          offset += 2;
        } else if (payloadLen === 127) {
          if (buffer.length < offset + 8) break;
          payloadLen = Number(buffer.readBigUInt64BE(offset));
          offset += 8;
        }

        let mask: Buffer | null = null;
        if (isMasked) {
          if (buffer.length < offset + 4) break;
          mask = buffer.subarray(offset, offset + 4);
          offset += 4;
        }

        if (buffer.length < offset + payloadLen) break;

        let payload = buffer.subarray(offset, offset + payloadLen);
        if (mask) {
          const unmasked = Buffer.alloc(payloadLen);
          for (let i = 0; i < payloadLen; i++) {
            unmasked[i] = payload[i] ^ mask[i % 4];
          }
          payload = unmasked;
        }

        buffer = buffer.subarray(offset + payloadLen);

        if (opcode === 0x8) {
          // Close frame
          this.close();
          break;
        } else if (opcode === 0x1) {
          // Text frame
          this.onMessageCallback?.(payload.toString("utf8"));
        } else if (opcode === 0x9) {
          // Ping -> Pong
          this.sendPong(payload);
        }
      }
    });

    this.socket.on("close", () => {
      this.onCloseCallback?.();
    });

    this.socket.on("error", () => {
      this.close();
    });
  }

  onMessage(cb: (data: string) => void) {
    this.onMessageCallback = cb;
  }

  onClose(cb: () => void) {
    this.onCloseCallback = cb;
  }

  send(text: string) {
    if (this.socket.destroyed) return;
    const payload = Buffer.from(text, "utf8");
    const len = payload.length;
    let header: Buffer;

    if (len < 126) {
      header = Buffer.from([0x81, len]);
    } else if (len <= 0xffff) {
      header = Buffer.alloc(4);
      header[0] = 0x81;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x81;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }

    this.socket.write(Buffer.concat([header, payload]));
  }

  private sendPong(payload: Buffer) {
    if (this.socket.destroyed) return;
    const header = Buffer.from([0x8a, payload.length]);
    this.socket.write(Buffer.concat([header, payload]));
  }

  close() {
    try {
      this.socket.end();
    } catch {}
    this.onCloseCallback?.();
  }
}

export class WonderCastDriver {
  private packageRoot: string;
  private vendorDir: string;
  private server: http.Server | null = null;
  private wss: MiniWebSocketServer | null = null;
  private clientWs: MiniWebSocket | null = null;
  private childProcess: ChildProcess | null = null;
  private port = 0;
  private startingPromise: Promise<boolean> | null = null;

  constructor(packageRoot: string) {
    this.packageRoot = packageRoot;
    this.vendorDir = join(packageRoot, "vendor");
  }

  get isConnected(): boolean {
    return Boolean(this.clientWs);
  }

  /**
   * 自动探测当前操作系统所需的投屏执行程序与运行目录
   */
  detectExecutable(): { exePath: string; cwd: string; isApp: boolean } | null {
    const isMac = process.platform === "darwin";

    // 1. 优先检查 vendor 目录
    if (isMac) {
      const macPaths = [
        join(this.vendorDir, "HikWonderCast.app", "Contents", "MacOS", "HikWonderCast"),
        join(this.vendorDir, "darwin", "HikWonderCast.app", "Contents", "MacOS", "HikWonderCast"),
        join(this.vendorDir, "HikWonderCast", "HikWonderCast.app", "Contents", "MacOS", "HikWonderCast"),
      ];
      for (const p of macPaths) {
        if (existsSync(p)) {
          return { exePath: p, cwd: join(p, "..", "..", ".."), isApp: true };
        }
      }
    } else {
      const winPaths = [
        join(this.vendorDir, "HikWonderCast", "HikWonderCast.exe"),
        join(this.vendorDir, "win32", "HikWonderCast", "HikWonderCast.exe"),
      ];
      for (const p of winPaths) {
        if (existsSync(p)) {
          return { exePath: p, cwd: join(p, ".."), isApp: false };
        }
      }
    }

    return null;
  }

  /**
   * 从 GitLab Package Registry 在线下载并自动解压投屏组件
   */
  async downloadAndInstallOnline(): Promise<{ ok: boolean; platform: string; target: string }> {
    const downloadUrl = "https://iris.hikvision.com.cn/api/v4/projects/9123/packages/generic/wondercast-kit/2.3.0/wondercast-multiplatform-kit.zip";
    
    // 从系统 git credential 获取当前用户针对 iris 的 token
    let token = "";
    try {
      const { execFileSync } = await import("node:child_process");
      const out = execFileSync("git", ["credential", "fill"], {
        input: "protocol=https\nhost=iris.hikvision.com.cn\n\n",
        encoding: "utf8"
      });
      token = out.split("\n").find(l => l.startsWith("password="))?.slice(9).trim() || "";
    } catch {}

    const headers: Record<string, string> = {};
    if (token) {
      headers["PRIVATE-TOKEN"] = token;
    }

    const res = await fetch(downloadUrl, { headers });
    if (!res.ok) {
      throw new Error(`从 GitLab 下载投屏组件包失败 (HTTP ${res.status}): ${res.statusText}`);
    }

    const arrayBuffer = await res.arrayBuffer();
    const tempZip = join(this.vendorDir, "temp-wondercast.zip");
    mkdirSync(this.vendorDir, { recursive: true });

    const { writeFile, unlink } = await import("node:fs/promises");
    await writeFile(tempZip, Buffer.from(arrayBuffer));

    try {
      const result = await this.importPackageZip(tempZip);
      return result;
    } finally {
      try { await unlink(tempZip); } catch {}
    }
  }

  /**
   * 导入跨平台投屏组件 ZIP 包并自动解压释放
   */
  async importPackageZip(zipPath: string): Promise<{ ok: boolean; platform: string; target: string }> {
    if (!existsSync(zipPath)) {
      throw new Error(`找不到导入包文件: ${zipPath}`);
    }

    mkdirSync(this.vendorDir, { recursive: true });

    // 使用系统内置 tar 解压 zip 包
    try {
      await execFileAsync("tar", ["-xf", zipPath, "-C", this.vendorDir]);
    } catch (e: any) {
      throw new Error(`解压导入包失败: ${e.message}`);
    }

    // 解压后若存在 win32 或 darwin 子目录，平铺至标准位置
    const winSub = join(this.vendorDir, "win32", "HikWonderCast");
    const stdWin = join(this.vendorDir, "HikWonderCast");
    if (existsSync(winSub) && !existsSync(stdWin)) {
      try {
        await execFileAsync("tar", ["-cf", "-", "-C", join(this.vendorDir, "win32"), "HikWonderCast"]);
      } catch {}
    }

    const detected = this.detectExecutable();
    if (!detected) {
      throw new Error(`导入包已解压，但未能识别当前系统 (${process.platform}) 所需的 HikWonderCast 运行程序`);
    }

    return { ok: true, platform: process.platform, target: detected.exePath };
  }

  async ensureStarted(userInfo: WonderCastUser): Promise<boolean> {
    if (this.isConnected) {
      return true;
    }
    if (this.startingPromise) {
      return this.startingPromise;
    }

    const execInfo = this.detectExecutable();
    if (!execInfo) {
      const platformName = process.platform === "darwin" ? "macOS (HikWonderCast.app)" : "Windows (HikWonderCast.exe)";
      throw new Error(`MISSING_PACKAGE:未检测到当前系统 [${platformName}] 的投屏组件，请导入投屏集成包 (wondercast-multiplatform-kit.zip)`);
    }

    this.startingPromise = new Promise<boolean>((resolve, reject) => {
      const cleanupServer = () => {
        try {
          this.wss?.close();
          this.server?.close();
        } catch {}
        this.wss = null;
        this.server = null;
        this.clientWs = null;
        this.startingPromise = null;
      };

      const timeout = setTimeout(() => {
        cleanupServer();
        reject(new Error("等待投屏助手连接超时（10秒）"));
      }, 10000);

      try {
        this.server = http.createServer();
        this.wss = new MiniWebSocketServer(this.server);

        this.wss.onConnection((ws) => {
          clearTimeout(timeout);
          this.clientWs = ws;
          this.startingPromise = null;

          // 握手下发用户信息
          ws.send(
            JSON.stringify({
              msgType: "screenProjection",
              msgName: "getUserInfo",
              userInfo: {
                shortName: userInfo.shortName || "user",
                userName: userInfo.userName || "用户",
                userEnglishName: userInfo.shortName || "user",
              },
              hiklinkInfo: { lang: "zh" },
            }),
          );

          ws.onMessage((data) => {
            try {
              const msg = JSON.parse(data);
              if (msg.msgName === "closeHikWonderCast") {
                // 窗口关闭
              }
            } catch {}
          });

          ws.onClose(() => {
            this.clientWs = null;
            cleanupServer();
          });

          resolve(true);
        });

        this.server.listen(0, "127.0.0.1", () => {
          const addr = this.server?.address();
          if (!addr || typeof addr === "string") {
            clearTimeout(timeout);
            cleanupServer();
            reject(new Error("无法获取投屏本地端口"));
            return;
          }
          this.port = addr.port;

          const args = [
            `hiklinkWonderCastrelease_${this.port}`,
            "release",
            "2.3.0",
          ];

          this.childProcess = spawn(execInfo.exePath, args, {
            cwd: execInfo.cwd,
            stdio: "ignore",
            detached: true,
          });

          this.childProcess.on("error", (err) => {
            clearTimeout(timeout);
            cleanupServer();
            reject(new Error(`无法拉起 HikWonderCast: ${err.message}`));
          });
        });
      } catch (err: any) {
        clearTimeout(timeout);
        cleanupServer();
        reject(err);
      }
    });

    return this.startingPromise;
  }

  async openProjection(userInfo: WonderCastUser): Promise<{ ok: boolean; message?: string }> {
    await this.ensureStarted(userInfo);
    if (!this.clientWs) {
      throw new Error("投屏助手服务连接未就绪");
    }
    this.clientWs.send(
      JSON.stringify({
        msgType: "screenProjection",
        msgName: "startHikWonderCast",
      }),
    );
    return { ok: true };
  }

  stop() {
    try {
      if (this.clientWs) {
        this.clientWs.send(
          JSON.stringify({
            msgType: "screenProjection",
            msgName: "closeHikWonderCast",
          }),
        );
        this.clientWs.close();
      }
      this.childProcess?.kill();
    } catch {}
    try {
      this.wss?.close();
      this.server?.close();
    } catch {}
    this.clientWs = null;
    this.wss = null;
    this.server = null;
    this.childProcess = null;
  }
}
