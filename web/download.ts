import { binary } from "./ui.js";
import { newRequestId } from "./request-id.js";

type SaveResult = { status: "requested" | "saved" | "cancelled" };
export function downloadName(response: Response, fallback: string) {
  const encoded = response.headers.get("Content-Disposition")?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  try { return encoded ? decodeURIComponent(encoded) : fallback; } catch { return fallback; }
}

/** The browser owns the final file. A server cache is never a local save receipt. */
export async function downloadFile(key: string, name: string): Promise<SaveResult> {
  if (window.parent !== window) {
    return new Promise((resolve, reject) => {
      const id = newRequestId();
      const cleanup = () => { clearTimeout(timer); window.removeEventListener("message", receive); };
      const receive = (event: MessageEvent) => {
        if (event.origin !== location.origin || event.source !== window.parent || event.data?.type !== "amr-test-work/download-result" || event.data.id !== id) return;
        cleanup();
        if (event.data.error) reject(new Error(event.data.error));
        else resolve({ status: event.data.status });
      };
      const timer = setTimeout(() => { cleanup(); reject(new Error("文件下载响应超时，请检查浏览器下载列表后重试。")); }, 180000);
      window.addEventListener("message", receive);
      window.parent.postMessage({ type: "amr-test-work/download-file", id, key, name }, location.origin);
    });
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
