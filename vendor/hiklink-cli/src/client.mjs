export function joinApi(base, apiPath) {
  const root = new URL(base);
  const pathName = apiPath.startsWith("/") ? apiPath : `/${apiPath}`;
  const onOrigin =
    pathName === "/hiklinkcliapi" ||
    pathName.startsWith("/hiklinkcliapi/") ||
    pathName.startsWith("/hikkeapi/") ||
    pathName.startsWith("/hikke-minder/");
  if (onOrigin && root.pathname.replace(/\/$/, "").endsWith("/hiklinkcliapi") === false) {
    return new URL(pathName, root.origin);
  }
  if (
    pathName.startsWith("/hiklinkcliapi/") &&
    root.pathname.replace(/\/$/, "").endsWith("/hiklinkcliapi")
  ) {
    return new URL(pathName, root.origin);
  }
  const prefix = root.pathname.replace(/\/$/, "");
  const url = new URL(root.href);
  url.pathname = `${prefix}${pathName}`;
  url.search = "";
  url.hash = "";
  return url;
}

export function applyQuery(url, query) {
  const next = new URL(url.href);
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === "") continue;
    next.searchParams.set(key, String(value));
  }
  return next;
}

export function findAccessToken(payload) {
  const seen = new Set();
  const visit = (value) => {
    if (!value || typeof value !== "object" || seen.has(value)) return undefined;
    seen.add(value);
    if (typeof value.accessToken === "string" && value.accessToken) return value.accessToken;
    if (typeof value.token === "string" && value.token) return value.token;
    for (const child of Object.values(value)) {
      const found = visit(child);
      if (found) return found;
    }
    return undefined;
  };
  return visit(payload);
}

export function authorizationValue(token, prefix) {
  if (!token) return undefined;
  if (!prefix) return token;
  return `${prefix} ${token}`;
}

export function buildHeaders(token, options = {}) {
  const headers = {
    Accept: "application/json, */*",
    lang: "zh-CN",
    "Accept-Language": "zh-CN",
    client_version: "1.0.0",
    platform_name: process.platform === "win32" ? "win" : process.platform,
    devicetype: "pc",
  };
  const authorization = authorizationValue(token, options.authorizationPrefix);
  if (authorization) headers.Authorization = authorization;
  return headers;
}

export async function boundedBytes(response, limit = 100 * 1024 * 1024) {
  if(Number(response.headers.get("content-length"))>limit){await response.body?.cancel();throw new Error("文件超过下载大小限制");}
  const parts=[];let total=0;
  for await(const chunk of response.body??[]){total+=chunk.length;if(total>limit)throw new Error("文件超过下载大小限制");parts.push(Buffer.from(chunk));}
  return Buffer.concat(parts,total);
}
export async function requestApi(options) {
  const headers = buildHeaders(options.token, options);
  if (process.env.HIKLINK_AUTH_SCOPE === "moa" && new URL(options.url).origin === "https://moa.hikvision.com")
    headers.user = process.env.HIKLINK_MOA_USER || "";
  let body;
  if (options.form) {
    body = options.form;
  } else if (options.urlencoded) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(
      Object.entries(options.urlencoded).filter(([, value]) => value !== undefined && value !== ""),
    ).toString();
  } else if (options.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.json);
  }
  const response = await fetch(options.url, {
    method: options.method,
    headers,
    body,
  });
  const contentType = response.headers.get("content-type") || "";
  if (options.expect === "bytes" && response.ok && (!contentType.includes("json") || response.headers.has("content-disposition"))) {
    return {
      ok: response.ok,
      status: response.status,
      contentType,
      contentDisposition: response.headers.get("content-disposition"),
      bytes: await boundedBytes(response),
    };
  }
  const text = await response.text();
  let payload = text;
  if (contentType.includes("json") || text.startsWith("{") || text.startsWith("[")) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }
  return {
    ok: response.ok,
    status: response.status,
    contentType,
    payload,
  };
}

export function isApiFailure(result) {
  if (!result.ok) return true;
  const payload = result.payload;
  if (!payload || typeof payload !== "object") return false;
  if (payload.status === 401 || payload.error === "Unauthorized" || payload.errcode === 401 || payload.errcode === 40100) {
    return true;
  }
  if (!Object.hasOwn(payload, "errcode")) return false;
  return payload.errcode !== 0 && payload.errcode !== "0";
}

export function isTokenInvalidOrExpired(result) {
  if (result.status === 401) return true;
  const payload = result.payload;
  if (payload && typeof payload === "object") {
    if (payload.status === 401 || payload.errcode === 401 || payload.errcode === 40100) return true;
    const msg = String(payload.errmsg || payload.message || "").toLowerCase();
    if (msg.includes("token") && (msg.includes("expire") || msg.includes("invalid") || msg.includes("过期") || msg.includes("未登录"))) {
      return true;
    }
  }
  return false;
}
