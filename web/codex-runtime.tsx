import { useEffect, useState } from "react";
import { Terminal } from "lucide-react";
import { api } from "./ui.js";
import type { CodexRuntimeStatus } from "../src/codex-runtime.js";

export function CodexRuntimeSettings() {
  const [status, setStatus] = useState<CodexRuntimeStatus>();
  const [mode, setMode] = useState<"auto" | "manual">("auto");
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const accept = (value: CodexRuntimeStatus) => { setStatus(value); setMode(value.config.mode); setPath(value.config.mode === "manual" ? value.config.path : value.selected?.path ?? ""); };
  useEffect(() => {
    let live = true;
    api("codex-runtime/status").then(value => { if (live) accept(value); }, e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, []);
  async function update(detect: boolean) {
    setBusy(true); setError(""); setNotice("");
    try {
      const value = await api(detect ? "codex-runtime/detect" : "codex-runtime/configure", detect ? {} : mode === "auto" ? { mode } : { mode, path });
      if (detect) setStatus(value); else { accept(value); setNotice("已保存，下次发送消息时生效。运行中的回合继续使用当前版本。"); }
    } catch (e) { setError(e instanceof Error ? e.message : "PowerShell 设置未完成，请重试"); }
    finally { setBusy(false); }
  }
  return <section className="account-settings-section codex-runtime-settings" aria-labelledby="codex-runtime-title">
    <div className="settings-section-heading"><Terminal size={18} aria-hidden="true" /><h2 id="codex-runtime-title">Codex CLI 运行环境</h2></div>
    {error && <p role="alert">{error}</p>}
    {!status ? !error && <p role="status">正在读取运行环境…</p> : status.platform !== "win32" ? <p>PowerShell 路径设置适用于 Windows 主机。当前主机使用系统 Shell。</p> : <>
      <p>自动检测本机已安装的 PowerShell 7 及以上版本，也可指定使用的路径。</p>
      <form onSubmit={e => { e.preventDefault(); void update(false); }}>
        <label>版本选择<select aria-label="版本选择" value={mode} onChange={e => setMode(e.target.value as "auto" | "manual")} disabled={busy}>
          <option value="auto">自动选择最新版本（优先稳定版）</option><option value="manual">手动选择路径</option>
        </select></label>
        {mode === "manual" && <>
          {status.candidates.length > 0 && <label>已检测到的版本<select aria-label="已检测到的版本" value={status.candidates.some(c => c.path === path) ? path : ""} onChange={e => setPath(e.target.value)} disabled={busy}>
            <option value="" disabled>选择版本，或在下方填写路径</option>{status.candidates.map(c => <option key={c.path} value={c.path}>PowerShell {c.version} · {c.path}</option>)}
          </select></label>}
          <label>PowerShell 路径<input value={path} onChange={e => setPath(e.target.value)} placeholder="C:\Program Files\PowerShell\7\pwsh.exe" required disabled={busy} spellCheck={false} /></label>
        </>}
        <dl className="account-sync-details"><div><dt>下轮使用</dt><dd>{status.selected ? `PowerShell ${status.selected.version}` : "尚未检测到可用版本"}</dd></div>
          {status.selected && <div><dt>实际路径</dt><dd style={{ overflowWrap: "anywhere" }}>{status.selected.path}</dd></div>}</dl>
        {status.error && <p role="alert">{status.error}</p>}
        <div className="settings-actions"><button type="button" onClick={() => void update(true)} disabled={busy}>重新检测</button><button type="submit" disabled={busy}>{busy ? "处理中…" : "保存设置"}</button></div>
      </form>
      <p>切换版本后，下轮会恢复原对话并重建执行进程；原进程中的临时终端会结束。</p>
      {notice && <p role="status">{notice}</p>}
    </>}
  </section>;
}
