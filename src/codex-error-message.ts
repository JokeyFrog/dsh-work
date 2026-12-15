/** Chat copy for native Codex errors. Durable diagnostics keep the redacted protocol fields. */
const reconnect = /^Reconnecting\.{3}\s*(\d+\/\d+)\s*$/im;
const processExit = "Codex CLI 已退出，尚未取得本轮完成回执，请核对执行记录";

export function codexRetryCount(error: unknown): string | undefined {
  const message = error && typeof error === "object" && "message" in error ? error.message : error;
  return typeof message === "string" ? reconnect.exec(message)?.[1] : undefined;
}

function errorText(value: unknown, depth: number): string {
  if (!value || depth > 8) return "";
  if (typeof value === "object") {
    const { message: summary, additionalDetails, error, codexErrorInfo } = value as Record<string, unknown>;
    const parts = [summary, additionalDetails, error].map(part => errorText(part, depth + 1)).filter(Boolean);
    const message = [...new Set(parts)].join(" · ");
    if (codexErrorInfo && typeof codexErrorInfo === "object") {
      for (const detail of Object.values(codexErrorInfo)) {
        const status = detail?.httpStatusCode;
        if (typeof status === "number" && !message.includes("HTTP " + status)) {
          return ["HTTP " + status, message].filter(Boolean).join(" · ");
        }
      }
    }
    return message;
  }
  if (typeof value !== "string") return "";
  let text = value.trim();
  if (text.startsWith(processExit + "\n")) return processExit;
  if (text.startsWith("{") || text.startsWith("[")) {
    try { return errorText(JSON.parse(text), depth + 1); }
    catch { return /^\[[\w -]+\]\s+\S/.test(text) ? text : ""; }
  }
  text = text.replace(/,\s*url:\s*https?:\/\/[^\n]*/gi, "").trim();
  if (/^<(?:!doctype|html)\b/i.test(text)) return "";
  const http = /^unexpected status (\d{3})\b[^:\n]*:?\s*(.*)$/is.exec(text);
  if (http) return ["HTTP " + http[1], errorText(http[2], depth + 1)].filter(Boolean).join(" · ");
  const newline = text.indexOf("\n");
  if (newline >= 0) {
    return [text.slice(0, newline), text.slice(newline + 1)].map(part => errorText(part, depth + 1)).filter(Boolean).join(" · ");
  }
  if (reconnect.test(text)) return "";
  const body = text.indexOf(": {");
  if (body >= 0) return [text.slice(0, body), errorText(text.slice(body + 2), depth + 1)].filter(Boolean).join(" · ");
  return text;
}

export function codexErrorMessage(error: unknown): string {
  let message = errorText(error, 0) || "请查看 Codex CLI 执行记录。";
  if (/^HTTP 413\b/.test(message) && !message.includes("/compact")) {
    message += "（请求体超限，常因多轮截图累积；可发送 /compact 压缩上下文或新建会话继续）";
  } else if ((message.includes("stream closed before response.completed") || message.includes("idle timeout waiting for SSE")) && !message.includes("分步")) {
    message += "（单步生成超出网关流式空闲上限；继续时请拆分为小步增量写入）";
  }
  return message.length > 400 ? message.slice(0, 399) + "…" : message;
}

export function formatCodexWaitSeconds(seconds: number): string {
  const total = Math.max(1, Math.ceil(seconds));
  if (total < 60) return total + " 秒";
  const hours = Math.floor(total / 3600);
  const minutes = Math.ceil((total % 3600) / 60);
  if (hours > 0) {
    if (minutes === 60) return (hours + 1) + " 小时";
    return hours + " 小时" + (minutes > 0 ? " " + minutes + " 分钟" : "");
  }
  const exactMinutes = Math.floor(total / 60), remSeconds = total % 60;
  return exactMinutes + " 分钟" + (remSeconds > 0 ? " " + remSeconds + " 秒" : "");
}
