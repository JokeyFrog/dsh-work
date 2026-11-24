import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { CredentialEntryFactory } from "./dsh-credential-store.js";
import type {
  GameCenterWechatState,
  GameTimelineEvent,
  WechatAuditStatus,
  WechatCapabilityStatus,
} from "./game-center-types.js";

export const WECHAT_CREDENTIAL_SERVICE = "amr-test-work.wechat-minigame.v1";
export const WECHAT_API_BASE = "https://api.weixin.qq.com";

export interface StoredWechatCredentials {
  appid?: string;
  appSecret?: string;
  authorizerToken?: string;
  customToken?: string;
}

const storedCredSchema = z.object({
  appid: z.string().optional(),
  appSecret: z.string().optional(),
  authorizerToken: z.string().optional(),
  customToken: z.string().optional(),
});

export function isOfficialWechatAppId(value?: string): value is string {
  return typeof value === "string" && /^wx[0-9a-f]{16}$/i.test(value.trim());
}

export function validateCustomStatusUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("自定义状态网关地址格式无效");
  }
  if (parsed.username || parsed.password) {
    throw new Error("自定义状态网关地址不能包含内嵌凭据");
  }
  const isLocalHttp = parsed.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname);
  if (parsed.protocol !== "https:" && !isLocalHttp) {
    throw new Error("自定义状态网关仅支持 HTTPS 或本机 localhost HTTP");
  }
  return parsed.toString();
}

export async function readWechatCredentials(
  credentialEntry: CredentialEntryFactory | undefined,
  gameId: string,
): Promise<StoredWechatCredentials> {
  if (!credentialEntry) return {};
  try {
    const raw = await credentialEntry(WECHAT_CREDENTIAL_SERVICE, gameId).getPassword();
    if (!raw) return {};
    const parsed = storedCredSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

export async function writeWechatCredentials(
  credentialEntry: CredentialEntryFactory | undefined,
  gameId: string,
  patch: Partial<StoredWechatCredentials> & {
    clearSecret?: boolean;
    clearAuthorizerToken?: boolean;
    clearCustomToken?: boolean;
  },
): Promise<StoredWechatCredentials> {
  if (!credentialEntry) {
    throw new Error("DSH 原生凭据服务不可用，无法保存微信密钥");
  }
  const entry = credentialEntry(WECHAT_CREDENTIAL_SERVICE, gameId);
  const current = await readWechatCredentials(credentialEntry, gameId);
  const next: StoredWechatCredentials = {
    appid: patch.appid !== undefined ? (patch.appid.trim() || undefined) : current.appid,
    appSecret: patch.clearSecret ? undefined : (patch.appSecret !== undefined ? (patch.appSecret.trim() || undefined) : current.appSecret),
    authorizerToken: patch.clearAuthorizerToken ? undefined : (patch.authorizerToken !== undefined ? (patch.authorizerToken.trim() || undefined) : current.authorizerToken),
    customToken: patch.clearCustomToken ? undefined : (patch.customToken !== undefined ? (patch.customToken.trim() || undefined) : current.customToken),
  };
  if (!next.appSecret && !next.authorizerToken && !next.customToken) {
    await entry.deleteCredential().catch(() => false);
    return {};
  }
  await entry.setPassword(JSON.stringify(next));
  return next;
}

export async function deleteWechatCredentials(
  credentialEntry: CredentialEntryFactory | undefined,
  gameId: string,
): Promise<void> {
  if (!credentialEntry) return;
  try {
    await credentialEntry(WECHAT_CREDENTIAL_SERVICE, gameId).deleteCredential();
  } catch {
    // Ignore missing or unavailable credential cleanup on removal.
  }
}

const tokenCache = new Map<string, { token: string; expiresAt: number }>();

export function clearWechatTokenCache() {
  tokenCache.clear();
}

function shanghaiDateOffset(nowMs: number, daysAgo: number): string {
  const target = new Date(nowMs - daysAgo * 86_400_000);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(target);
  const y = parts.find(p => p.type === "year")?.value ?? "1970";
  const m = parts.find(p => p.type === "month")?.value ?? "01";
  const d = parts.find(p => p.type === "day")?.value ?? "01";
  return `${y}${m}${d}`;
}

async function fetchJson(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
  timeoutMs = 12_000,
): Promise<{ status: number; data: any }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onParentAbort = () => controller.abort();
  init.signal?.addEventListener("abort", onParentAbort, { once: true });
  try {
    const res = await fetchImpl(url, { ...init, signal: controller.signal });
    const text = await res.text();
    let data: any;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text.slice(0, 300) };
    }
    return { status: res.status, data };
  } finally {
    clearTimeout(timer);
    init.signal?.removeEventListener("abort", onParentAbort);
  }
}

