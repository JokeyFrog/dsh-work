import { constants, createHash, publicEncrypt } from "node:crypto";
import { hostname, arch, platform } from "node:os";
import { readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import type { BotChannel } from "./types.js";
import { IntegrationError, type HiklinkPort } from "./hiklink.js";
import type { Cloud } from "./cloud.js";

// Same MOA protocol and public key as platform backend/app/modules/hikbot_channel/moa.py.
const PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwIxSPJ1umAW8Rx4d30QP
OOtC6FlKLFMqCRndQDDI2p73qeAh0tPTR+6Zo2synM8JrLmwzxRFsgOgqzNH5MKc
qXw+7bRchXT+WU1Fh1c7tIx7fDpJn2AyCHh4LdbSS/iiY5KKDn7LnvU4yV1OSLvF
xY3eJs9Hsvw+SPmWChtIfrhn/8rExcPfVDyaPr0f42YSiHzSo/gCrltJj/Jv6wXP
BlWKFHs+e++5GU9/WTv0Oe+hHJfXWf7b0Q/sNUsB2nSYgdVfFDcE8aUDQ8/ACsjI
UQ5ND2N0SMJT2xo+rJrFiG4DUUrolKQqOLvFHOq9IwwejFVoNiCpyFIxBkIoLC6J
qwIDAQAB
-----END PUBLIC KEY-----`;
type Identity = { username: string; token: string };
export class BotClient {
  private identity?: Identity;
  constructor(
    private root: string,
    private packageRoot: string,
    private cloud: Cloud,
    private fetcher: typeof fetch = fetch,
  ) {}
  async load() {
    try {
      this.identity = JSON.parse(
        await readFile(join(this.root, "moa-credential.json"), "utf8"),
      );
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    await rm(join(this.root, "bot-credentials.json"), { force: true });
  }
  authenticated(owner: string) {
    return this.identity?.username === owner;
  }
  async logout() {
    this.identity = undefined;
    await rm(join(this.root, "moa-credential.json"), {force:true});
    await rm(join(this.root, "bot-credentials.json"), {force:true});
  }
  private async request(
    method: string,
    path: string,
    identity: Identity,
    body?: BodyInit,
  ) {
    let r: Response;
    try {
      r = await this.fetcher("https://moa.hikvision.com" + path, {
        method,
        headers: {
          "User-Agent": "Mozilla/5.0;name:HiClaw",
          user: identity.username,
          devicetype: "pc",
          "Accept-Language": "zh-CN",
          ...(identity.token ? { Authorization: identity.token } : {}),
        },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(20000),
      });
    } catch {
      throw new IntegrationError("HikBot 服务连接失败", "network");
    }
    if (r.status === 401) {
      this.identity = undefined;
      await rm(join(this.root, "moa-credential.json"), { force: true });
      throw new IntegrationError("登录已失效，请返回 OA 登录页", "auth");
    }
    const data = await r.json().catch(() => ({}));
    if (data.errcode === 40030) {
      this.identity = undefined;
      await rm(join(this.root, "moa-credential.json"), { force: true });
      throw new IntegrationError("登录已失效，请返回 OA 登录页", "auth");
    }
    if (!r.ok || data.errcode !== 0)
      throw new IntegrationError(
        path.startsWith("/moarestapi/login")
          ? "HikBot OA 认证失败，请核对账号密码"
          : "HikBot 操作失败，请同步列表核对",
        "protocol",
      );
    return data.data;
  }
  private owner(owner: string) {
    if (!this.identity || this.identity.username !== owner)
      throw new IntegrationError("登录已失效，请返回 OA 登录页", "auth");
    return this.identity;
  }
  async documentCommand(owner: string, cli: HiklinkPort, args: string[]) {
    const identity = this.owner(owner);
    if (args[0] !== "doc") throw new Error("无效的云文档操作");
    try {
      return await cli.call(
        [...args, "--base-url", "https://moa.hikvision.com/moarestapi"],
        {
          HIKLINK_TOKEN: identity.token,
          HIKLINK_AUTH_SCOPE: "moa",
          HIKLINK_MOA_USER: identity.username,
        },
      );
    } catch (error) {
      if (error instanceof IntegrationError && error.kind === "auth") {
        this.identity = undefined;
        await rm(join(this.root, "moa-credential.json"), { force: true });
      }
      throw error;
    }
  }
  async login(owner: string, password: string) {
    const code = createHash("sha256")
      .update(`${hostname()}|${arch()}|${platform()}`)
      .digest("hex");
    const plain = Buffer.from(code + "\u200b" + password);
    if (plain.length > 255) throw new Error("密码长度超出认证接口限制");
    const padded = Buffer.alloc(256);
    plain.copy(padded, 256 - plain.length);
    const encrypted = publicEncrypt(
      { key: PUBLIC_KEY, padding: constants.RSA_NO_PADDING },
      padded,
    ).toString("base64");
    const d = await this.request(
      "POST",
      "/moarestapi/login/pc/v2?pcUid=" + encodeURIComponent(owner),
      { username: owner, token: "" },
      new URLSearchParams({
        uid: owner,
        password: encrypted,
        pcCode: code,
        deviceType: "pc",
        needAutoLogin: "true",
        rsaVer: "V2209",
      }),
    );
    if (typeof d?.token !== "string" || !d.token)
      throw new Error("HikBot 认证未返回登录态");
    const identity = { username: owner, token: d.token };
    await writeFile(
      join(this.root, "moa-credential.json"),
      JSON.stringify(identity),
      { mode: 0o600 },
    );
    this.identity = identity;
  }
  async list(_owner: string): Promise<BotChannel[]> {
    const response = await this.cloud.request("/hikbot-channels");
    if (!Array.isArray(response.data?.items)) throw new Error("平台通道列表不完整");
    return response.data.items.map((c: any) => ({
      id: c.id, appId: c.app_id, name: c.name, avatarId: c.avatar_synced ? c.avatar_id : undefined,
      environment: c.environment, source: "cloud", purpose: c.purpose, bound: c.bound,
      dialogueId: c.dialogue_id ?? undefined, localTarget: c.local_target ?? undefined,
    }));
  }
  async create(_owner: string, name: string) {
    const r = await this.cloud.request("/hikbot-channels", { name });
    return { appId: r.data.app_id, avatarId: r.data.avatar_id };
  }
  async rename(_owner: string, bot: BotChannel, name: string) {
    if (bot.purpose !== "agent") throw new Error("个人消息通道不能用作项目助理");
    await this.cloud.request("/hikbot-channels/" + encodeURIComponent(bot.id), { name }, undefined, "PATCH");
  }
  async cloudLogin(owner: string, password: string) {
    await this.cloud.request("/hikbot-channels/moa/login", {
      username: owner,
      password,
    });
  }
  async cloudSync() {
    // Platform sync may also provision its personal-notification bot; UI explains this before invoking.
    return this.cloud.request("/hikbot-channels/sync", {});
  }
}
