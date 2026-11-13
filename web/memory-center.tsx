import React, { useEffect, useState } from 'react';
import { api, type Snapshot } from './ui.js';
import type { InstallRequest } from '../src/memory-center.js';
import './memory-center.css';

const tabs = [['knowledge', '知识库'], ['mcp', 'MCP 服务'], ['skills', '技能'], ['files', '文件服务']] as const;
type Tab = typeof tabs[number][0];
const labels: Record<string, string> = { suggested: '待交给主控', running: '主控安装中', completed: '安装完成', partial: '需核对', failed: '安装失败' };
const reasonLabel: Record<string, string> = { requires_local_configuration: '需要填写本地参数', different_credential_origin: '需单独关联服务凭据', service_not_active: '服务尚未就绪', unsupported_transport: '需使用该服务的专用接入方式', invalid_service_configuration: '服务配置待修复' };
const toggle = (values: string[], value: string) => values.includes(value) ? values.filter(v => v !== value) : [...values, value];
export function MemoryCenterPanel({ s }: { s: Snapshot }) {
  const [tab, setTab] = useState<Tab>('knowledge'), [visited, setVisited] = useState<Tab[]>(['knowledge']);
  const [status, setStatus] = useState<any>(), [catalog, setCatalog] = useState<{ skills: any[]; mcps: any[] }>({ skills: [], mcps: [] });
  const [error, setError] = useState(''), [loading, setLoading] = useState(true), [drawer, setDrawer] = useState(false), [busy, setBusy] = useState(false);
  const [skills, setSkills] = useState<string[]>([]), [mcps, setMcps] = useState<string[]>([]), [projects, setProjects] = useState<string[]>([]);
  const [query, setQuery] = useState(''), [kind, setKind] = useState<'skill' | 'mcp'>('skill'), [request, setRequest] = useState<InstallRequest>();
  const local = s.projects.filter(p => !p.controller && p.target.kind === 'local');
  const connect = async (force = false) => {
    setLoading(true); setError('');
    try { await api('memory/connect', { force }); const [state, resources] = await Promise.all([api('memory/status'), api('memory/catalog')]); setStatus(state); setCatalog(resources); }
    catch (e) { setError(e instanceof Error ? e.message : '记忆中心连接失败'); }
    finally { setLoading(false); }
  };
  useEffect(() => { void connect(); }, [s.account?.username]);
  useEffect(() => { if (!status?.connected) return; let disposed = false;
    const timer = setInterval(() => { void api('memory/status').then(v => { if (!disposed) setStatus(v); }).catch(() => {}); }, 5000);
    return () => { disposed = true; clearInterval(timer); };
  }, [status?.connected]);
  const reset = () => setRequest(undefined);
  const prepare = async () => {
    setBusy(true); setError('');
    try { setRequest(await api('memory/prepare', { projectIds: projects, skillIds: skills, mcpIds: mcps })); }
    catch (e) { setError(e instanceof Error ? e.message : '安装请求准备失败'); } finally { setBusy(false); }
  };
  const submit = async () => {
    if (!request) return; setBusy(true); setError('');
    try { const result = await api('memory/submit', { id: request.id });
      if (window.parent !== window) window.parent.postMessage({ type: 'amr-test-work/open-session', sessionId: result.sessionId }, location.origin);
      setRequest({ ...request, submittedAt: Date.now() });
    } catch (e) { setError(e instanceof Error ? e.message : '主控接收失败'); } finally { setBusy(false); }
  };
  const items = (kind === 'skill' ? catalog.skills : catalog.mcps).filter(item => !query || (item.name + ' ' + item.description + ' ' + item.id).toLowerCase().includes(query.toLowerCase()));
  return <section className="memory-center" aria-label="记忆中心">
    <header className="memory-heading"><div><h2>记忆中心</h2><p>知识、工具与技能，按项目使用</p></div>
      <span className="memory-identity">{s.account?.username} · {loading ? '正在关联账号' : status?.connected ? '已连接' : '待连接'}</span>
      <button className="secondary" onClick={() => void connect(true)} disabled={loading}>刷新连接</button>
      <button onClick={() => setDrawer(v => !v)} disabled={!status?.connected}>安装到项目{skills.length + mcps.length > 0 ? ` · ${skills.length + mcps.length}` : ''}</button>
    </header>
    <nav className="memory-tabs" aria-label="记忆中心资源">{tabs.map(([id, name]) => <button key={id} aria-current={tab === id ? 'page' : undefined}
      onClick={() => { setTab(id); setVisited(v => v.includes(id) ? v : [...v, id]); }}>{name}</button>)}</nav>
    {error && <div className="error-banner" role="alert">{error}<span>可在设置的“平台连接”中核对。</span></div>}
    <div className="memory-body"><div className="memory-pages">
      {loading && <div className="empty" role="status">正在使用已有平台身份关联记忆中心…</div>}
      {!loading && !status?.connected && <div className="empty"><h3>记忆中心尚未连接</h3><p>连接智能测试工作台后，将自动关联同一 OA 用户及个人凭据。</p><button onClick={() => void connect(true)}>重新连接</button></div>}
      {status?.connected && visited.map(id => <iframe key={id} title={'记忆中心 · ' + tabs.find(t => t[0] === id)![1]}
        src={'/amr-test-work/memory-ui/#/' + id} hidden={id !== tab} referrerPolicy="no-referrer" />)}
    </div>
    {drawer && <aside className="memory-install" aria-label="项目安装">
      <div className="memory-install-title"><h3>安装到项目</h3><button className="secondary" aria-label="关闭项目安装" onClick={() => setDrawer(false)}>关闭</button></div>
      <p className="muted">选择资源和已关联项目，由主控完成安装并报告结果。</p>
      <fieldset><legend>目标项目（可多选）</legend>{local.length ? local.map(p => <label key={p.id}><input type="checkbox" checked={projects.includes(p.id)} onChange={() => { setProjects(toggle(projects, p.id)); reset(); }} />{p.name}</label>) : <p>请先关联一个本地项目。</p>}</fieldset>
      <div className="segmented"><button aria-pressed={kind === 'skill'} onClick={() => setKind('skill')}>技能 · {catalog.skills.length}</button><button aria-pressed={kind === 'mcp'} onClick={() => setKind('mcp')}>MCP · {catalog.mcps.length}</button></div>
      <label className="memory-search">搜索资源<input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="名称或功能" /></label>
      <div className="memory-select-all"><button className="secondary" onClick={() => { const values = items.filter(i => kind === 'skill' || i.installable).map(i => i.id); if (kind === 'skill') setSkills([...new Set([...skills, ...values])]); else setMcps([...new Set([...mcps, ...values])]); reset(); }}>选择当前结果</button>
        <button className="secondary" onClick={() => { setSkills([]); setMcps([]); reset(); }}>清空</button></div>
      <div className="memory-resources">{items.map(item => <label key={item.id} className="memory-resource"><input type="checkbox" disabled={kind === 'mcp' && !item.installable}
        checked={(kind === 'skill' ? skills : mcps).includes(item.id)} onChange={() => { if (kind === 'skill') setSkills(toggle(skills, item.id)); else setMcps(toggle(mcps, item.id)); reset(); }} />
        <span><b>{item.name}</b><small>{item.description}</small>{kind === 'mcp' && !item.installable && <small>需单独配置 · {reasonLabel[item.reason] || '请在服务详情查看接入要求'}</small>}</span></label>)}{!items.length && <p className="muted">没有匹配的资源</p>}</div>
      <div className="memory-install-footer"><p>已选 {projects.length} 个项目、{skills.length} 个技能、{mcps.length} 个 MCP</p>
        {!request && <button disabled={busy || !projects.length || !skills.length && !mcps.length} onClick={() => void prepare()}>{busy ? '正在准备…' : '生成主控安装指令'}</button>}
        {request && <><label>建议发送给主控<textarea aria-label="主控安装指令" readOnly value={request.command} rows={5} /></label>
          <button disabled={busy || Boolean(request.submittedAt)} onClick={() => void submit()}>{request.submittedAt ? '已交给主控' : busy ? '正在交接…' : '交给主控安装'}</button></>}
      </div>
      {status?.requests?.length > 0 && <details><summary>最近安装记录</summary>{status.requests.slice(0,10).map((r: InstallRequest) => <div key={r.id} className="memory-receipt"><b>{labels[r.state]}</b><p>{r.projects.map(p => p.name).join('、')}</p>
        {r.dispatchError && <p>{r.dispatchError}</p>}{r.results?.map((item: any, i: number) => <small key={i}>{item.kind === 'skill' ? '技能' : 'MCP'} {item.id} · {item.status === 'failed' ? item.error : item.activation === 'pending' ? '已配置，待项目对话验证连接' : item.status === 'already_installed' ? '已存在' : '已安装，下轮对话可用'}</small>)}</div>)}</details>}
    </aside>}
    </div>
  </section>;
}
export function PlatformConnections() {
  const [platforms, setPlatforms] = useState<any[]>([]), [error, setError] = useState('');
  const load = () => api('platforms').then(v => setPlatforms(v.platforms)).catch(e => setError(e.message));
  useEffect(() => { void load(); }, []);
  return <section className="card"><div className="memory-install-title"><h3>平台连接</h3><button className="secondary" onClick={() => void load()}>刷新状态</button></div>
    <p className="muted">使用同一 OA 身份管理平台能力。记忆中心自动复用或创建本人的个人凭据。</p>{error && <p role="alert">{error}</p>}
    <div className="memory-platforms">{platforms.map(p => <article key={p.id}><b>{p.name}</b><span>{p.connected ? '已连接' : '待连接'} · {p.username}</span><small>{p.base}</small><p>{p.capabilities.join(' · ')}</p>
      {p.error && <p role="alert">{p.error}</p>}{p.id === 'memory' && <button className="secondary" onClick={() => { void api('memory/connect', {force:true}).then(load).catch(e => setError(e.message)); }}>重新关联账号</button>}</article>)}</div>
  </section>;
}