export async function fetchWechatAccessToken(
  appid: string,
  secret: string,
  options: { apiBase?: string; fetchImpl?: typeof fetch; now?: number; signal?: AbortSignal } = {},
): Promise<string> {
  const apiBase = (options.apiBase ?? WECHAT_API_BASE).replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now();
  const cacheKey = createHash("sha256").update(`${apiBase}\0${appid}\0${secret}`).digest("hex");
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > now + 120_000) {
    return cached.token;
  }

  let res = await fetchJson(
    `${apiBase}/cgi-bin/stable_token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grant_type: "client_credential",
        appid,
        secret,
        force_refresh: false,
      }),
      signal: options.signal,
    },
    fetchImpl,
  );

  if (res.status === 404 || res.status === 405 || res.status === 501) {
    const qs = new URLSearchParams({ grant_type: "client_credential", appid, secret });
    res = await fetchJson(`${apiBase}/cgi-bin/token?${qs.toString()}`, { method: "GET", signal: options.signal }, fetchImpl);
  }

  if (res.status >= 400 || (typeof res.data?.errcode === "number" && res.data.errcode !== 0)) {
    const code = res.data?.errcode ?? res.status;
    const msg = res.data?.errmsg ?? "获取微信 access_token 失败";
    throw new Error(`微信鉴权失败 (${code}): ${String(msg).slice(0, 160)}`);
  }
  const token = typeof res.data?.access_token === "string" ? res.data.access_token.trim() : "";
  if (!token) {
    throw new Error("微信接口未返回有效的 access_token");
  }
  const expiresIn = Number(res.data?.expires_in ?? 7200);
  tokenCache.set(cacheKey, {
    token,
    expiresAt: now + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 7200) * 1000,
  });
  return token;
}

function isUnauthorizedErrcode(errcode: unknown): boolean {
  return errcode === 48001 || errcode === 61007 || errcode === 48004;
}

function mapAuditStatus(code: unknown): WechatAuditStatus {
  switch (code) {
    case 0: return "approved";
    case 1: return "rejected";
    case 2: return "pending";
    case 3: return "withdrawn";
    case 4: return "delayed";
    default: return "none";
  }
}

function toEpochMs(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return undefined;
  return value < 10_000_000_000 ? value * 1000 : value;
}

const customEndpointSchema = z.object({
  experience: z.object({
    version: z.string().trim().min(1).max(64).optional(),
    desc: z.string().trim().max(300).optional(),
    updatedAt: z.number().optional(),
  }).optional(),
  audit: z.object({
    auditId: z.union([z.string(), z.number()]).optional(),
    version: z.string().trim().min(1).max(64).optional(),
    status: z.enum(["none", "pending", "approved", "rejected", "withdrawn", "delayed"]),
    reason: z.string().trim().max(500).optional(),
    submittedAt: z.number().optional(),
    checkedAt: z.number().optional(),
  }).optional(),
  release: z.object({
    version: z.string().trim().min(1).max(64).optional(),
    desc: z.string().trim().max(300).optional(),
    releasedAt: z.number().optional(),
    status: z.enum(["unreleased", "live", "gray"]),
  }).optional(),
  analytics: z.object({
    refDate: z.string().trim().max(16).optional(),
    visitTotal: z.number().nonnegative().optional(),
    visitUv: z.number().nonnegative().optional(),
    visitUvNew: z.number().nonnegative().optional(),
    stayTimeUv: z.number().nonnegative().optional(),
    shareUv: z.number().nonnegative().optional(),
  }).optional(),
}).passthrough();

export async function readLocalWechatProjectConfig(gameDir: string): Promise<{ appid?: string; projectname?: string; libVersion?: string } | undefined> {
  for (const candidate of [join(gameDir, "wx-minigame", "project.config.json"), join(gameDir, "project.config.json")]) {
    try {
      const raw = await readFile(candidate, "utf8");
      const parsed = JSON.parse(raw.replace(/^\uFEFF/, ""));
      if (parsed && typeof parsed === "object") {
        return {
          appid: typeof parsed.appid === "string" ? parsed.appid.trim() : undefined,
          projectname: typeof parsed.projectname === "string" ? parsed.projectname.trim() : undefined,
          libVersion: typeof parsed.libVersion === "string" ? parsed.libVersion.trim() : undefined,
        };
      }
    } catch {
      // Try next candidate.
    }
  }
  return undefined;
}

export interface SyncWechatOptions {
  gameId: string;
  current: GameCenterWechatState;
  credentials: StoredWechatCredentials;
  gameDir?: string;
  wechatCliAvailable?: boolean;
  apiBase?: string;
  fetchImpl?: typeof fetch;
  now?: number;
  signal?: AbortSignal;
}

export interface SyncWechatResult {
  wechat: GameCenterWechatState;
  events: Omit<GameTimelineEvent, "id">[];
}

export async function syncWechatGameStatus(opts: SyncWechatOptions): Promise<SyncWechatResult> {
  const now = opts.now ?? Date.now();
  const fetchImpl = opts.fetchImpl ?? fetch;
  const apiBase = (opts.apiBase ?? WECHAT_API_BASE).replace(/\/+$/, "");
  const next: GameCenterWechatState = structuredClone(opts.current);
  const events: Omit<GameTimelineEvent, "id">[] = [];

  const localCfg = opts.gameDir ? await readLocalWechatProjectConfig(opts.gameDir) : undefined;
  if (localCfg?.appid && (!next.appid || next.appid === "touristappid") && isOfficialWechatAppId(localCfg.appid)) {
    next.appid = localCfg.appid;
  } else if (localCfg?.appid && !next.appid) {
    next.appid = localCfg.appid;
  }

  const appid = next.appid?.trim() || opts.credentials.appid?.trim();
  const secret = opts.credentials.appSecret?.trim();
  const authorizerToken = opts.credentials.authorizerToken?.trim();
  const customUrl = next.customStatusUrl?.trim();

  const capabilities: NonNullable<GameCenterWechatState["apiCapabilities"]> = {
    ...(next.apiCapabilities ?? {}),
    wechatCliAvailable: opts.wechatCliAvailable ?? next.apiCapabilities?.wechatCliAvailable,
  };

  const hasOfficialAuth = Boolean(authorizerToken || (isOfficialWechatAppId(appid) && secret));
  if (!hasOfficialAuth && !customUrl) {
    next.lastSyncAt = now;
    next.lastSyncSource = localCfg ? "local-config" : undefined;
    next.lastSyncStatus = isOfficialWechatAppId(appid) ? "unconfigured" : "unconfigured";
    next.lastSyncError = isOfficialWechatAppId(appid)
      ? "已绑定 AppID，尚未配置 AppSecret、第三方授权令牌或自定义状态网关；当前仅同步本地微信包配置。"
      : "尚未配置正式微信 AppID 与凭据；当前仅同步本地工程状态。";
    capabilities.note = next.lastSyncError;
    next.apiCapabilities = capabilities;
    return { wechat: next, events };
  }

  const notes: string[] = [];
  let anySuccess = false;
  let anyError = false;
  let primarySource: GameCenterWechatState["lastSyncSource"] = "local-config";

  if (hasOfficialAuth) {
    try {
      const token = authorizerToken || await fetchWechatAccessToken(appid!, secret!, {
        apiBase,
        fetchImpl,
        now,
        signal: opts.signal,
      });
      capabilities.tokenOk = true;
      primarySource = "wechat-api";

      // 1. Version info (experience + release)
      const verRes = await fetchJson(
        `${apiBase}/wxa/getversioninfo?access_token=${encodeURIComponent(token)}`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}", signal: opts.signal },
        fetchImpl,
      );
      if (verRes.status < 400 && (!verRes.data?.errcode || verRes.data.errcode === 0)) {
        capabilities.versionInfoStatus = "ok";
        anySuccess = true;
        const exp = verRes.data?.exp_info;
        if (exp && typeof exp === "object" && exp.exp_version) {
          const prevVer = next.experience?.version;
          next.experience = {
            version: String(exp.exp_version),
            desc: typeof exp.exp_desc === "string" ? exp.exp_desc : undefined,
            updatedAt: toEpochMs(exp.exp_time) ?? now,
            source: "wechat-api",
          };
          if (prevVer !== next.experience.version) {
            events.push({
              at: now,
              stage: "developing",
              kind: "wx-sync",
              title: `微信体验版同步：v${next.experience.version}`,
              detail: next.experience.desc,
              source: "wechat-api",
            });
          }
        }
        const rel = verRes.data?.release_info;
        if (rel && typeof rel === "object" && rel.release_version) {
          const prevRel = next.release?.version;
          next.release = {
            version: String(rel.release_version),
            desc: typeof rel.release_desc === "string" ? rel.release_desc : undefined,
            releasedAt: toEpochMs(rel.release_time) ?? now,
            status: "live",
            source: "wechat-api",
          };
          if (prevRel !== next.release.version) {
            events.push({
              at: now,
              stage: "released",
              kind: "release",
              title: `微信线上版本已发布：v${next.release.version}`,
              detail: next.release.desc,
              source: "wechat-api",
            });
          }
        }
      } else if (isUnauthorizedErrcode(verRes.data?.errcode)) {
        capabilities.versionInfoStatus = "unauthorized";
        notes.push("wxa/getversioninfo 需第三方平台授权令牌或自定义状态网关（48001）");
      } else {
        capabilities.versionInfoStatus = "error";
        anyError = true;
        notes.push(`版本查询失败 (${verRes.data?.errcode ?? verRes.status}): ${String(verRes.data?.errmsg ?? "").slice(0, 100)}`);
      }

      // 2. Latest audit status
      const auditRes = await fetchJson(
        `${apiBase}/wxa/get_latest_auditstatus?access_token=${encodeURIComponent(token)}`,
        { method: "GET", signal: opts.signal },
        fetchImpl,
      );
      if (auditRes.status < 400 && (!auditRes.data?.errcode || auditRes.data.errcode === 0)) {
        capabilities.auditStatus = "ok";
        anySuccess = true;
        const mapped = mapAuditStatus(auditRes.data?.status);
        const prevStatus = next.audit?.status;
        const prevAuditId = next.audit?.auditId;
        const auditId = auditRes.data?.auditid !== undefined ? String(auditRes.data.auditid) : next.audit?.auditId;
        next.audit = {
          auditId,
          version: next.audit?.version ?? next.experience?.version ?? next.devUpload?.version,
          status: mapped,
          reason: typeof auditRes.data?.reason === "string" ? auditRes.data.reason : undefined,
          submittedAt: next.audit?.submittedAt ?? now,
          checkedAt: now,
          source: "wechat-api",
        };
        if (mapped !== "none" && (prevStatus !== mapped || prevAuditId !== auditId)) {
          const labelMap: Record<WechatAuditStatus, string> = {
            none: "未提审",
            pending: "审核中",
            approved: "审核通过",
            rejected: "审核被驳回",
            withdrawn: "已撤回审核",
            delayed: "审核延后",
          };
          events.push({
            at: now,
            stage: "review",
            kind: "audit",
            title: `微信审核状态：${labelMap[mapped]}${auditId ? ` (#${auditId})` : ""}`,
            detail: next.audit.reason,
            source: "wechat-api",
          });
        }
      } else if (isUnauthorizedErrcode(auditRes.data?.errcode)) {
        capabilities.auditStatus = "unauthorized";
        notes.push("wxa/get_latest_auditstatus 需第三方平台授权令牌或自定义状态网关（48001）");
      } else if (auditRes.data?.errcode === 85058 || auditRes.data?.errcode === 86000) {
        // No audit record yet on WeChat side.
        capabilities.auditStatus = "ok";
        anySuccess = true;
      } else {
        capabilities.auditStatus = "error";
        anyError = true;
        notes.push(`审核查询失败 (${auditRes.data?.errcode ?? auditRes.status}): ${String(auditRes.data?.errmsg ?? "").slice(0, 100)}`);
      }

      // 3. Daily summary analytics (available to standard AppID + AppSecret)
      let analyticsStatus: WechatCapabilityStatus = "error";
      for (const daysAgo of [1, 2]) {
        const day = shanghaiDateOffset(now, daysAgo);
        const dataRes = await fetchJson(
          `${apiBase}/datacube/getweanalysisappiddailysummarytrend?access_token=${encodeURIComponent(token)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ begin_date: day, end_date: day }),
            signal: opts.signal,
          },
          fetchImpl,
        );
        if (dataRes.status < 400 && (!dataRes.data?.errcode || dataRes.data.errcode === 0)) {
          analyticsStatus = "ok";
          anySuccess = true;
          const row = Array.isArray(dataRes.data?.list) ? dataRes.data.list[0] : undefined;
          if (row && typeof row === "object") {
            next.analytics = {
              refDate: typeof row.ref_date === "string" ? row.ref_date : day,
              visitTotal: typeof row.visit_total === "number" ? row.visit_total : undefined,
              visitUv: typeof row.visit_uv === "number" ? row.visit_uv : undefined,
              visitUvNew: typeof row.visit_uv_new === "number" ? row.visit_uv_new : undefined,
              stayTimeUv: typeof row.stay_time_uv === "number" ? row.stay_time_uv : undefined,
              shareUv: typeof row.share_uv === "number" ? row.share_uv : undefined,
              fetchedAt: now,
              source: "wechat-api",
            };
            break;
          }
        } else if (isUnauthorizedErrcode(dataRes.data?.errcode)) {
          analyticsStatus = "unauthorized";
          notes.push("datacube 日趋势接口未授权（48001）");
          break;
        } else {
          analyticsStatus = "error";
          anyError = true;
          notes.push(`数据概况查询失败 (${dataRes.data?.errcode ?? dataRes.status}): ${String(dataRes.data?.errmsg ?? "").slice(0, 100)}`);
          break;
        }
      }
      capabilities.analyticsStatus = analyticsStatus;
    } catch (error) {
      capabilities.tokenOk = false;
      anyError = true;
      notes.push(error instanceof Error ? error.message : "微信官方接口同步失败");
    }
  }

  if (customUrl) {
    try {
      const target = new URL(validateCustomStatusUrl(customUrl));
      if (appid) target.searchParams.set("appid", appid);
      const headers: Record<string, string> = { Accept: "application/json" };
      if (opts.credentials.customToken) {
        headers.Authorization = `Bearer ${opts.credentials.customToken}`;
      }
      const customRes = await fetchJson(target.toString(), { method: "GET", headers, signal: opts.signal }, fetchImpl);
      if (customRes.status >= 400) {
        throw new Error(`自定义状态网关返回 HTTP ${customRes.status}`);
      }
      const parsed = customEndpointSchema.parse(customRes.data);
      anySuccess = true;
      if (!hasOfficialAuth) primarySource = "custom-endpoint";
      if (parsed.experience) {
        next.experience = {
          version: parsed.experience.version ?? next.experience?.version,
          desc: parsed.experience.desc ?? next.experience?.desc,
          updatedAt: toEpochMs(parsed.experience.updatedAt) ?? now,
          source: "custom-endpoint",
        };
      }
      if (parsed.audit) {
        const prevStatus = next.audit?.status;
        next.audit = {
          auditId: parsed.audit.auditId !== undefined ? String(parsed.audit.auditId) : next.audit?.auditId,
          version: parsed.audit.version ?? next.audit?.version,
          status: parsed.audit.status,
          reason: parsed.audit.reason,
          submittedAt: toEpochMs(parsed.audit.submittedAt) ?? next.audit?.submittedAt ?? now,
          checkedAt: toEpochMs(parsed.audit.checkedAt) ?? now,
          source: "custom-endpoint",
        };
        if (prevStatus !== parsed.audit.status) {
          events.push({
            at: now,
            stage: "review",
            kind: "audit",
            title: `网关同步审核状态：${parsed.audit.status}`,
            detail: parsed.audit.reason,
            source: "custom-endpoint",
          });
        }
      }
      if (parsed.release) {
        const prevRel = next.release?.version;
        next.release = {
          version: parsed.release.version ?? next.release?.version,
          desc: parsed.release.desc ?? next.release?.desc,
          releasedAt: toEpochMs(parsed.release.releasedAt) ?? now,
          status: parsed.release.status,
          source: "custom-endpoint",
        };
        if (parsed.release.status === "live" && parsed.release.version && prevRel !== parsed.release.version) {
          events.push({
            at: now,
            stage: "released",
            kind: "release",
            title: `网关同步线上版本：v${parsed.release.version}`,
            detail: parsed.release.desc,
            source: "custom-endpoint",
          });
        }
      }
      if (parsed.analytics) {
        next.analytics = {
          ...parsed.analytics,
          fetchedAt: now,
          source: "custom-endpoint",
        };
      }
    } catch (error) {
      anyError = true;
      notes.push(error instanceof Error ? error.message : "自定义状态网关同步失败");
    }
  }

  next.lastSyncAt = now;
  next.lastSyncSource = primarySource;
  next.lastSyncStatus = anySuccess ? (anyError || notes.length ? "partial" : "ok") : "error";
  next.lastSyncError = notes.length ? notes.join("；") : undefined;
  capabilities.note = next.lastSyncError;
  next.apiCapabilities = capabilities;

  return { wechat: next, events };
}
