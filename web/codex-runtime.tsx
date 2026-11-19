import { useEffect, useState } from "react";
import { Terminal } from "lucide-react";
import { api } from "./ui.js";
import type { CodexRuntimeStatus } from "../src/codex-runtime.js";

export function CodexRuntimeSettings() {
  const [status, setStatus] = useState<CodexRuntimeStatus>();
  const [mode, setMode] = useState<"auto" | "manual">("auto");
  const [path, setPath] = useState("");
  const [interval, setIntervalDraft] = useState("15");
  const [busy, setBusy] = useState(""), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const accept = (value: CodexRuntimeStatus) => { setStatus(value); setMode(value.config.mode); setPath(value.config.mode === "manual" ? value.config.path : value.selected?.path ?? ""); };
  useEffect(() => {
    let live = true;
    api<CodexRuntimeStatus>("codex-runtime/status").then(value => {
      if (live) { accept(value); setIntervalDraft(String(value.retry.intervalSeconds)); }
    }, e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, []);
  async function update(action: "configure" | "retry" | "install" | "detect", data: unknown = {}) {
    setBusy(action); setError(""); setNotice("");
    try {
      const value = await api<CodexRuntimeStatus>("codex-runtime/" + action, data);
      if (status) setStatus(value);
      else { accept(value); setIntervalDraft(String(value.retry.intervalSeconds)); }
      if (action === "configure") { accept(value); setNotice("已保存，下次发送消息时生效。"); }
      if (action === "retry") {
        setIntervalDraft(String(value.retry.intervalSeconds));
        setNotice(value.retry.enabled ? "已保存 503 自动重试设置。" : "已关闭自动重试。");
      }
      if (action === "install") setNotice("Codex CLI 安装完成。");
    } catch (e) {
      if (action === "retry") setStatus(status);
      setError(e instanceof Error ? e.message : "设置未完成，请重试");
    }
    finally { setBusy(""); }
  }
  return <section className="account-settings-section codex-runtime-settings" aria-labelledby="codex-runtime-title">
    <div className="settings-section-heading"><Terminal size={18} aria-hidden="true" /><h2 id="codex-runtime-title">Codex CLI 运行环境</h2>
      <button type="button" disabled={!!busy} onClick={() => void update("detect")}>重新检测</button></div>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!status ? !error && <p role="status">正在读取运行环境…</p> : <>
      <dl className="account-sync-details codex-cli-path"><div><dt>DSH 主机</dt><dd>{{win32:"Windows",darwin:"macOS"}[status.platform] ?? status.platform}</dd></div>
        <div><dt>Codex CLI 路径</dt><dd>{status.cli.path ?? "未检测到 Codex CLI"}</dd></div></dl>
      {status.cli.error && <p role="alert">{status.cli.error}</p>}
      {status.cli.installable && <button type="button" disabled={!!busy} onClick={() => void update("install")}>{busy === "install" ? "正在下载安装…" : "安装 Codex CLI"}</button>}
      {!status.cli.path && !status.cli.installable && !status.cli.error && <p>请在此主机上手动安装 Codex CLI。</p>}
      <div className="codex-retry-settings">
        {status.retryError && <p role="alert">{status.retryError}</p>}
        <label className="codex-retry-toggle"><input type="checkbox" checked={status.retry.enabled} disabled={!!busy}
          onChange={e => {
            const retry = { ...status.retry, enabled: e.target.checked };
            setStatus({ ...status, retry });
            void update("retry", retry);
          }}/>模型返回 503 时自动重试</label>
        <p>在原回合等待模型恢复。会话中的停止按钮可结束当前任务，关闭此开关会停止正在等待重试的任务。</p>
        {status.retry.enabled && <form className="codex-retry-interval" onSubmit={e => {
          e.preventDefault(); void update("retry", { enabled: true, intervalSeconds: Number(interval) });
        }}>
          <label>重试间隔（秒）<input type="number" min="1" max="3600" step="1" required value={interval} disabled={!!busy} onChange={e => setIntervalDraft(e.target.value)}/></label>
          <button type="submit" disabled={!!busy || Number(interval) === status.retry.intervalSeconds}>保存间隔</button>
        </form>}
      </div>
      {status.platform === "win32" && <>
      <p>自动检测本机已安装的 PowerShell 7 及以上版本，也可指定使用的路径。</p>
      <form onSubmit={e => { e.preventDefault(); void update("configure", mode === "auto" ? {mode} : {mode, path}); }}>
        <label>版本选择<select aria-label="版本选择" value={mode} onChange={e => setMode(e.target.value as "auto" | "manual")} disabled={!!busy}>
          <option value="auto">自动选择最新版本（优先稳定版）</option><option value="manual">手动选择路径</option>
        </select></label>
        {mode === "manual" && <>
          {status.candidates.length > 0 && <label>已检测到的版本<select aria-label="已检测到的版本" value={status.candidates.some(c => c.path === path) ? path : ""} onChange={e => setPath(e.target.value)} disabled={!!busy}>
            <option value="" disabled>选择版本，或在下方填写路径</option>{status.candidates.map(c => <option key={c.path} value={c.path}>PowerShell {c.version} · {c.path}</option>)}
          </select></label>}
          <label>PowerShell 路径<input value={path} onChange={e => setPath(e.target.value)} placeholder="C:\Program Files\PowerShell\7\pwsh.exe" required disabled={!!busy} spellCheck={false} /></label>
        </>}
        <dl className="account-sync-details"><div><dt>下轮使用</dt><dd>{status.selected ? `PowerShell ${status.selected.version}` : "尚未检测到可用版本"}</dd></div>
          {status.selected && <div><dt>实际路径</dt><dd style={{ overflowWrap: "anywhere" }}>{status.selected.path}</dd></div>}</dl>
        {status.error && <p role="alert">{status.error}</p>}
        <div className="settings-actions"><button type="submit" disabled={!!busy}>{busy === "configure" ? "处理中…" : "保存设置"}</button></div>
      </form>
      <p>切换版本后，下轮会恢复原对话并重建执行进程；原进程中的临时终端会结束。</p>
      </>}
    </>}
  </section>;
}
