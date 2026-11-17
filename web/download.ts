import { binary } from "./ui.js";
import { newRequestId } from "./request-id.js";

type SaveResult = { status: "requested" | "saved" | "cancelled"; canReveal?: boolean };
export function downloadName(response: Response, fallback: string) {
  const encoded = response.headers.get("Content-Disposition")?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  try { return encoded ? decodeURIComponent(encoded) : fallback; } catch { return fallback; }
}

function parentFileAction(action: "download" | "reveal" | "open", key: string, name?: string): Promise<SaveResult | {status: "revealed"} | {status: "opened"}> {
    return new Promise((resolve, reject) => {
      const id = newRequestId();
      const cleanup = () => { clearTimeout(timer); window.removeEventListener("message", receive); };
      const receive = (event: MessageEvent) => {
        if (event.origin !== location.origin || event.source !== window.parent || event.data?.type !== "amr-test-work/" + action + "-result" || event.data.id !== id) return;
        cleanup();
        if (event.data.error) reject(new Error(event.data.error));
        else if (action === "reveal" && event.data.status === "revealed") resolve({status: "revealed"});
        else if (action === "open" && event.data.status === "opened") resolve({status: "opened"});
        else if (action === "download" && ["requested", "saved", "cancelled"].includes(event.data.status)) resolve({ status: event.data.status, canReveal: event.data.canReveal === true });
        else reject(new Error("文件操作返回了无效结果"));
      };
      const timer = setTimeout(() => { cleanup(); reject(new Error(action === "download" ? "文件下载响应超时，请检查浏览器下载列表后重试。" : "文件操作响应超时，请重试。")); }, 180000);
      window.addEventListener("message", receive);
      window.parent.postMessage({ type: "amr-test-work/" + action + "-file", id, key, ...(name === undefined ? {} : {name}) }, location.origin);
    });
}

export async function revealDownloadedFile(key: string): Promise<void> {
  if (window.parent === window) throw new Error("当前客户端不支持打开所在文件夹");
  await parentFileAction("reveal", key);
}

export async function openDownloadedFile(key: string): Promise<void> {
  if (window.parent === window) throw new Error("当前客户端不支持直接打开文件");
  await parentFileAction("open", key);
}

/** The browser owns the final file. A server cache is never a local save receipt. */
export async function downloadFile(key: string, name: string): Promise<SaveResult> {
  if (window.parent !== window) {
    const result = await parentFileAction("download", key, name);
    if (result.status === "revealed" || result.status === "opened") throw new Error("文件下载返回了无效结果");
    return result;
  }
  const response = await binary("files/content?key=" + encodeURIComponent(key), undefined, AbortSignal.timeout(180000));
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = downloadName(response, name);
  document.body.append(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return { status: "requested" };
}
