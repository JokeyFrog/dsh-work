import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Boxes, FileText, Puzzle, Search, Check, FolderOpen, Cloud, RefreshCw } from 'lucide-react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { knowledgeTree, knowledgeLink, type KnowledgeNode } from './memory-knowledge.js';
import { api, type Snapshot } from './ui.js';
import type { InstallRequest } from '../src/memory-center.js';
import { newRequestId } from './request-id.js';
import { Modal } from './modal.js';
import './memory-center.css';

const tabs = [['knowledge', '知识库', BookOpen], ['skills', '技能', Puzzle], ['mcp', 'MCP 服务', Boxes], ['files', '文件服务', FileText]] as const;
const skillManagerId = 'platform-skills';
type Tab = typeof tabs[number][0];
const labels: Record<string, string> = { suggested: '等待处理', queued: '等待创建安装对话', running: '安装对话处理中', completed: '安装完成', partial: '需核对', failed: '安装失败' };
const reasons: Record<string, string> = { requires_local_configuration: '需要本地参数', different_credential_origin: '需关联服务凭据', service_not_active: '服务尚未就绪', unsupported_transport: '接入方式暂不支持', invalid_service_configuration: '服务配置待修复' };
const toggle = (values: string[], value: string) => values.includes(value) ? values.filter(v => v !== value) : [...values, value];
const resource = (input: object) => api('memory/resource', input);
function useResource(input: object | undefined, revision: number = 0) {
  const key = input ? JSON.stringify(input) : '';
  const [state, setState] = useState<{ key: string; data?: any; error?: string; loading: boolean }>({ key: '', loading: false });
  useEffect(() => {
    if (!key) return;
    let disposed = false;
    setState({ key, loading: true });
    void resource(JSON.parse(key)).then(data => { if (!disposed) setState({ key, data, loading: false }); })
      .catch(e => { if (!disposed) setState({ key, error: e.message, loading: false }); });
    return () => { disposed = true; };
  }, [key, revision]);
  return state.key === key ? state : { loading: Boolean(key), data: undefined, error: undefined };
}
function Feedback({ state }: { state: { loading: boolean; error?: string } }) {
  return state.loading ? <p className="memory-empty" role="status">正在读取平台资源…</p> : state.error ? <p className="error-banner" role="alert">{state.error}，可点击右上角刷新资源重试。</p> : null;
}
function Document({ content, navigate, title }: { content: string; title?: string; navigate?: (path: string) => void }) {
  const metadata = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(content);
  let body = (metadata ? content.slice(metadata[0].length) : content).replace(/\[\[([^\]|#\n]+)(?:#([^\]|\n]+))?(?:\|([^\]\n]+))?\]\]/g,
    (_match, path, fragment, label) => `[${label || path}](${path}${fragment ? '#' + fragment : ''})`);
  if (title) body = body.replace(/^\s*# ([^\n]+)\n/, (match, heading) => heading.trim() === title.trim() ? '' : match);
  return <div className="memory-document">{metadata && <details className="memory-metadata"><summary>文档元信息</summary><pre>{metadata[1]}</pre></details>}<Markdown remarkPlugins={[remarkGfm]} skipHtml components={{
    a: ({ href, children }) => /^https?:\/\//i.test(href || '') ? <a href={href} target="_blank" rel="noreferrer">{children}</a>
      : navigate && href ? <button className="memory-inline-link" onClick={() => navigate(href)}>{children}</button> : <span>{children}</span>,
    img: ({ alt }) => <span className="muted">[图片：{alt || '文档附件'}]</span>,
  }}>{body}</Markdown></div>;
}
function KnowledgeTree({ nodes, path, open, onOpen, select }: { nodes: KnowledgeNode[]; path: string; open: string[]; onOpen: (path: string) => void; select: (path: string) => void }) {
  return <ul className="memory-tree">{nodes.map(node => <li key={node.path}>{node.children.length ? <>
    <button className="memory-tree-folder" aria-expanded={open.includes(node.path)} onClick={() => { onOpen(node.path); if (node.page) select(node.page.path); }}><span aria-hidden="true">{open.includes(node.path) ? '⌄' : '›'}</span><FolderOpen size={15} aria-hidden="true" /><span>{node.name}</span><small>{node.children.length}</small></button>
    {open.includes(node.path) && <KnowledgeTree nodes={node.children} path={path} open={open} onOpen={onOpen} select={select} />}</>
    : <button aria-current={path === node.page?.path ? 'page' : undefined} className={'memory-tree-page ' + (path === node.page?.path ? 'selected' : '')} onClick={() => node.page && select(node.page.path)} title={node.page?.title || node.name}><FileText size={14} aria-hidden="true" /><span>{node.page?.title || node.name}</span></button>}</li>)}</ul>;
}
function Knowledge({ revision }: { revision: number }) {
  const catalog = useResource({ action: 'knowledge/catalog' }, revision);
  const [wiki, setWiki] = useState(''), [selected, setSelected] = useState(''), [open, setOpen] = useState<string[]>([]), [linkError, setLinkError] = useState('');
  const [query, setQuery] = useState(''), [search, setSearch] = useState('');
  const items = catalog.data?.items ?? [], wikiId = items.some((w: any) => w.id === wiki) ? wiki : items[0]?.id;
  const pages = useResource(wikiId ? search ? { action: 'knowledge/search', wikiId, query: search } : { action: 'knowledge/tree', wikiId } : undefined, revision);
  const rows = pages.data?.items ?? pages.data?.results ?? [];
  const tree = useMemo(() => knowledgeTree(rows), [pages.data]);
  const path = selected || rows[0]?.path;
  useEffect(() => { if (path && !search) { const parts = path.split('/'); setOpen(v => [...new Set([...v,...parts.slice(0,-1).map((_: string,i: number) => parts.slice(0,i+1).join('/'))])]); } }, [path,search]);
  const doc = useResource(wikiId && path ? { action: 'knowledge/read', wikiId, path } : undefined, revision);
  return <div className="memory-knowledge">
    <aside className="memory-library" aria-label="知识目录"><label>知识库<select aria-label="选择知识库" value={wikiId ?? ''} onChange={e => { setWiki(e.target.value); setSelected(''); setOpen([]); setSearch(''); setQuery(''); }}>{items.map((w: any) => <option key={w.id} value={w.id}>{w.name} · {w.page_count} 篇</option>)}</select></label>
      <form className="memory-search-form" onSubmit={e => { e.preventDefault(); setSearch(query.trim()); setSelected(''); }}><input aria-label="搜索知识内容" type="search" placeholder="搜索知识内容" value={query} onChange={e => setQuery(e.target.value)} /><button className="secondary" aria-label="搜索知识"><Search size={16} aria-hidden="true" /></button></form>
      <div className="memory-list-caption"><span>{search ? '搜索结果' : '文档目录'}</span><span>{pages.data?.total ?? rows.length} 篇</span></div>
      <Feedback state={catalog} /><Feedback state={pages} />
      {!catalog.loading && !catalog.error && !items.length && <p className="memory-empty">暂无可访问的知识库</p>}
      <div className="memory-page-list" aria-label="知识库树状目录">{search ? rows.map((row: any) => <button key={row.path} className={path === row.path ? 'selected' : ''} onClick={() => { setSelected(row.path); setLinkError(''); }}><FileText size={15} aria-hidden="true" /><span><b>{row.title || row.path}</b><small>{row.snippet || row.path}</small></span></button>) : <KnowledgeTree nodes={tree} path={path} open={open} onOpen={value => setOpen(v => toggle(v,value))} select={value => { setSelected(value); setLinkError(''); }} />}{!pages.loading && wikiId && !rows.length && <p className="memory-empty">没有匹配文档</p>}</div>
    </aside>
    <article className="memory-reader" aria-label="知识正文">{linkError && <p role="alert">{linkError}</p>}<Feedback state={doc} />{doc.data ? <><div className="memory-eyebrow">{items.find((w: any) => w.id === wikiId)?.name} / {doc.data.path}</div><h2>{doc.data.title || '知识正文'}</h2><Document title={doc.data.title} content={doc.data.content ?? ''} navigate={href => {
      const target = knowledgeLink(path, href, rows); if (target) {
        setSelected(target); setLinkError('');
        const parts = target.split('/'); setOpen(v => [...new Set([...v,...parts.slice(0,-1).map((_: string,i: number) => parts.slice(0,i+1).join('/'))])]);
      } else setLinkError('此链接未匹配到当前目录中的文档。请清空搜索后重试，或搜索文档名称。');
    }} /></> : !doc.loading && !doc.error && <div className="memory-empty"><BookOpen size={36} aria-hidden="true" /><h3>从目录开始阅读</h3><p>平台上的知识，在当前工作台直接查看。</p></div>}</article>
  </div>;
}
function Skills({ items, selected, change, install, revision }: { items: any[]; selected: string[]; change: (id: string) => void; install: (id: string) => void; revision: number }) {
  const [query, setQuery] = useState(''), [id, setId] = useState('');
  const rows = items.filter(i => (i.name + i.description + i.id).toLowerCase().includes(query.toLowerCase()));
  const detail = items.find(i => i.id === id);
  const content = useResource(detail ? { action: 'skills/content', id: detail.id } : undefined, revision);
  return <section className="memory-catalog" aria-label="技能目录"><div className="memory-toolbar"><label><Search size={16} aria-hidden="true" /><input aria-label="搜索技能" type="search" placeholder="搜索技能名称或功能" value={query} onChange={e => setQuery(e.target.value)} /></label><span>{rows.length} 个技能</span></div>
    <div className="memory-cards">{rows.map(item => <article className={'memory-resource-card ' + (selected.includes(item.id) ? 'selected' : '')} key={item.id} aria-label={item.name}>
      <div className="memory-card-top"><span className="memory-resource-icon"><Puzzle size={20} aria-hidden="true" /></span><input type="checkbox" aria-label={'选择技能 ' + item.name} checked={selected.includes(item.id)} onChange={() => change(item.id)} /></div>
      <h3>{item.name}</h3><p className="memory-card-description">{item.description || '暂无描述'}</p><small className="memory-card-source" title={item.source_name || item.group}>{item.source_name || item.group || '平台技能'}</small>
      <div className="memory-card-actions"><button className="secondary" aria-label={'查看技能详情 ' + item.name} onClick={() => setId(item.id)}>详情</button><button className="secondary" onClick={() => install(item.id)}>安装技能</button></div>
    </article>)}{!rows.length && <p className="memory-empty">没有匹配的技能</p>}</div>
    {detail && <Modal title={'技能详情 · ' + detail.name} onClose={() => setId('')}><div className="modal-body memory-resource-detail"><p>{detail.description}</p><small className="muted">{detail.source_name || detail.group || '平台技能'}</small><Feedback state={content} />{content.data && <Document content={content.data.content ?? ''} />}
      <div className="modal-actions"><button className="secondary" onClick={() => setId('')}>关闭</button><button onClick={() => { setId(''); install(detail.id); }}>安装技能</button></div></div></Modal>}
  </section>;
}
function Mcps({ catalog, selected, change, install, revision }: { catalog: any[]; selected: string[]; change: (id: string) => void; install: (id: string) => void; revision: number }) {
  const services = useResource({ action: 'mcp/services' }, revision);
  const [query, setQuery] = useState(''), [id, setId] = useState('');
  const rows = (services.data?.items ?? []).filter((i: any) => (i.name + i.description + JSON.stringify(i.tools)).toLowerCase().includes(query.toLowerCase()))
    .sort((a: any, b: any) => Number(b.id === skillManagerId) - Number(a.id === skillManagerId));
  const item = services.data?.items.find((s: any) => s.id === id), available = catalog.find(s => s.id === item?.id);
  return <><section className="memory-catalog" aria-label="MCP 服务目录"><div className="memory-toolbar"><label><Search size={16} aria-hidden="true" /><input type="search" aria-label="搜索 MCP" placeholder="搜索服务或工具" value={query} onChange={e => setQuery(e.target.value)} /></label><span>{rows.length} 个服务</span></div><Feedback state={services} />
    <div className="memory-cards">{rows.map((row: any) => { const entry = catalog.find(c => c.id === row.id), enabled = entry?.installable; return <article className={'memory-resource-card ' + (selected.includes(row.id) ? 'selected' : '')} key={row.id} aria-label={row.name}>
      <div className="memory-card-top"><span className="memory-resource-icon"><Boxes size={20} aria-hidden="true" /></span>{row.id === skillManagerId && <span className="badge">推荐先装</span>}<span className="badge">{row.status === 'active' ? '可用' : row.status === 'disabled' ? '已停用' : '需检查'}</span><input type="checkbox" aria-label={'选择 MCP ' + row.name} disabled={!enabled} checked={selected.includes(row.id)} onChange={() => change(row.id)} /></div>
      <h3>{row.name}</h3><p className="memory-card-description">{row.id === skillManagerId ? '建议先安装，后续可在项目内检索并安装其他技能和 MCP。' : row.description || '暂无描述'}</p>{!enabled && <small className="memory-card-reason">{reasons[entry?.reason] || row.status_message || '暂不可自动安装'}</small>}<small className="memory-card-source">{row.transport.toUpperCase()} · {row.tools.length} 个工具</small>
      <div className="memory-card-actions"><button className="secondary" aria-label={'查看 MCP 详情 ' + row.name} onClick={() => setId(row.id)}>详情</button><button className="secondary" disabled={!enabled} onClick={() => install(row.id)}>安装 MCP</button></div>
    </article>; })}</div>
    {!services.loading && !services.error && !rows.length && <p className="memory-empty">没有匹配的 MCP 服务</p>}</section>
    {item && <Modal title={'MCP 详情 · ' + item.name} onClose={() => setId('')}><div className="modal-body memory-resource-detail"><p>{item.description}</p><dl><dt>接入地址</dt><dd>{item.entrypoint}</dd><dt>传输方式</dt><dd>{item.transport.toUpperCase()}</dd></dl><h3>工具目录 · {item.tools.length}</h3>{item.tools.map((tool: any) => <details className="memory-tool" key={tool.name}><summary>{tool.name}</summary><p>{tool.description}</p><pre>{JSON.stringify(tool.inputSchema,null,2)}</pre></details>)}
      {!available?.installable && <p>{reasons[available?.reason] || item.status_message || '暂不可自动安装'}</p>}<div className="modal-actions"><button className="secondary" onClick={() => setId('')}>关闭</button><button disabled={!available?.installable} onClick={() => { setId(''); install(item.id); }}>安装 MCP</button></div></div></Modal>}
  </>;
}
const bytes = (size: number) => size < 1024 ? size + ' B' : size < 1048576 ? (size/1024).toFixed(1)+' KB' : (size/1048576).toFixed(1)+' MB';
function Files({ revision }: { revision: number }) {
  const [offset, setOffset] = useState(0), [input, setInput] = useState(''), [query, setQuery] = useState('');
  const data = useResource({ action: 'files/list', offset, query }, revision);
  return <section className="memory-files" aria-label="文件列表"><div className="memory-node-list">{data.data?.nodes.map((node: any) => <article key={node.id}><FolderOpen size={20} aria-hidden="true" /><span><b>{node.name}</b><small>{node.role === 'primary' ? '主存储' : '备份存储'}</small></span><span className="badge">{node.state === 'ready' ? '可用' : node.state}</span></article>)}</div>
    <div className="memory-toolbar"><form className="memory-search-form" onSubmit={e => { e.preventDefault(); setQuery(input); setOffset(0); }}><input type="search" aria-label="搜索文件" placeholder="搜索文件名" value={input} onChange={e => setInput(e.target.value)} /><button className="secondary">搜索</button></form><span>{data.data?.page.total ?? 0} 个文件</span></div><Feedback state={data} />
    {data.data && <><div className="memory-file-table"><table><thead><tr><th>文件名称</th><th>类型</th><th>大小</th><th>上传者</th><th>状态</th><th>创建时间</th></tr></thead><tbody>{data.data.files.map((file: any) => <tr key={file.id}><td><details><summary>{file.name}</summary><small>SHA-256：{file.sha256}<br/>标识：{file.id}</small></details></td><td>{file.file_type}</td><td>{bytes(file.size)}</td><td>{file.owner_name || '本人'}</td><td>{file.state === 'ready' ? '可用' : file.state}</td><td>{new Date(file.created_at).toLocaleString()}</td></tr>)}</tbody></table>{!data.data.files.length && <p className="memory-empty">没有匹配文件</p>}</div><div className="memory-pagination"><span>第 {Math.floor(offset/200)+1} 页</span><button className="secondary" disabled={offset === 0} onClick={() => setOffset(v => Math.max(0,v-200))}>上一页</button><button className="secondary" disabled={!data.data.page.has_more} onClick={() => setOffset(v => v+200)}>下一页</button></div></>}
  </section>;
}
export function MemoryCenterPanel({ s }: { s: Snapshot }) {
  const [tab, setTab] = useState<Tab>('knowledge'), [revision, setRevision] = useState(0);
  const [status, setStatus] = useState<any>(), [catalog, setCatalog] = useState<{ skills: any[]; mcps: any[] }>({ skills: [], mcps: [] });
  const [error, setError] = useState(''), [loading, setLoading] = useState(true), [drawer, setDrawer] = useState(false), [busy, setBusy] = useState(false);
  const [skills, setSkills] = useState<string[]>([]), [mcps, setMcps] = useState<string[]>([]), [projects, setProjects] = useState<string[]>([]);
  const [clientId, setClientId] = useState(newRequestId), [request, setRequest] = useState<InstallRequest>();
  const local = s.projects.filter(p => !p.controller && p.target.kind === 'local');
  const connect = async (force = false) => {
    setLoading(true); setError('');
    try { await api('memory/connect', { force }); const [state, resources] = await Promise.all([api('memory/status'), api('memory/catalog')]); setStatus(state); setCatalog(resources); setRevision(v => v+1); }
    catch (e) { setError(e instanceof Error ? e.message : '记忆中心连接失败'); }
    finally { setLoading(false); }
  };
  useEffect(() => { void connect(); }, [s.account?.username]);
  useEffect(() => { if (!status?.connected) return; let disposed = false;
    const timer = setInterval(() => { void api('memory/status').then(v => { if (!disposed) setStatus(v); }).catch(() => {}); }, 3000);
    return () => { disposed = true; clearInterval(timer); };
  }, [status?.connected]);
  const reset = () => { setRequest(undefined); setClientId(newRequestId()); };
  const chooseSkill = (id: string) => { setSkills(v => toggle(v,id)); reset(); }, chooseMcp = (id: string) => { setMcps(v => toggle(v,id)); reset(); };
  const add = (kind: 'skill' | 'mcp', id: string) => { if (kind === 'skill') setSkills(v => [...new Set([...v,id])]); else setMcps(v => [...new Set([...v,id])]); reset(); setDrawer(true); };
  const install = async () => {
    setBusy(true); setError('');
    try { const result = await api('memory/install', { projectIds: projects, skillIds: skills, mcpIds: mcps, requestId: clientId }); setRequest(result); setStatus((old: any) => ({ ...old, requests: [result, ...(old?.requests || []).filter((r: InstallRequest) => r.id !== result.id)] })); }
    catch (e) { setError(e instanceof Error ? e.message : '安装提交失败'); } finally { setBusy(false); }
  };
  const activeRequest: InstallRequest | undefined = status?.requests?.find((r: InstallRequest) => r.id === request?.id) || request;
  const installableTab = tab === 'skills' || tab === 'mcp';
  return <section className="memory-center" aria-label="记忆中心"><header className="memory-heading">
    <nav className="project-tabs memory-tabs" aria-label="记忆中心资源">{tabs.map(([id,name,Icon]) => <button key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => { setTab(id); setDrawer(false); }}><Icon size={17} aria-hidden="true" />{name}{id === 'skills' && <small>{catalog.skills.length}</small>}{id === 'mcp' && <small>{catalog.mcps.length}</small>}</button>)}</nav>
    <div className="memory-heading-actions"><span className="memory-identity" title={s.account?.username}><i aria-hidden="true" />{loading ? '正在关联' : status?.connected ? '已连接' : '待连接'}</span><button className="secondary" onClick={() => void connect()} disabled={loading}>刷新资源</button>{installableTab && <button onClick={() => setDrawer(true)} disabled={!status?.connected || !skills.length && !mcps.length}>安装到项目{skills.length + mcps.length ? ` · ${skills.length + mcps.length}` : ''}</button>}</div></header>
    {error && <div className="error-banner" role="alert">{error}</div>}
    <div className="memory-pages">{loading && <div className="memory-empty" role="status">正在关联本人平台资源…</div>}{!loading && !status?.connected && <div className="memory-empty"><h3>记忆中心尚未连接</h3><p>连接智能测试工作台后，自动关联同一 OA 用户。</p><button onClick={() => void connect(true)}>重新连接</button></div>}
      {!loading && status?.connected && (tab === 'knowledge' ? <Knowledge revision={revision} /> : tab === 'skills' ? <Skills items={catalog.skills} selected={skills} change={chooseSkill} install={id => add('skill',id)} revision={revision} /> : tab === 'mcp' ? <Mcps catalog={catalog.mcps} selected={mcps} change={chooseMcp} install={id => add('mcp',id)} revision={revision} /> : <Files revision={revision} />)}</div>
    {drawer && installableTab && <Modal title="安装到项目" onClose={() => setDrawer(false)}><div className="modal-body memory-install"><p className="muted">选择项目后，将在每个项目中创建独立安装对话。</p>{error && <p className="error-banner" role="alert">{error}</p>}<fieldset><legend>目标项目（可多选）</legend>{local.length ? local.map(p => <label key={p.id}><input type="checkbox" checked={projects.includes(p.id)} onChange={() => { setProjects(toggle(projects,p.id)); reset(); }} />{p.name}</label>) : <p>请先关联本地项目</p>}</fieldset>
      <div className="memory-selection-title"><h4>已选资源 · {skills.length+mcps.length}</h4><button className="secondary" onClick={() => { setSkills([]); setMcps([]); reset(); }}>清空</button></div>
      <div className="memory-selected-items">{[...skills.map(id => ({ ...catalog.skills.find(i => i.id === id), kind: '技能' })), ...mcps.map(id => ({ ...catalog.mcps.find(i => i.id === id), kind: 'MCP' }))].map(item => <div key={item.kind+item.id}><Check size={15} aria-hidden="true" /><span>{item.name}<small>{item.kind}</small></span><button className="secondary" aria-label={'移除 '+item.name} onClick={() => item.kind === '技能' ? chooseSkill(item.id) : chooseMcp(item.id)}>移除</button></div>)}</div>
      {!skills.length && !mcps.length && <p className="muted">在技能或 MCP 页勾选资源，支持多选。</p>}
      <div className="memory-install-footer"><p>{projects.length} 个项目 · {skills.length} 个技能 · {mcps.length} 个 MCP</p><button disabled={busy || !projects.length || !skills.length && !mcps.length || Boolean(activeRequest)} onClick={() => void install()}>{busy ? '正在创建…' : activeRequest ? labels[activeRequest.state] : '安装'}</button>{activeRequest && <p role="status">{activeRequest.state === 'queued' || activeRequest.state === 'running' ? '正在目标项目中创建和执行独立安装对话，可继续浏览。' : labels[activeRequest.state]}</p>}</div>
      {status?.requests?.length > 0 && <section className="memory-history" aria-label="安装进度"><h4>安装进度</h4>{status.requests.slice(0,10).map((r: InstallRequest) => <div key={r.id} className="memory-receipt"><b>{labels[r.state]}</b><p>{r.projects.map(p => p.name).join('、')}</p>{r.dispatchError && <p>{r.dispatchError}</p>}{r.jobs?.map(job => <div key={job.projectId}>{job.error && <small>{job.error}</small>}<button className="secondary" onClick={() => window.parent.postMessage({type:'amr-test-work/open-session',sessionId:job.sessionId},window.location.origin)}>查看{r.projects.find(p => p.id === job.projectId)?.name}安装对话</button></div>)}{r.results?.map((item: any,i: number) => <small key={i}>{item.kind === 'skill' ? '技能' : 'MCP'} {item.id} · {item.status === 'failed' ? item.error : item.activation === 'pending' ? '已配置，待验证连接' : item.status === 'already_installed' ? '已存在' : '已安装，下轮对话可用'}</small>)}</div>)}</section>}
    </div></Modal>}</section>;
}
export function PlatformConnections({workbenchControls}: {workbenchControls?: React.ReactNode}) {
  const [platforms,setPlatforms] = useState<any[]>([]), [error,setError] = useState('');
  const [loading,setLoading] = useState(false), [connecting,setConnecting] = useState(false);
  const mounted = useRef(false), reading = useRef(false);
  const load = async (background = false) => {
    if (reading.current) return;
    reading.current = true;
    if (!background) { setLoading(true); setError(''); }
    try { const value = await api('platforms'); if (mounted.current) setPlatforms(value.platforms); }
    catch (e) { if (mounted.current && !background) setError(e instanceof Error ? e.message : '无法读取连接状态'); }
    finally { reading.current = false; if (mounted.current && !background) setLoading(false); }
  };
  useEffect(() => {
    mounted.current = true;
    void load();
    const timer = setInterval(() => { void load(true); }, 3000);
    return () => { mounted.current = false; clearInterval(timer); };
  }, []);
  const connect = async () => {
    setConnecting(true);setError('');
    try { await api('memory/connect',{force:true}); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : '账号关联失败'); }
    finally { setConnecting(false); }
  };
  return <section className="platform-connections" aria-labelledby="platform-connections-title">
    <div className="settings-section-heading"><Cloud size={18} aria-hidden="true" /><h2 id="platform-connections-title">平台连接</h2><button className="secondary" disabled={loading} onClick={() => void load()}><RefreshCw size={14} aria-hidden="true" />{loading ? '刷新中…' : '刷新状态'}</button></div>
    <p className="settings-section-description">使用当前 OA 账号连接工作台与记忆中心。</p>
    {error && <p role="alert" className="platform-connection-error">{error}</p>}
    {!platforms.length && loading && <p role="status" className="muted">正在读取连接状态…</p>}
    <div className="memory-platforms">{platforms.map(p => <article className="platform-connection-card" key={p.id} aria-label={p.name}>
      <div className="platform-connection-heading"><span className="platform-connection-icon" aria-hidden="true">{p.id === 'memory' ? <BookOpen size={20} /> : <Cloud size={20} />}</span><h3>{p.name}</h3><span className="connection-status" role="status" data-connected={p.connected}>{p.connected ? '已连接' : p.connecting ? '正在关联…' : p.error ? '等待重试' : '待连接'}</span></div>
      <p className="platform-connection-address">{p.base}</p>
      <p className="platform-connection-capabilities">{p.capabilities.join(' · ')}</p>
      {p.error && <p role="alert" className="platform-connection-error">{p.error}</p>}
      <div className="platform-connection-controls">{p.id === 'workbench' ? workbenchControls : p.id === 'memory' && <button className="secondary" disabled={connecting || p.connecting} onClick={() => void connect()}>{connecting || p.connecting ? '正在关联…' : p.connected ? '重新关联账号' : '重试关联'}</button>}</div>
    </article>)}</div>
  </section>;
}
