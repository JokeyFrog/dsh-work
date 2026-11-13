import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile, rename, chmod } from "node:fs/promises";
import { join, dirname, basename } from "node:path";
import type { Attachment, Chat, Message, QuotedMessage } from "./types.js";
import { OaAuth, OaLoginError } from "./oa-auth.js";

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
function contentObject(value: unknown): Record<string, any> | undefined {
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { return; }
  }
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, any>;
}

function messageText(value: unknown): string {
  const v = contentObject(value);
  if (!v) return typeof value === "string" ? value : "";
  if (typeof v.text === "string") return v.text;
  if (typeof v.content === "string") return v.content;
  if (typeof v.name === "string") return v.name;
  if (v.emoticonDesc) return "[表情] " + String(v.emoticonDesc);
  if (Array.isArray(v.members))
    return "群成员更新：" + v.members.map((m: any) => m?.username ?? m?.uid ?? "").filter(Boolean).join("、");
  return "[系统消息]";
}

function imAttachment(kind: unknown, content: unknown, key: string): Attachment | undefined {
  if (kind !== "image" && kind !== "file") return;
  const c = contentObject(content);
  const fileId = c?.fileId ?? c?.fileid;
  if (!c || typeof fileId !== "string" || !fileId) return;
  const size = Number(c.size ?? c.imageSize);
  return {key, source: "im", kind, fileId, name: String(c.name ?? c.imageName ?? (kind === "image" ? "图片.png" : "附件")),
    size: Number.isFinite(size) && size > 0 ? size : 0, flag: String(c.flag).toUpperCase() === "RED" ? "RED" : "BLUE"};
}

