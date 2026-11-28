import { useEffect, useRef, useState } from "react";
import { Terminal } from "lucide-react";
import { api } from "./ui.js";
import type { CodexRuntimeStatus } from "../src/codex-runtime.js";

type Settings = Omit<CodexRuntimeStatus, "cli">;

export function CodexRuntimeSettings() {
  const [status, setStatus] = useState<Settings>();
  const [cli, setCli] = useState<CodexRuntimeStatus["cli"]>();
  const [cliError, setCliError] = useState("");
  const revision = useRef(0);
  const [mode, setMode] = useState<"auto" | "manual">("auto");
  const [path, setPath] = useState("");
  const [interval, setIntervalDraft] = useState("15");
  const [providers, setProviders] = useState("");
  const [busy, setBusy] = useState(""), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const accept = (value: Settings) => { setStatus(value); setMode(value.config.mode); setPath(value.config.mode === "manual" ? value.config.path : value.selected?.path ?? ""); };
  useEffect(() => {
    const initial = revision.current;
    const current = () => initial === revision.current;
    api<CodexRuntimeStatus["cli"]>("codex-runtime/cli").then(value => {
      if (current()) setCli(value);
    }, e => { if (current()) setCliError(e.message); });
    api<Settings>("codex-runtime/settings").then(value => {
      if (current()) { accept(value); setIntervalDraft(String(value.retry.intervalSeconds)); setProviders((value.retry.idempotentProviders ?? []).join(", ")); }
    }, e => { if (current()) setError(e.message); });
    return () => { revision.current++; };
  }, []);
  async function update(action: "configure" | "retry" | "install" | "detect", data: unknown = {}) {
    setBusy(action); setError(""); setNotice("");
    try {
      const value = await api<CodexRuntimeStatus>("codex-runtime/" + action, data);
      revision.current++;
      setCli(value.cli); setCliError("");
      if (status) setStatus(value);
      else { accept(value); setIntervalDraft(String(value.retry.intervalSeconds)); setProviders((value.retry.idempotentProviders ?? []).join(", ")); }
      if (action === "configure") { accept(value); setNotice("已保存，下次发送消息时生效。"); }
      if (action === "retry") {
        setIntervalDraft(String(value.retry.intervalSeconds)); setProviders((value.retry.idempotentProviders ?? []).join(", "));
        setNotice(value.retry.enabled ? "已保存 503 自动重试设置。" : "已关闭自动重试。");
      }
      if (action === "install") setNotice("插件专用 Codex CLI 已就绪。");
    } catch (e) {
      if (action === "retry") setStatus(status);
      setError(e instanceof Error ? e.message : "设置未完成，请重试");
    }
    finally { setBusy(""); }
  }
  const providerIds = [...new Set(providers.split(/[,，\n]/).map(value => value.trim()).filter(Boolean))];
  return <section className="account-settings-section cli-runtime-settings codex-runtime-settings" aria-labelledby="codex-runtime-title">
    <div className="settings-section-heading"><Terminal size={18} aria-hidden="true" /><h2 id="codex-runtime-title">Codex CLI 运行环境</h2>
      <button type="button" disabled={!!busy} onClick={() => void update("detect")}>重新检测</button></div>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {cliError && <p role="alert">{cliError}</p>}
    <dl className="account-sync-details cli-path">
      {status && <div><dt>DSH 主机</dt><dd>{{win32:"Windows",darwin:"macOS"}[status.platform] ?? status.platform}</dd></div>}
      {cli && <>
        <div><dt>CLI 状态</dt><dd>{{ready:"可用",broken:"需要修复",missing:"未检测到"}[cli.health]} {cli.version}</dd></div>
        {cli.origin && <div><dt>来源</dt><dd>{{managed:"插件专用",configured:"指定路径",system:"系统安装"}[cli.origin]}</dd></div>}
        <div><dt>Codex CLI 路径</dt><dd>{cli.path ?? "未检测到 Codex CLI"}</dd></div>
      </>}
    </dl>
    {!cli && !cliError && <p role="status">正在检测 Codex CLI…</p>}
    {cli?.error && <p role="alert">{cli.error}</p>}
    {cli?.installable && <button type="button" disabled={!!busy} onClick={() => void update("install")}>{busy === "install" ? "正在下载安装…" : cli.health === "broken" || cli.path ? "修复 Codex CLI" : "安装 Codex CLI"}</button>}
    {cli && !cli.path && !cli.installable && !cli.error && <p>请在此主机上手动安装 Codex CLI。</p>}
    {!status ? !error && <p role="status">正在读取运行环境…</p> : <>
      <div className="codex-retry-settings">
        {status.retryError && <p role="alert">{status.retryError}</p>}
        <label className="codex-retry-toggle"><input type="checkbox" checked={status.retry.enabled} disabled={!!busy}
          onChange={e => {
            const retry = { ...status.retry, enabled: e.target.checked };
            setStatus({ ...status, retry });
            void update("retry", retry);
          }}/>模型返回 503 时自动重试</label>
        <p>在原回合等待模型恢复。会话中的停止按钮可结束当前任务，关闭此开关会停止正在等待重试的任务。</p>
        {status.retry.enabled && <details><summary>高级重试设置</summary><form className="codex-retry-interval" onSubmit={e => {
          e.preventDefault(); void update("retry", { enabled: true, intervalSeconds: Number(interval), ...(providerIds.length ? { idempotentProviders: providerIds } : {}) });
        }}>
          <label>初始重试间隔（秒）<input type="number" min="1" max="3600" step="1" required value={interval} disabled={!!busy} onChange={e => setIntervalDraft(e.target.value)}/></label>
          <p>连续失败会逐步延长等待时间。服务商要求等待更久时，按服务商指定的时间重试。</p>
          <label>支持请求去重的服务商 ID<input value={providers} onChange={e => setProviders(e.target.value)} disabled={!!busy} spellCheck={false}/></label>
          <p>仅填写已确认支持 Idempotency-Key 的 DSH 服务商 ID，多个用逗号分隔。留空时关闭此功能。</p>
          <button type="submit" disabled={!!busy || Number(interval) === status.retry.intervalSeconds && JSON.stringify(providerIds) === JSON.stringify(status.retry.idempotentProviders ?? [])}>保存重试设置</button>
        </form></details>}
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
