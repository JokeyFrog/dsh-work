import { execFile } from "node:child_process";
import { request } from "node:https";
import { getCACertificates } from "node:tls";

export const GITLAB_ORIGIN = "https://iris.hikvision.com.cn";
export const WORKBENCH_PROJECT = 9123;
export class UpdateError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

/** Uses the user's existing Git credential manager without opening a login prompt. */
export async function gitlabCredential(signal?: AbortSignal): Promise<Record<string, string>> {
  return new Promise(resolve => {
    const child = execFile("git", ["-c", "core.askPass=", "credential", "fill"], {
      timeout: 8000, maxBuffer: 16 * 1024, windowsHide: true, signal,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_ASKPASS: "", SSH_ASKPASS: "" },
    }, (error, stdout) => {
      if (error) return resolve({});
      const password = stdout.split(/\r?\n/).find(line => line.startsWith("password="))?.slice(9);
      resolve(password ? { "PRIVATE-TOKEN": password } : {});
    });
    child.stdin?.on("error", () => {});
    child.stdin?.end("protocol=https\nhost=iris.hikvision.com.cn\n\n");
  });
}

export async function gitlabBytes(url: string, maxBytes: number, signal?: AbortSignal, progress?: (bytes: number) => void, options: { verifyCertificate?: boolean } = {}): Promise<Buffer> {
  const source = new URL(url);
  if (source.origin !== GITLAB_ORIGIN || source.username || source.password || !source.pathname.startsWith(`/api/v4/projects/${WORKBENCH_PROJECT}/`)) throw new UpdateError("UPDATE_SOURCE", "更新地址不属于工作台发布仓库。");
  const abort = AbortSignal.any([AbortSignal.timeout(180_000), ...(signal ? [signal] : [])]);
  const headers = await gitlabCredential(abort);
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      const req = request(source, { headers, signal: abort, rejectUnauthorized: options.verifyCertificate ?? true,
        ca: [...getCACertificates("default"), ...getCACertificates("system")] }, res => {
        if (res.statusCode !== 200) {
          res.destroy();
          reject(new UpdateError("GITLAB_READ", [401, 403, 404].includes(res.statusCode ?? 0)
            ? "无法读取 GitLab 发布包，请检查公司网络和 GitLab 读取权限。"
            : `GitLab 更新检查失败（HTTP ${res.statusCode}），请稍后重试。`));
          return;
        }
        let size = 0;
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) { res.destroy(new UpdateError("UPDATE_SIZE", "更新包超过允许大小。")); return; }
          chunks.push(chunk); progress?.(size);
        });
        res.once("end", () => resolve(Buffer.concat(chunks)));
        res.once("error", reject);
        res.once("aborted", () => reject(new UpdateError("UPDATE_DOWNLOAD", "更新包下载中断，请重试。")));
      });
      req.once("error", reject);
      req.setTimeout(30_000, () => req.destroy(new Error("请求超时")));
      req.end();
    });
  } catch (error) {
    if (error instanceof UpdateError) throw error;
    if (["UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "SELF_SIGNED_CERT_IN_CHAIN", "DEPTH_ZERO_SELF_SIGNED_CERT", "CERT_HAS_EXPIRED"].includes((error as NodeJS.ErrnoException).code ?? ""))
      throw new UpdateError("UPDATE_CERTIFICATE", "GitLab 证书校验失败，请为 DSH 配置公司受信任 CA 后重试。");
    throw new UpdateError("UPDATE_NETWORK", "无法连接 GitLab，请检查公司网络、受信任证书和读取权限后重试。");
  }
}