// A snapshot remains useful even when the original is outside the history window.
export function quotedEvidence(raw: unknown, key: string, conversation?: {chatId: string; seq: number}):
  {quote: QuotedMessage; attachment?: Attachment} {
  const r = contentObject(raw);
  const quote: QuotedMessage = {kind: "unavailable"};
  if (!r || (conversation && r.chatNo != null && String(r.chatNo) !== conversation.chatId)) return {quote};
  const seq = Number(r.seqId);
  if (Number.isSafeInteger(seq) && seq > 0) {
    if (conversation && seq >= conversation.seq) return {quote};
    quote.seq = seq;
    if (conversation) quote.sourceId = conversation.chatId + ":" + seq;
  }
  if (typeof r.messageId === "string") quote.messageId = r.messageId;
  if (typeof r.senderUid === "string") quote.senderId = r.senderUid;
  quote.senderName = typeof r.senderName === "string" ? r.senderName : quote.senderId;
  quote.time = timeValue(r.gmtSend ?? r.gmtCreated) || undefined;
  if (r.removeStatus === true || r.removeStatus === "Y" || (r.status && r.status !== "ENABLE")) return {quote};
  if (r.msgType === "image") {
    const attachment = imAttachment("image", r.content, key);
    if (attachment) return {quote: {...quote, kind: "image"}, attachment};
  }
  if (r.msgType === "text" || r.msgType === "quote_message") {
    const text = messageText(r.content);
    if (text && text !== "[系统消息]") return {quote: {...quote, kind: "text", text}};
  }
  return {quote};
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
      const key = `im:${chatId}:${seq}`;
      const reply = r.msgType === "quote_message" ? contentObject(r.content) : undefined;
      const evidence = r.msgType === "quote_message"
        ? quotedEvidence(reply?.quoteMessage, key + ":quote", {chatId, seq}) : undefined;
      const attachment = evidence?.attachment ?? imAttachment(r.msgType, r.content, key);
      return {
        id: `${chatId}:${seq}`,
        chatId,
        seq,
        imType: typeof r.msgType === "string" ? r.msgType : undefined,
        senderId,
        senderName: String(r.senderName ?? senderId),
        text: evidence ? (typeof reply?.text === "string" ? reply.text : (reply ? "" : messageText(r.content))) : attachment ? "" : messageText(r.content),
        ...(evidence && {quote: evidence.quote}),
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
  private authEpoch = 0;
  private renewal?: Promise<boolean>;
  private authWrites: Promise<unknown> = Promise.resolve();
  constructor(
    public root: string,
    public packageRoot: string,
    node = process.execPath,
    private oa = new OaAuth(root),
  ) {
    this.node = resolveNodeExecutable(node);
  }
  async call(args: string[], env: Record<string, string> = {}) {
    const before = await this.config();
    const epoch = this.authEpoch;
    try { return await this.callOnce(args, env); }
    catch (error) {
      if (!(error instanceof IntegrationError) || error.kind !== "auth" ||
          env.HIKLINK_TOKEN || env.HIKLINK_AUTH_SCOPE === "moa" || !before.username ||
          !await this.recover(before, epoch)) throw error;
      return this.callOnce(args, env);
    }
  }
  private async config(): Promise<Record<string, any>> {
    try {
      const value = JSON.parse(await readFile(join(this.root, "config.json"), "utf8"));
      if (!value || typeof value !== "object" || Array.isArray(value) ||
          ["username", "network", "accessToken"].some(k => value[k] !== undefined && typeof value[k] !== "string"))
        throw new IntegrationError("HikLink 登录配置无效，请重新登录");
      return value;
    }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return {}; throw error; }
  }
  private async recover(before: Record<string, any>, epoch: number) {
    const current = await this.config();
    if (epoch !== this.authEpoch || current.username !== before.username || current.network !== before.network) return false;
    if (current.accessToken && current.accessToken !== before.accessToken) return true;
    if (this.renewal) return this.renewal;
    if (current.oaAutoLoginBlocked || current.oaRetryAfter > Date.now()) return false;
    this.renewal = (async () => {
      try {
        const password = await this.oa.password(current.username, current.network);
        if (!password) return false;
        const token = await this.oa.token(current.username, password, current.network);
        // An authentication response is not enough: verify the new token against
        // the same read-only business API before committing it or retrying work.
        await this.callOnce(["im", "chat-list"], { HIKLINK_TOKEN: token });
        if (epoch !== this.authEpoch) return false;
        return this.commitAuth(epoch, { ...current, accessToken: token, oaRetryAfter: undefined, oaAutoLoginBlocked: undefined });
      } catch (error) {
        await this.commitAuth(epoch, { ...current,
          oaRetryAfter: Date.now() + 60000,
          oaAutoLoginBlocked: error instanceof OaLoginError && error.rejected || undefined });
        return false;
      }
    })().finally(() => { this.renewal = undefined; });
    return this.renewal;
  }
  private commitAuth(epoch: number, config: object) {
    return this.changeAuth(epoch, () => this.writeConfig(config));
  }
  private changeAuth(epoch: number, action: () => Promise<void>) {
    const write = this.authWrites.then(async () => {
      if (epoch !== this.authEpoch) return false;
      await action();
      return true;
    });
    this.authWrites = write.catch(() => {});
    return write;
  }
  private async callOnce(args: string[], env: Record<string, string> = {}) {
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
            HIKLINK_AUTH_RECOVERY: "host",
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
    const epoch = ++this.authEpoch;
    const token = await this.oa.token(username, password, network);
    await this.callOnce(["im", "chat-list", "--network", network], { HIKLINK_TOKEN: token });
    if (epoch !== this.authEpoch) throw new IntegrationError("登录操作已取消", "auth");
    if (!await this.changeAuth(epoch, async () => {
      const before = await this.config();
      await this.oa.save(username, network, password);
      await this.writeConfig({ ...before, username, network, accessToken: token,
        oaRetryAfter: undefined, oaAutoLoginBlocked: undefined });
    })) throw new IntegrationError("登录操作已取消", "auth");
  }
  async importToken(username: string, token: string, network: string) {
    const epoch = ++this.authEpoch;
    // Verify before replacing a previous login; never return the token through the API.
    await this.callOnce(["im", "chat-list", "--network", network], {
      HIKLINK_TOKEN: token,
    });
    if (epoch !== this.authEpoch) throw new IntegrationError("登录操作已取消", "auth");
    if (!await this.commitAuth(epoch, { username, network, accessToken: token }))
      throw new IntegrationError("登录操作已取消", "auth");
  }
  async writeConfig(config: object) {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const p = join(this.root, "config.json");
    await writeFile(p + ".tmp", JSON.stringify(config), { mode: 0o600 });
    await rename(p + ".tmp", p);
    await chmod(p, 0o600);
  }
  async logout() {
    const epoch = ++this.authEpoch;
    await this.changeAuth(epoch, async () => {
      const current = await this.config();
      if (current.username && current.network) await this.oa.forget(current.username, current.network);
      await this.writeConfig({});
    });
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
