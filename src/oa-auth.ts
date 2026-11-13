import { constants, createHash, publicEncrypt } from "node:crypto";
import { arch, cpus, hostname, platform } from "node:os";
import { resolve } from "node:path";
import { unavailableCredentialEntry } from "./dsh-credential-store.js";

// Public encryption keys and form protocol from the bundled official CLI 1.2.0.
const PRODUCTION_KEY = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwIxSPJ1umAW8Rx4d30QP
OOtC6FlKLFMqCRndQDDI2p73qeAh0tPTR+6Zo2synM8JrLmwzxRFsgOgqzNH5MKc
qXw+7bRchXT+WU1Fh1c7tIx7fDpJn2AyCHh4LdbSS/iiY5KKDn7LnvU4yV1OSLvF
xY3eJs9Hsvw+SPmWChtIfrhn/8rExcPfVDyaPr0f42YSiHzSo/gCrltJj/Jv6wXP
BlWKFHs+e++5GU9/WTv0Oe+hHJfXWf7b0Q/sNUsB2nSYgdVfFDcE8aUDQ8/ACsjI
UQ5ND2N0SMJT2xo+rJrFiG4DUUrolKQqOLvFHOq9IwwejFVoNiCpyFIxBkIoLC6J
qwIDAQAB
-----END PUBLIC KEY-----`;
const TEST_KEY = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEApzO0xy/Zla7Y/xmggWEW
eMZq0B68oj+/HMRrT41bgKnyc3wG4oDLlm68QKJEgwazVZgmiV9wIPjFc+KoxSmt
ljn5ENh8u7TWOlB69jVnokNqlJ2/2FRVY5XLxruwcPlCMAvWv75nwCdgasrKHfzl
wiy8GZyIS6u+NxL0DnciX2KcKrr95ihnQNIjb1/hVQNh9e0KY4GI3lxOU9qUUvJH
YwVh6bmrTQq1PdX9U6gFBJB/U7zoAc+H4gEkWXwHbPzvHLI1gdyBsIPrjlczSxm2
Nc/7nWarrZFU9O671PAdinTPNsfHSLq03EYRGOASJH+B4hIbs5BA+asK94t11bvq
bQIDAQAB
-----END PUBLIC KEY-----`;

export class OaLoginError extends Error {
  constructor(message: string, public rejected = false) { super(message); }
}
export interface OaPasswordEntry {
  getPassword(): Promise<string | null>;
  setPassword(password: string): Promise<void>;
  deletePassword(): Promise<boolean>;
}
export function oaCredentialAccount(root: string, username: string, network: string) {
  return createHash("sha256").update(JSON.stringify([resolve(root), username, network])).digest("hex");
}
export class OaAuth {
  constructor(
    private root: string,
    private fetcher: typeof fetch = fetch,
    private entry: (service: string, account: string) => OaPasswordEntry = unavailableCredentialEntry,
  ) {}
  private passwordEntry(username: string, network: string) {
    return this.entry("dsh-amr-test-work.oa.v1", oaCredentialAccount(this.root, username, network));
  }
  async password(username: string, network: string) {
    try { return await this.passwordEntry(username, network).getPassword(); }
    catch { throw new OaLoginError("DSH 无法读取原生凭据中的 OA 密码，请重新登录"); }
  }
  async save(username: string, network: string, password: string) {
    try { await this.passwordEntry(username, network).setPassword(password); }
    catch { throw new OaLoginError("OA 认证成功，但密码未能保存到 DSH 原生凭据，请重试登录"); }
  }
  async forget(username: string, network: string) {
    try { await this.passwordEntry(username, network).deletePassword(); }
    catch { throw new OaLoginError("DSH 原生凭据中的 OA 密码未能删除，请重试退出登录"); }
  }
  async token(username: string, password: string, network: string) {
    if (!username || !password || !["blue", "red", "test-blue", "test-red", "moa", "moa-test"].includes(network))
      throw new OaLoginError("请填写 OA 账号、密码和有效网络");
    const test = network.startsWith("test-") || network === "moa-test";
    const pcCode = createHash("sha256").update([hostname(), cpus()[0]?.model ?? "", arch(), platform()].join("|")).digest("hex");
    const plain = Buffer.from(pcCode + "\u200b" + password);
    const padded = Buffer.alloc(256);
    let encrypted: string;
    try {
      if (plain.length > 255) throw new OaLoginError("密码长度超出认证接口限制");
      plain.copy(padded, padded.length - plain.length);
      encrypted = publicEncrypt({ key: test ? TEST_KEY : PRODUCTION_KEY, padding: constants.RSA_NO_PADDING }, padded).toString("base64");
    } finally { plain.fill(0); padded.fill(0); }
    let response: Response;
    try {
      response = await this.fetcher(`https://${test ? "moa1-test" : "moa"}.hikvision.com/hiklinkcliapi/login/cli`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(20000),
        headers: { devicetype: "pc", "Content-Type": "application/x-www-form-urlencoded", "Accept-Language": "zh-CN" },
        body: new URLSearchParams({ uid: username, password: encrypted, pcCode,
          deviceType: network.endsWith("red") ? "pc_red" : "pc", needAutoLogin: "false", rsaVer: "V2209" }),
      });
    } catch { throw new OaLoginError("OA 认证服务连接失败，稍后自动重试"); }
    let data: any;
    try { data = await response.json(); } catch { throw new OaLoginError("OA 认证服务返回异常，请稍后重试"); }
    if (!response.ok || data?.errcode !== 0)
      throw new OaLoginError("OA 认证失败，请核对账号密码后重新登录", response.ok || response.status === 401);
    const value = data.data;
    if (typeof value?.token !== "string" || !value.token || value.token.length > 32768 ||
        (value.info?.uid && value.info.uid !== username))
      throw new OaLoginError("OA 认证未返回当前账号的有效令牌");
    return value.token as string;
  }
}
