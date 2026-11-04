import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile, rename, chmod } from "node:fs/promises";
import { join, dirname, basename } from "node:path";
import type { Attachment, Chat, Message } from "./types.js";

function resolveNodeExecutable(execPath: string = process.execPath): string {
  if (process.platform === "win32") {
    const base = basename(execPath).toLowerCase();
    if (base.startsWith("node")) return execPath;
    const dshDir = dirname(execPath);
    const candidates = [
      join(dshDir, "resources", "runtime", "primary-runtime", "dependencies", "node", "bin", "node.exe"),
      join(dshDir, "resources", "runtime", "bin", "node.exe"),
      join(dshDir, "node.exe"),
    ];
    for (const c of candidates) {
      if (existsSync(c)) return c;
    }
  }
  return execPath;
}

export class IntegrationError extends Error {
  constructor(
    message: string,
    public kind: "auth" | "network" | "protocol" | "permission" = "protocol",
  ) {
    super(message);
  }
}
export function rows(payload: any): any[] {
  const data = payload?.data ?? payload;
  if (Array.isArray(data)) return data;
  for (const key of ["items", "list", "records", "syncList", "nodes"])
    if (Array.isArray(data?.[key])) return data[key];
  throw new IntegrationError("接口未返回预期列表；同步游标未推进");
}
export function timeValue(value: unknown): number {
  if (typeof value === "number") return value < 1e12 ? value * 1000 : value;
  if (typeof value === "string" && /^\d+$/.test(value))
    return timeValue(Number(value));
  const text = String(value ?? "");
  return (
    Date.parse(
      /^\d{4}-\d\d-\d\d \d\d:/.test(text)
        ? text.replace(" ", "T") + "+08:00"
        : text,
    ) || 0
  );
}
function messageText(value: unknown) {
  if (typeof value !== "string") return "";
  try {
    const v = JSON.parse(value);
    if (typeof v.text === "string") return v.text;
    if (typeof v.content === "string") return v.content;
    if (typeof v.name === "string") return v.name;
    if (v.emoticonDesc) return "[表情] " + String(v.emoticonDesc);
    if (Array.isArray(v.members))
      return (
        "群成员更新：" +
        v.members
          .map((m: any) => m.username ?? m.uid ?? "")
          .filter(Boolean)
          .join("、")
      );
    return "[系统消息]";
  } catch {
    return value;
  }
}
export function normalizeChats(payload: unknown): Chat[] {
  return rows(payload)
    .filter((r) => r.chatNo != null)
    .map((r) => ({
      id: String(r.chatNo),
      name: String(r.chatName || r.chatNo),
      kind:
        r.chatType === "GROUP"
          ? "group"
          : r.chatType === "FILE_HELPER"
            ? "file-helper"
            : r.chatType === "SINGLE"
              ? "direct"
              : "service",
      lastTime: timeValue(r.lastChatTime ?? r.lastMessageTime ?? r.gmtModified),
      latestSeq: Number(r.msgCurrSeq ?? r.maxId ?? 0),
      preview: messageText(
        r.lastMsgContent ?? r.lastMessage?.content ?? r.content ?? "",
      ),
      unread: Number(r.unreadCount ?? 0),
    }));
}
export function normalizeMessages(
  payload: unknown,
  chatId: string,
  username: string,
): Message[] {
  return rows(payload)
    .filter((r) => r.removeStatus !== true && r.removeStatus !== "Y")
    .map((r) => {
      const seq = Number(r.seqId);
      if (!Number.isSafeInteger(seq) || seq < 1)
        throw new IntegrationError("消息序号无效，未推进同步游标");
      const senderId = String(
        r.senderUid ?? r.senderUsername ?? r.createUid ?? "",
      );
      let attachment: Attachment | undefined;
      if (["file", "image"].includes(r.msgType)) {
        try {
          const c =
            typeof r.content === "string" ? JSON.parse(r.content) : r.content;
          const fileId = c?.fileId ?? c?.fileid;
          if (typeof fileId === "string" && fileId)
            attachment = {
              key: `im:${chatId}:${seq}`,
              source: "im",
              kind: r.msgType,
              name: String(
                c.name ??
                  c.imageName ??
                  (r.msgType === "image" ? "图片.png" : "附件"),
              ),
              size: Number(c.size ?? c.imageSize ?? 0),
              fileId,
              flag: ["BLUE", "RED"].includes(String(c.flag).toUpperCase())
                ? String(c.flag).toUpperCase()
                : "BLUE",
            };
        } catch {}
      }
      return {
        id: `${chatId}:${seq}`,
        chatId,
        seq,
        senderId,
        senderName: String(r.senderName ?? senderId),
        text: attachment ? "" : messageText(r.content),
        time: timeValue(r.gmtCreated ?? r.sendTime ?? r.createTime),
        own: senderId === username,
        mentions:
          typeof r.atWho === "string"
            ? r.atWho
                .split(",")
                .map((u: string) => u.trim())
                .filter(Boolean)
            : [],
        ...(attachment ? { attachment } : {}),
      };
    });
}
export interface HiklinkPort {
  call(args: string[], env?: Record<string, string>): Promise<any>;
  login(username: string, password: string, network: string): Promise<void>;
  importToken(username: string, token: string, network: string): Promise<void>;
  logout(): Promise<void>;
}
export function literalArgs(args: string[]): string[] {
  const result: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg.startsWith("--") && !arg.includes("=") && i + 1 < args.length)
      result.push(arg + "=" + args[++i]);
    else result.push(arg);
  }
  return result;
}
export class Hiklink implements HiklinkPort {
  public node: string;
  constructor(
    public root: string,
    public packageRoot: string,
    node = process.execPath,
  ) {
    this.node = resolveNodeExecutable(node);
  }
  async call(args: string[], env: Record<string, string> = {}) {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    return new Promise<any>((resolve, reject) => {
      const child = spawn(
        this.node,
        [
          join(this.packageRoot, "vendor/hiklink-cli/bin/hiklink.mjs"),
          ...literalArgs(args),
        ],
        {
          env: {
            ...process.env,
            ELECTRON_RUN_AS_NODE: "1",
            HIKLINK_CONFIG_DIR: this.root,
            ...env,
          },
          stdio: ["ignore", "pipe", "pipe"],
          shell: false,
          windowsHide: true,
          detached: process.platform !== "win32",
        },
      );
      let out = "",
        err = "",
        size = 0;
      let timedOut = false;
      const terminate = () => {
        try {
          if (process.platform !== "win32" && child.pid)
            process.kill(-child.pid, "SIGKILL");
          else child.kill("SIGKILL");
        } catch {}
      };
      const timer = setTimeout(
        () => {
          timedOut = true;
          terminate();
        },
        args[0] === "login"
          ? 150000
          : ["download", "upload"].includes(args[1] ?? "")
            ? 180000
            : 30000,
      );
      child.stdout.on("data", (d: Buffer) => {
        size += d.length;
        if (size > 8 * 1024 * 1024) terminate();
        else out += d;
      });
      child.stderr.on("data", (d: Buffer) => {
        if (err.length < 4000) err += d;
      });
      child.once("error", () => {
        clearTimeout(timer);
        reject(
          new IntegrationError(
            "无法启动 hiklink-cli；请检查安装路径",
            "network",
          ),
        );
      });
      child.once("close", (code) => {
        clearTimeout(timer);
        if (timedOut)
          return reject(
            new IntegrationError("HikLink 请求超时，稍后重试", "network"),
          );
        let payload: any;
        try {
          payload = JSON.parse(out);
        } catch {
          payload = undefined;
        }
        if (
          code !== 0 ||
          (payload?.errcode !== undefined &&
            ![0, "0"].includes(payload.errcode))
        ) {
          if (/钥匙串/.test(out + err))
            return reject(
              new IntegrationError(
                "公司认证已完成；请在系统提示中允许读取 HikLink 钥匙串，然后重试登录",
                "auth",
              ),
            );
          if (/401|40030|未登录|登录态|expired|Unauthorized/i.test(out + err))
            return reject(
              new IntegrationError("HikLink 登录已失效，请重新登录", "auth"),
            );
          if (/403|forbidden/i.test(out + err))
            return reject(
              new IntegrationError(
                "HikLink 拒绝访问，请检查账号权限",
                "permission",
              ),
            );
          if (
            process.platform === "darwin" &&
            /(?:Bad CPU type|EBADARCH|ENOEXEC|architecture|86.*Rosetta|架构)/i.test(
              err,
            )
          )
            return reject(
              new IntegrationError(
                "认证程序与本机架构不兼容，需要原生认证程序或 Rosetta",
                "protocol",
              ),
            );
          return reject(
            new IntegrationError(
              `HikLink 请求失败（${payload?.errcode ?? code ?? "连接异常"}）；请检查网络或登录状态`,
              "network",
            ),
          );
        }
        if (payload === undefined)
          return reject(new IntegrationError("HikLink 返回的内容不是 JSON"));
        resolve(payload);
      });
    });
  }
  async login(username: string, password: string, network: string) {
    await this.call(["login", "--username", username, "--network", network], {
      HIKLINK_PASSWORD: password,
    });
    await this.call(["im", "chat-list"]);
  }
  async importToken(username: string, token: string, network: string) {
    // Verify before replacing a previous login; never return the token through the API.
    await this.call(["im", "chat-list", "--network", network], {
      HIKLINK_TOKEN: token,
    });
    await this.writeConfig({ username, network, accessToken: token });
  }
  async writeConfig(config: object) {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const p = join(this.root, "config.json");
    await writeFile(p + ".tmp", JSON.stringify(config), { mode: 0o600 });
    await rename(p + ".tmp", p);
    await chmod(p, 0o600);
  }
  async logout() {
    await this.writeConfig({});
  }
  async configured() {
    try {
      return Boolean(
        JSON.parse(await readFile(join(this.root, "config.json"), "utf8"))
          .accessToken,
      );
    } catch {
      return false;
    }
  }
}
