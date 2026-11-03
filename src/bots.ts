import { constants, createHash, publicEncrypt, randomInt } from "node:crypto";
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
const PATH = "/moarestapi/robot/openclaw";
type Identity = { username: string; token: string };
export class BotClient {
  private identity?: Identity;
  private credentials: Record<string, { appId: string; secret: string }> = {};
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
    try {
      this.credentials = JSON.parse(
        await readFile(join(this.root, "bot-credentials.json"), "utf8"),
      );
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
  }
  authenticated(owner: string) {
    return this.identity?.username === owner;
  }
  async logout() {
    this.identity = undefined;
    this.credentials = {};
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
    await this.robots(identity);
    await writeFile(
      join(this.root, "moa-credential.json"),
      JSON.stringify(identity),
      { mode: 0o600 },
    );
    this.identity = identity;
  }
  private async robots(identity: Identity) {
    const robots = await this.request("GET", PATH, identity);
    if (
      !Array.isArray(robots) ||
      robots.some(
        (r) => typeof r.robotNum !== "string" || typeof r.name !== "string",
      )
    )
      throw new Error("HikBot 列表返回不完整，保留上次列表");
    return robots;
  }
  async list(owner: string): Promise<BotChannel[]> {
    const robots = await this.robots(this.owner(owner));
    let registered: any[] = [];
    if (this.cloud.base) {
      const r = await this.cloud.request("/hikbot-channels");
      registered = r.data?.items ?? [];
    }
    return robots.map((r) => {
      const cloud = registered.find((c) => c.app_id === r.robotNum);
      const url = r.portrait ?? r.avatarUrl ?? r.iconUrl ?? r.avatar ?? r.icon;
      return {
        id: cloud?.id ?? "moa:" + r.robotNum,
        appId: r.robotNum,
        name: r.name,
        avatarId: cloud?.avatar_synced ? cloud.avatar_id : undefined,
        avatarUrl:
          typeof url === "string" && url.startsWith("https://")
            ? url
            : undefined,
        environment: cloud?.environment ?? "production",
        source: cloud ? "cloud" : "moa",
        purpose:
          cloud?.purpose ??
          (r.name === "个人消息" ? "personal_notification" : "agent"),
        bound: Boolean(cloud?.bound),
        dialogueId: cloud?.dialogue_id ?? undefined,
      };
    });
  }
  async create(owner: string, name: string) {
    const identity = this.owner(owner);
    if ((await this.robots(identity)).length >= 5)
      throw new Error("已达到 5 个 HikBot 上限，请选择已有通道");
    const avatarId = randomInt(1, 21);
    const form = new FormData();
    form.set("name", name);
    form.set("slogan", "项目助理");
    form.set(
      "file",
      new Blob(
        [
          await readFile(
            join(this.packageRoot, "assets/bot-avatars", avatarId + ".png"),
          ),
        ],
        { type: "image/png" },
      ),
      "icon.png",
    );
    const appId = await this.request("POST", PATH + "/create", identity, form);
    if (typeof appId !== "string" || !appId)
      throw new Error("机器人创建结果未确认，请同步核对，不要重复创建");
    return { appId, avatarId };
  }
  async rename(owner: string, bot: BotChannel, name: string) {
    if (bot.purpose !== "agent")
      throw new Error("个人消息通道不能用作项目助理");
    if (bot.bound) throw new Error("通道已在云端绑定，请先解除原绑定");
    if (bot.source === "cloud")
      await this.cloud.request(
        "/hikbot-channels/" + encodeURIComponent(bot.id),
        { name },
        undefined,
        "PATCH",
      );
    else {
      const robots = await this.robots(this.owner(owner));
      if (!robots.some((r) => r.robotNum === bot.appId))
        throw new Error("当前账号下未找到该 HikBot");
      await this.request(
        "POST",
        PATH + "/modify",
        this.owner(owner),
        new URLSearchParams({ robotNum: bot.appId, name }),
      );
    }
  }
  async secret(owner: string, bot: BotChannel, refresh = false) {
    const key = owner + ":" + bot.appId;
    if (!refresh && this.credentials[key]) return this.credentials[key]!;
    // Verify ownership before requesting credentials; never return these through HTTP/UI state.
    const robots = await this.robots(this.owner(owner));
    if (!robots.some((r) => r.robotNum === bot.appId))
      throw new Error("当前账号下未找到该 HikBot");
    const secret = await this.request(
      "GET",
      PATH + "/credential?robotNum=" + encodeURIComponent(bot.appId),
      this.owner(owner),
    );
    if (typeof secret !== "string" || !secret)
      throw new Error("HikBot 凭据不可用");
    const value = { appId: bot.appId, secret };
    this.credentials[key] = value;
    await writeFile(
      join(this.root, "bot-credentials.json"),
      JSON.stringify(this.credentials),
      { mode: 0o600 },
    );
    return value;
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
