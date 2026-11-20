import { MemoryCenterPanel, PlatformConnections } from "./memory-center.js";
import { CodexRuntimeSettings } from "./codex-runtime.js";
import { newRequestId } from "./request-id.js";
import { ControllerPanel } from "./controller.js";
import React, {
  useEffect,
  useRef,
  useState,
  useCallback,
  type FormEvent,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import {
  MessageSquare,
  CheckSquare,
  Workflow,
  CalendarDays,
  Files,
  Search,
  RefreshCw,
  Link2,
  Users,
  UserRound,
  ChevronRight,
  ArrowUpRight,
  Plus,
  Pause,
  FolderOpen,
  X,
  Check,
  LogOut,
  AlertCircle,
  Send,
  Inbox,
  Activity,
  ChevronLeft,
  Bot,
} from "lucide-react";
import type {
  State,
  WorkProject,
  Target,
  Chat,
  Message,
  Model,
  Policy,
  Todo,
} from "../src/types.js";
import type { CloudCatalog } from "../src/cloud.js";
import "./style.css";
import { followHostTheme } from "./theme.js";
import { api, loadSnapshot, WorkbenchConnectionError, type SnapshotCache, type Snapshot, type Catalog } from "./ui.js";
import { AttachmentCard } from "./attachments.js";
import { Bots, ProjectSettings, ProjectBinding } from "./projects.js";
import { WorkOverview } from "./work-overview.js";
import { isPendingTodo, isRunningTodo } from "../src/todo-tracking.js";
import { TodoRow, TodoMore } from "./todo-row.js";
import { todoStatus } from "./todo-status.js";
import { Modal } from "./modal.js";
import { todoAge, todoAgeOptions, todoSourceTime, type TodoAge } from "./todo-time.js";
import { Messages } from "./messages.js";
import { Documents } from "./documents.js";
followHostTheme();
type View =
  | "memory"
  | "controller"
  | "messages"
  | "todos"
  | "runs"
  | "calendar"
  | "documents"
  | "settings"
  | "bots"
  | "project-settings";
const labels = {
  answer: "答复问题",
  summarize: "整理摘要",
  investigate: "排查分析",
  test: "执行测试",
  change: "修改操作",
};
const statusLabels: Record<string, string> = {
  pending: "待确认",
  running: "执行中",
  queued: "启动中",
  done: "本轮结束",
  failed: "执行失败",
  unknown: "待核对",
  draft: "待发送",
  sent: "已发送",
  sending: "发送中",
  dismissed: "已忽略",
  closed: "已关闭",
};
const date = (n: number) =>
  new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(n);
const toggle = (a: string[], id: string) =>
  a.includes(id) ? a.filter((x) => x !== id) : [...a, id];
function Mark({ small = false }: { small?: boolean }) {
  return (
    <div className={"mark " + (small ? "small" : "")} aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
      <i />
      <i />
      <i />
    </div>
  );
}
function Badge({
  children,
  tone = "",
}: {
  children: ReactNode;
  tone?: string;
}) {
  return <span className={"badge " + tone}>{children}</span>;
}
function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <Inbox size={32} />
      <h3>{title}</h3>
      {children && <p>{children}</p>}
    </div>
  );
}
function Login({
  s,
  run,
  cloudBase,
  onDone,
}: {
  s: Snapshot;
  run: (fn: () => Promise<void>) => void;
  cloudBase?: string;
  onDone?: () => void;
}) {
  const [username, setUsername] = useState(s.account?.username ?? ""),
    [password, setPassword] = useState(""),
    [dshCredential, setDshCredential] = useState(""),
    [platformBase, setPlatformBase] = useState(cloudBase || s.cloudUrl || "http://10.43.104.178:32083"),
    [network, setNetwork] = useState(s.account?.network ?? "blue");
  return (
    <main className="login">
      <div className="login-intro">
        <Mark />
        <h1>amr-test-work</h1>
        <p>智能测试工作台</p>
      </div>
      <section className="login-form">
        <h2>OA 登录</h2>
        <p className="muted">一次完成 HikLink 与 HikBot 认证。OA 密码由 DSH 原生凭据服务保存，登录过期后自动重新认证。</p>
        {cloudBase && <p className="muted">同时连接云端平台：{cloudBase}</p>}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              try {
                await api("login", {
                  username,
                  password,
                  network,
                  ...((cloudBase || dshCredential.trim()) ? { cloudBase: platformBase } : {}),
                  ...(dshCredential.trim() ? { dshCredential: dshCredential.trim() } : {}),
                });
                onDone?.();
              } finally {
                setPassword("");
                setDshCredential("");
              }
            });
          }}
        >
          <label>
            OA 用户名
            <input
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />
          </label>
          <label>
            OA 密码
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
          <label>
            网络
            <select
              value={network}
              onChange={(e) => setNetwork(e.target.value)}
            >
              <option value="blue">蓝网</option>
              <option value="red">红网</option>
              <option value="test-blue">蓝网测试环境</option>
              <option value="test-red">红网测试环境</option>
            </select>
          </label>
          <details>
            <summary>使用 DSH 专用凭证连接平台</summary>
            <label>平台地址<input value={platformBase} onChange={e => setPlatformBase(e.target.value)} /></label>
            <label>DSH 专用凭证<input type="password" autoComplete="off" value={dshCredential} onChange={e => setDshCredential(e.target.value)} placeholder="在平台 HikBot 页面查看，无需 SSO" /></label>
          </details>
          <button className="primary wide">
            登录
            <ChevronRight size={16} />
          </button>
        </form>
      </section>
    </main>
  );
}
function App() {
  const creatingProject = new URLSearchParams(location.search).has("createProject");
  const [s, setS] = useState<Snapshot>();
  const [,setClock]=useState(0);
  useEffect(()=>{
    const timer=setInterval(()=>{if(document.visibilityState!=="hidden")setClock(value=>value+1);},30000);
    return ()=>clearInterval(timer);
  },[]);
  const [catalog, setCatalog] = useState<Catalog>({ projects: [], models: [] });
  const [view, setView] = useState<View>(() => { const value = new URLSearchParams(location.search).get("view"); return ["controller", "messages", "todos", "memory", "runs", "project-settings", "calendar", "documents", "bots", "settings"].includes(value ?? "") ? value as View : "todos"; });
  const [projectId, setProjectId] = useState<string | undefined>(() => new URLSearchParams(location.search).get("project") ?? undefined);
  const [reauth, setReauth] = useState<string>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [binding, setBinding] = useState<string[] | undefined>(() => new URLSearchParams(location.search).has("addProject") ? [] : undefined);
  const [batch, setBatch] = useState<{ ids: string[]; mode: "follow" | "execute" }>();
  const [stateError, setStateError] = useState("");
  const [replyFilterRequest, setReplyFilterRequest] = useState(0);
  const [todoOpening, setTodoOpening] = useState(0);
  const [todoFilter, setTodoFilter] = useState<"pending" | "owner" | undefined>(() => { const filter = new URLSearchParams(location.search).get("todoFilter"); return filter === "pending" || filter === "owner" ? filter : undefined; });
  const openTodos = (id?: string, filter?: "pending" | "owner") => {
    setProjectId(id); setTodoFilter(filter); setTodoOpening(value => value + 1); setView("todos");
  };
  const [catalogError, setCatalogError] = useState("");
  const stateRequest = useRef(0);
  const snapshotCache = useRef<SnapshotCache>(undefined);
  const currentView=useRef(view);
  currentView.current=view;
  const refresh = useCallback(async () => {
    const current = ++stateRequest.current, requestedView=currentView.current;
    try {
      const snapshot = await loadSnapshot(requestedView,snapshotCache.current);
      if (stateRequest.current === current && currentView.current===requestedView) { snapshotCache.current=snapshot; setS(snapshot.value); setStateError(""); }
    } catch (e) {
      if (stateRequest.current === current && currentView.current===requestedView) setStateError(e instanceof Error ? e.message : "无法读取工作台状态");
    }
  }, []);
  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      await refresh();
      if (!disposed) timer = setTimeout(poll, 3000);
    };
    void poll();
    return () => { disposed = true; clearTimeout(timer); };
  }, [refresh,view]);
  const needsModelCatalog = creatingProject || !!binding || view === "controller" || view === "project-settings";
  useEffect(() => {
    if (!needsModelCatalog) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const next = await api<Catalog>("catalog");
        if (!disposed) { setCatalog(next); setCatalogError(""); }
      } catch (e) {
        if (disposed) return;
        setCatalogError(e instanceof Error ? e.message : "无法读取工作台模型");
        if (e instanceof WorkbenchConnectionError) timer = setTimeout(load, 3000);
      }
    };
    void load();
    return () => { disposed = true; clearTimeout(timer); };
  }, [needsModelCatalog, binding, projectId]);
  useEffect(() => {
    if (view !== "todos" || !s?.account || document.visibilityState === "hidden") return;
    const ids = s.todos.filter(t => (!projectId || t.projectId === projectId) && !(s.seenTodoIds ?? []).includes(t.id)).map(t => t.id).slice(0, 1000);
    if (!ids.length) return;
    let active = true;
    void api("todos/seen", { ids, owner: s.account.username }).then(async () => {
      if (active) {
        await refresh();
        if (window.parent !== window) window.parent.postMessage({type:"amr-test-work/todos-seen"}, location.origin);
      }
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [view, projectId, s, refresh]);
  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作失败");
    } finally {
      setBusy(false);
    }
  };
  const visibleError = error || stateError || (needsModelCatalog && catalogError);
  useEffect(() => {
    if (!creatingProject || !s) return;
    const content = document.getElementById("project-creation");
    if (!content) return;
    const observer = new ResizeObserver(() => window.parent.postMessage({type:"amr-test-work/project-size",height:content.getBoundingClientRect().height}, location.origin));
    observer.observe(content);
    return () => observer.disconnect();
  }, [creatingProject, !!s]);
  if (!s)
    return (
      <div className="loading">
        <Mark />
        <p>{visibleError || "正在连接本地工作台…"}</p>
        <button onClick={() => void refresh()}>重试</button>
      </div>
    );
  if (creatingProject) {
    const close = () => window.parent.postMessage({type:"amr-test-work/close-project"}, location.origin);
    return <section id="project-creation" aria-label="项目配置" onKeyDown={event => {
      if (event.key === "Escape" && !event.defaultPrevented) {event.preventDefault();close();}
    }}>
      <div className="modal-head"><h2>新建项目</h2><button className="icon" aria-label="关闭" onClick={close}><X size={19} aria-hidden="true" /></button></div>
      {visibleError && <p role="alert" className="inline-error">{visibleError}</p>}
      {!s.account || !s.botAuthenticated ? <Login s={s} run={fn => void run(fn)} /> : <ProjectBinding ids={[]} s={s} catalog={catalog} onClose={close}
        onComplete={async id => {window.parent.postMessage({type:"amr-test-work/project-created",projectId:id}, location.origin);}} />}
    </section>;
  }
  const nav: [View, string][] = [
    ["controller", "主控配置"],
    ["messages", "消息"],
    ["todos", "待办事项"],
    ["memory", "记忆中心"],
    ["runs", "执行记录"],
    ["calendar", "日历与会议"],
    ["documents", "云文档"],
    ["bots", "HikBot"],
    ["settings", "设置"],
  ];
  const newTodos = s.todos.filter(t => !(s.seenTodoIds ?? []).includes(t.id));
  const project = s.projects.find((p) => p.id === projectId);
  const scoped = project
    ? {
        ...s,
        todos: s.todos.filter((t) => t.projectId === project.id),
        runs: s.runs.filter((r) => r.projectId === project.id),
        replies: s.replies.filter((r) =>
          s.runs.some((x) => x.id === r.runId && x.projectId === project.id),
        ),
      }
    : s;
  return (
    <div aria-busy={busy} className="app">
      {visibleError && (
        <div role="alert" className="toast">
          <AlertCircle size={18} />
          <span>{visibleError}</span>
          <button aria-label="关闭提示" onClick={() => {
            if (error) setError(""); else if (stateError) setStateError(""); else setCatalogError("");
          }}>
            <X size={16} />
          </button>
        </div>
      )}
      {busy && <div className="busy-line" />}
      {s.mode === "fixture" && (
        <div className="fixture-label">模拟数据 · 仅用于界面回归</div>
      )}
      {!s.account || !s.botAuthenticated || reauth !== undefined ? (
        <Login
          s={s}
          run={(fn) => void run(fn)}
          cloudBase={reauth}
          onDone={() => setReauth(undefined)}
        />
      ) : (
        <div className={"shell" + (new URLSearchParams(location.search).get("embedded") === "1" ? " embedded" : "")}>
          <aside className="nav">
            <div className="brand">
              <Mark small />
              <div>
                <b>amr-test-work</b>
                <span>智能测试工作台</span>
              </div>
            </div>
            <div className="nav-label">工作空间</div>
            <nav>
              {nav.map(([id, title]) => (
                <button
                  key={id}
                  className={
                    (view === id && !project) ||
                    (id === "controller" && !!project?.controller)
                      ? "selected"
                      : ""
                  }
                  onClick={() => {
                    if (id === "todos") openTodos();
                    else { setProjectId(undefined); setView(id); }
                  }}
                >
                  {title}
                  {id === "todos" && newTodos.length > 0 && (
                    <em aria-label={`${newTodos.length} 项新增待办`}>{newTodos.length}</em>
                  )}
                </button>
              ))}
            </nav>
            <div className="project-nav">
              <div className="nav-label">
                项目{" "}
                <button
                  className="icon"
                  aria-label="新建项目"
                  onClick={() => setBinding([])}
                >
                  <Plus size={13} />
                </button>
              </div>
              {s.projects
                .filter((p) => !p.controller)
                .map((p) => (
                  <button key={p.id} className={projectId === p.id ? "selected" : ""} onClick={() => {openTodos(p.id);}}>
                    <FolderOpen size={14} /><span>{p.name}</span>
                  </button>
                ))}
            </div>
            <div className="nav-bottom">
              <div className="profile">
                <span>{s.account.username.slice(0, 1).toUpperCase()}</span>
                <div>
                  <b>{s.account.username}</b>
                  <small>
                    {s.account.network === "blue" ? "蓝网" : "其他网络"} ·{" "}
                    {s.account.status === "expired" ? "登录已失效" : "已登录"}
                  </small>
                </div>
              </div>
            </div>
          </aside>
          <div className="workspace">
            {s.lastError && (
              <div className="error-banner">
                <AlertCircle size={17} />
                {s.lastError}
                <button onClick={() => setView("settings")}>查看设置</button>
              </div>
            )}
            <main aria-label={nav.find(([id]) => id === view)?.[1] ?? (view === "project-settings" ? "项目设置" : "项目管理")} className={"content" + (view === "messages" ? " messages-content" : "")}>
              {project && ["project-settings", "todos", "runs"].includes(view) && <>
                <div className="project-page-bar">
                <nav className="project-tabs" aria-label="项目页面">
                  {([["todos", "待办事项"], ["runs", "执行记录"], ["project-settings", "项目设置"]] as [View, string][]).map(([id,label]) => <button key={id} aria-current={view === id ? "page" : undefined} onClick={() => id === "todos" ? openTodos(project?.id) : setView(id)}>{label}</button>)}
                </nav></div>
              </>}
              {view === "memory" && <MemoryCenterPanel key={s.account?.username} s={s} />}
              {view === "controller" && (
                <ControllerPanel
                  key={JSON.stringify([s.account?.username,s.projects.find((p) => p.controller)?.id])}
                  s={s}
                  catalog={catalog}
                  run={run}
                  onChannelSettings={() => {
                    setProjectId(s.projects.find((p) => p.controller)?.id);
                    setView("project-settings");
                  }}
                />
              )}
              {view === "messages" && (
                <>
                  <WorkOverview s={s} onPendingReplies={()=>setReplyFilterRequest(v=>v+1)} onPendingTodos={() => {
                    openTodos(undefined, "pending");
                    if (window.parent !== window) window.parent.postMessage({type:"amr-test-work/open-pending-todos"}, location.origin);
                  }} onOwnerTodos={() => {
                    openTodos(undefined, "owner");
                    if (window.parent !== window) window.parent.postMessage({type:"amr-test-work/open-owner-todos"}, location.origin);
                  }} />
                  <Messages
                    key={s.account?.username} replyFilterRequest={replyFilterRequest} onRefresh={()=>void refresh()}
                    s={s}
                    onBind={setBinding}
                    run={(fn) => void run(fn)}
                  />
                </>
              )}
              {view === "todos" && (
                <Todos
                  key={(project?.id ?? "all") + ":" + todoOpening}
                  initialFilter={todoFilter}
                  s={s}
                  projectId={project?.id}
                  busy={busy}
                  onExecute={(ids, mode = "follow") => setBatch({ ids, mode })}
                  run={(fn) => void run(fn)}
                />
              )}
              {view === "runs" && (
                <Runs s={scoped} run={(fn) => void run(fn)} />
              )}
              {view === "calendar" && (
                <Office kind="calendar" run={(fn) => void run(fn)} />
              )}
              {view === "documents" && (
                <Documents s={s} run={(fn) => void run(fn)} />
              )}
              {view === "bots" && <Bots s={s} run={(fn) => void run(fn)} />}
              {view === "project-settings" && project && (
                <ProjectSettings key={project.id} s={s} p={project} catalog={catalog} run={run}>
                  <ProjectRules s={s} p={project} run={run} />
                </ProjectSettings>
              )}
              {view === "settings" && (
                <Preferences
                  onSignIn={setReauth}
                  s={s}
                  run={(fn) => void run(fn)}
                />
              )}
            </main>
          </div>
          <aside className="activity">
            <div className="activity-heading">
              <Activity size={16} />
              <b>工作动态</b>
            </div>
            <div className="activity-summary">
              <span className="eyebrow">当前状态</span>
              <b>
                {s.runs.filter((r) => r.state === "running").length}{" "}
                <small>个任务执行中</small>
              </b>
              <p>
                {s.workProgress.draftReplies}{" "}
                条反馈待发送
              </p>
            </div>
            <div className="section-title">最近事件</div>
            {!s.events.length ? (
              <p className="muted">
                关联会话后，这里会记录消息整理与任务进展。
              </p>
            ) : (
              s.events.slice(0, 15).map((e) => (
                <div className="event" key={e.id}>
                  <span className={"event-dot " + e.stage} />
                  <b>{e.title}</b>
                  {e.detail && <p>{e.detail}</p>}
                  <time>{date(e.time)}</time>
                </div>
              ))
            )}
          </aside>
        </div>
      )}
      {binding && (
        <Modal
          title={binding.length ? `关联 ${binding.length} 个会话` : "新建项目"}
          onClose={() => setBinding(undefined)}
        >
          <ProjectBinding
            ids={binding}
            s={s}
            catalog={catalog}
            onClose={() => setBinding(undefined)}
            onComplete={async (id) => {
              await refresh();
              setBinding(undefined);
              setProjectId(id);
              setView("project-settings");
            }}
          />
        </Modal>
      )}
      {batch && (
        <Modal title="处理所选待办" onClose={() => setBatch(undefined)}>
          <BatchExecution ids={batch.ids} initialMode={batch.mode} s={s} busy={busy} error={error} onClose={() => setBatch(undefined)}
            onConfirm={(mode, targets) => void run(async () => {
              await api(mode === "follow" ? "todos/auto-progress" : "execute", mode === "follow" ? { ids: batch.ids, enabled: true } : { ids: batch.ids, targets });
              setBatch(undefined);
              if (mode === "execute") setView("runs");
            })} />
        </Modal>
      )}
    </div>
  );
}
function BatchExecution({ ids, initialMode, s, busy, error, onClose, onConfirm }: {
  ids: string[]; initialMode: "follow" | "execute"; s: Snapshot; busy: boolean; error: string; onClose: () => void;
  onConfirm: (mode: "follow" | "execute", targets: Record<string, string>) => void;
}) {
  const [mode, setMode] = useState(initialMode);
  const projects = s.projects.filter(p => !p.controller);
  const todos = ids.map(id => s.todos.find(t => t.id === id));
  const [targets, setTargets] = useState<Record<string, string>>(() => Object.fromEntries(
    todos.filter((t): t is Todo => !!t?.controllerId).map(t => [t.id,
      projects.some(p => p.id === t.projectId) ? t.projectId! :
      projects.some(p => p.id === t.recommendedProjectId) ? t.recommendedProjectId! : ""])
  ));
  const invalid = mode === "follow"
    ? !s.projects.some(p => p.controller) || todos.some(t => !t || !["pending", "running"].includes(t.state))
    : s.paused || todos.some(t => !t || t.state !== "pending" || !projects.some(p => p.id === (t.controllerId ? targets[t.id] : t.projectId)));
  return <div className="modal-body todo-batch-dialog">
    {error && <p role="alert" className="inline-error">{error}</p>}
    <fieldset className="todo-process-mode"><legend>处理方式 · {ids.length} 项</legend>
      <label><input type="radio" name="process-mode" checked={mode === "follow"} onChange={() => setMode("follow")}/>智能跟进<span>推荐</span></label>
      <label><input type="radio" name="process-mode" checked={mode === "execute"} onChange={() => setMode("execute")}/>直接执行</label>
    </fieldset>
    <p>{mode === "follow" ? "交办后，主控按条件调查、向原始来源澄清并推进当前本地工作；有阻塞的事项等待条件满足，新步骤仍需确认。" : "按项目合并启动任务。本次直接执行，不代表开启后续智能跟进。"}</p>
    <div className="batch-todo-list">{todos.map((t, i) => t ? <div className="confirm-row" key={t.id}>
      <CheckSquare size={17} /><div><b>{t.title}</b>
      {mode === "follow" ? <p className="batch-readiness">{todoStatus(t, s).ownership} · {todoStatus(t, s).label}<small>{todoStatus(t, s).reason}</small></p> : t.controllerId ? <label>执行项目 · {t.title}<select aria-label={"执行项目 · " + t.title}
        value={targets[t.id] ?? ""} onChange={e => setTargets(old => ({ ...old, [t.id]: e.target.value }))}>
        <option value="">选择执行项目</option>
        {projects.map(p => <option key={p.id} value={p.id}>{p.name} · {p.target.kind === "local" ? "本地 DSH" : "云 Agent"}</option>)}
      </select></label> : <p>{t.target.name} · {labels[t.action]}</p>}
      {mode === "execute" && t.needsClarification && <p>待澄清：{t.suggestion}</p>}
      {!(mode === "follow" ? ["pending", "running"].includes(t.state) : t.state === "pending") && <p className="inline-error">事项状态已变化，请返回重新选择。</p>}
      </div></div> : <p key={ids[i]} className="inline-error">事项已不存在，请返回重新选择。</p>)}</div>
    {invalid && <p role="status" className="inline-error">{mode === "follow" ? "请先配置主控，并核对事项是否仍可交办。" : "请核对事项状态、工作台是否暂停，并为每项待办选择执行项目。"}</p>}
    <div className="modal-actions"><button disabled={busy} onClick={onClose}>返回</button>
      <button className="primary" disabled={busy || invalid} onClick={() => onConfirm(mode, targets)}>{busy ? "处理中…" : mode === "follow" ? "确认跟进" : "确认并执行"}</button></div>
  </div>;
}
function Todos({
  initialFilter,
  s,
  projectId,
  busy,
  onExecute,
  run,
}: {
  initialFilter?: "pending" | "owner";
  s: Snapshot;
  projectId?: string;
  busy: boolean;
  onExecute: (ids: string[], mode?: "follow" | "execute") => void;
  run: (fn: () => Promise<void>) => void;
}) {
  const [selection, setSelected] = useState<string[]>([]);
  const [chosenFilter, setFilter] = useState(initialFilter ?? "auto");
  const [ageFilter, setAgeFilter] = useState<TodoAge>("all");
  const allFilterButton = useRef<HTMLButtonElement>(null);
  const now = Date.now();
  const times = new Map(s.todos.map(t => [t.id, todoSourceTime(t, s.messages)]));
  const scoped = projectId ? s.todos.filter(t => t.projectId === projectId) : s.todos;
  const needsOwner = new Set(scoped.filter(t => isPendingTodo(t) && todoStatus(t, s).needsOwnerAction).map(t => t.id));
  const pendingCount = scoped.filter(t => !t.consolidatedInto && isPendingTodo(t)).length;
  const runningCount = scoped.filter(t => !t.consolidatedInto && isRunningTodo(t)).length;
  const filter = chosenFilter === "auto" ? (needsOwner.size ? "owner" : "pending") : chosenFilter;
  const items = scoped
    .filter(t => !t.consolidatedInto || filter === "dismissed")
    .filter(t => filter === "all" || (filter === "owner" ? needsOwner.has(t.id) : filter === "pending" ? isPendingTodo(t) : filter === "running" ? isRunningTodo(t) : t.state === filter))
    .filter(t => ageFilter === "all" || todoAge(times.get(t.id), now) === ageFilter)
    .sort((a, b) => (times.get(b.id) ?? 0) - (times.get(a.id) ?? 0));
  const selectable = items.filter(t => ["pending", "running"].includes(t.state));
  const selected = selection.filter(id => selectable.some(t => t.id === id));
  return (
    <div className="todo-page">
      <div className="todo-filters">
        <div className="segmented" role="group" aria-label="事项状态">
          {[
            ["owner", `需我处理（${needsOwner.size}）`],
            ["pending", `待处理（${pendingCount}）`],
            ["running", `执行中（${runningCount}）`],
            ["done", "本轮结束"],
            ["dismissed", "已忽略"],
            ["closed", "已关闭"],
            ["all", "全部"],
          ].map(([key, title]) => (
            <button
              key={key}
              ref={key === "all" ? allFilterButton : undefined}
              aria-pressed={filter === key}
              onClick={() => {
                setFilter(key!);
                setSelected([]);
              }}
            >
              {title}
            </button>
          ))}
        </div>
        <select className="todo-age-filter" aria-label="按事项时间筛选" value={ageFilter} onChange={e => {
          setAgeFilter(e.target.value as TodoAge);
          setSelected([]);
        }}>
          {todoAgeOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      {items.length > 0 && <div className="todo-batch-bar" role="group" aria-label="批量操作">
        {selectable.length > 0 && <label className="todo-select-all">
          <input type="checkbox" aria-label="全选当前可处理事项"
            checked={selected.length === Math.min(100, selectable.length)}
            ref={node => { if (node) node.indeterminate = selected.length > 0 && selected.length < Math.min(100, selectable.length); }}
            onChange={e => setSelected(e.target.checked ? selectable.slice(0, 100).map(t => t.id) : [])} />全选
        </label>}
        <span className="todo-selection-count" role="status">{selected.length ? `已选 ${selected.length} / ${items.length} 项` : `${items.length} 项`}</span>
        {selectable.length > 100 && <small className="todo-batch-limit">每批最多 100 项</small>}
        {selected.length > 0 && <div className="todo-batch-actions">
          <button className="primary" disabled={busy} onClick={() => onExecute(selected)}>批量处理</button>
          <TodoMore label="更多批量操作">
            <button disabled={busy} onClick={() => run(async () => { await api("todos/auto-progress", { ids: selected, enabled: false }); setSelected([]); })}>暂停跟进</button>
            <button disabled={busy || selected.some(id => s.todos.find(t => t.id === id)?.state !== "pending")} onClick={() => run(async () => { await api("dismiss", { ids: selected }); setSelected([]); })}>忽略事项</button>
            <button onClick={() => setSelected([])}>取消选择</button>
          </TodoMore>
        </div>}
      </div>}
      <div className="todo-list">
        {!items.length ? (
          <Empty title={scoped.length ? "暂无符合条件的待办事项" : "暂无待办事项"}>
            {scoped.length > 0 && <button className="text-button" onClick={() => {
              setFilter("all");
              setAgeFilter("all");
              setSelected([]);
              allFilterButton.current?.focus();
            }}>查看全部事项</button>}
          </Empty>
        ) : (
          items.map(t => <TodoRow key={t.id} todo={t} sourceTime={times.get(t.id)} s={s} run={run} busy={busy}
            selected={selected.includes(t.id)}
            disabled={!["pending", "running"].includes(t.state) || (selected.length >= 100 && !selected.includes(t.id))}
            onSelect={() => setSelected(toggle(selected, t.id))} onExecute={ids => onExecute(ids, "execute")}/>)
        )}
      </div>
    </div>
  );
}
function Runs({
  s,
  run,
}: {
  s: Snapshot;
  run: (fn: () => Promise<void>) => void;
}) {
  const [reply, setReply] = useState<{ id: string; text: string }>();
  return (
    <>
      <div className="run-list">
        {!s.runs.length ? (
          <Empty title="暂无执行记录">在待办事项中选择任务并确认执行。</Empty>
        ) : (
          s.runs.map((r) => (
            <article className="run-card" key={r.id}>
              <div className="run-title">
                <span className="run-icon">
                  <Workflow size={20} />
                </span>
                <div>
                  <h3>{r.target.name}</h3>
                  <p>
                    {r.todoIds.length} 项待办 · {date(r.createdAt)}{r.harness === "codex" ? " · Codex CLI" : ""}
                  </p>
                </div>
                <Badge
                  tone={
                    r.state === "done"
                      ? "green"
                      : r.state === "failed"
                        ? "red"
                        : ""
                  }
                >
                  {r.modelWaiting ? "等待模型服务" : statusLabels[r.state]}
                </Badge>
              </div>
              <div className="run-tasks">
                {s.todos
                  .filter((t) => t.runId === r.id)
                  .map((t) => (
                    <span key={t.id}>
                      <Check size={14} />
                      {t.title}
                    </span>
                  ))}
              </div>
              {r.sessionId && (
                <div className="session-link">
                  <code>{r.sessionId}</code>
                  <button
                    onClick={() => {
                      if (r.target.kind === "local")
                        window.parent.postMessage(
                          {
                            type: "amr-test-work/open-session",
                            sessionId: r.sessionId,
                          },
                          window.location.origin,
                        );
                      else
                        window.open(
                          s.cloudUrl +
                            "/projects/ai-dialogues/" +
                            encodeURIComponent(r.sessionId!),
                          "_blank",
                          "noopener",
                        );
                    }}
                  >
                    打开执行对话
                    <ArrowUpRight size={14} />
                  </button>
                </div>
              )}
              {r.error && <p className="inline-error">{r.error}</p>}
              {r.result && (
                <details>
                  <summary>执行结果</summary>
                  <pre>{r.result}</pre>
                </details>
              )}
              {s.replies
                .filter((x) => x.runId === r.id)
                .map((x) => (
                  <div className="reply-row" key={x.id}>
                    <Send size={16} />
                    <div>
                      <b>
                        {s.chats.find((c) => c.id === x.chatId)?.name ??
                          x.chatId}
                      </b>
                      <p>{x.at.map((a) => "@" + a).join(" ")}</p>
                    </div>
                    <Badge>{statusLabels[x.state]}</Badge>
                    {x.state === "draft" && !x.clarification && (
                      <button
                        onClick={() => setReply({ id: x.id, text: x.text })}
                      >
                        核对并发送
                      </button>
                    )}
                    {x.state === "unknown" && (
                      <small>发送结果未知，请核对原会话，避免重复发送。</small>
                    )}
                  </div>
                ))}
            </article>
          ))
        )}
      </div>
      {reply && (
        <Modal title="核对反馈内容" onClose={() => setReply(undefined)}>
          <div className="modal-body">
            <p>
              发往：
              {
                s.chats.find(
                  (c) =>
                    c.id === s.replies.find((r) => r.id === reply.id)?.chatId,
                )?.name
              }{" "}
              ·{" "}
              {s.replies
                .find((r) => r.id === reply.id)
                ?.at.map((a) => "@" + a)
                .join(" ")}
            </p>
            <textarea
              aria-label="反馈内容"
              rows={12}
              maxLength={8000}
              value={reply.text}
              onChange={(e) => setReply({ ...reply, text: e.target.value })}
            />
            <div className="modal-actions">
              <button onClick={() => setReply(undefined)}>返回</button>
              <button
                className="primary"
                onClick={() =>
                  run(async () => {
                    await api("reply", reply);
                    setReply(undefined);
                  })
                }
              >
                <Send size={14} />
                确认发送
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
function Office({
  kind,
  run,
}: {
  kind: "calendar" | "documents";
  run: (fn: () => Promise<void>) => void;
}) {
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai",
  }).format(new Date());
  const [day, setDay] = useState(today);
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<any[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [mode, setMode] = useState("calendar");
  const [page, setPage] = useState(1);
  const [folder, setFolder] = useState("");
  const [calendars, setCalendars] = useState<any[]>([]);
  const [form, setForm] = useState(false);
  const [preview, setPreview] = useState<any>();
  const [data, setData] = useState({
    title: "",
    calendarNo: "",
    start: today + "T09:00",
    end: today + "T10:00",
    location: "",
    attendees: "",
    description: "",
  });
  const load = (nextPage = page, nextFolder = folder, nextQuery = query) =>
    run(async () => {
      const r = await api("office/list", {
        kind: kind === "documents" ? "documents" : mode,
        start: day + " 00:00:00",
        end: day + " 23:59:59",
        query: nextQuery,
        folder: nextFolder,
        page: nextPage,
      });
      setItems(r.items);
      setLoaded(true);
      setPage(nextPage);
    });
  const edit = (key: string, value: string) =>
    setData({ ...data, [key]: value });
  return (
    <>
      <div className="office-toolbar">
        {kind === "calendar" ? (
          <>
            <div className="segmented">
              {[
                ["calendar", "全部日程"],
                ["meetings", "会议日程"],
                ["free", "空闲查询"],
              ].map(([key, title]) => (
                <button
                  key={key}
                  className={mode === key ? "active" : ""}
                  onClick={() => {
                    setMode(key!);
                    setLoaded(false);
                    setItems([]);
                  }}
                >
                  {title}
                </button>
              ))}
            </div>
            <label className="inline-label">
              日期
              <input
                type="date"
                value={day}
                onChange={(e) => setDay(e.target.value)}
              />
            </label>
            {mode === "free" && (
              <input
                placeholder="参与人账号"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            )}
          </>
        ) : (
          <>
            <div className="search">
              <Search size={16} />
              <input
                aria-label="搜索云文档"
                placeholder="搜索文档标题或内容"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") load(1);
                }}
              />
            </div>
            <input
              aria-label="文件夹标识"
              placeholder="文件夹标识（浏览指定文件夹时填写）"
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
            />
          </>
        )}
        <button className="secondary" onClick={() => load(1)}>
          <Search size={15} />
          {kind === "documents" ? "搜索 / 加载" : "查询"}
        </button>
        {kind === "calendar" && (
          <button
            className="primary"
            onClick={() =>
              run(async () => {
                const r = await api("office/list", { kind: "calendars" });
                setCalendars(r.items);
                setForm(true);
              })
            }
          >
            <Plus size={16} />
            新建日程 / 会议
          </button>
        )}
      </div>
      {kind === "calendar" && mode === "meetings" && (
        <p className="muted small-text">
          当前 CLI
          按日历名称中的“会议”筛选；会议室资源占用需在公司会议系统核对。
        </p>
      )}
      <div className="office-list">
        {!loaded ? (
          <Empty
            title={
              kind === "documents"
                ? "输入关键词查询云文档"
                : "选择日期后查询日程"
            }
          />
        ) : !items.length ? (
          <Empty title="本次查询没有返回记录" />
        ) : (
          items.map((item, i) => {
            const title = String(
              item.title ??
                item.fileName ??
                item.name ??
                item.scheduleTitle ??
                "未命名记录",
            );
            const link = item.url ?? item.fileUrl ?? item.link;
            const valid =
              typeof link === "string" &&
              /^https:\/\/(?:[\w-]+\.)*hikvision\.com(?:\.cn)?\//.test(link);
            return (
              <article
                className="office-item"
                key={
                  item.id ??
                  item.fileToken ??
                  item.token ??
                  item.scheduleNo ??
                  i
                }
              >
                <span className="office-icon">
                  {kind === "documents" ? (
                    <Files size={22} />
                  ) : (
                    <CalendarDays size={22} />
                  )}
                </span>
                <div>
                  <h3>{title}</h3>
                  <p>
                    {String(
                      item.calendarTitle ??
                        item.creatorName ??
                        item.ownerName ??
                        item.ownerUid ??
                        "",
                    )}
                    {item.startTime
                      ? " · " +
                        (typeof item.startTime === "number"
                          ? date(item.startTime)
                          : String(item.startTime))
                      : ""}
                  </p>
                  {item.address && <small>{String(item.address)}</small>}
                </div>
                {valid && (
                  <a
                    className="button secondary"
                    href={link}
                    target="_blank"
                    rel="noreferrer"
                  >
                    打开
                    <ArrowUpRight size={14} />
                  </a>
                )}
                {item.folderToken && (
                  <button
                    onClick={() => {
                      setFolder(String(item.folderToken));
                      setQuery("");
                      load(1, String(item.folderToken), "");
                    }}
                  >
                    进入文件夹
                  </button>
                )}
                <details>
                  <summary>详情</summary>
                  <dl>
                    {Object.entries({
                      文档类型: item.type,
                      所有者: item.ownerName ?? item.ownerUid,
                      创建时间: item.createdTime
                        ? date(item.createdTime)
                        : undefined,
                      更新时间: item.modifiedTime
                        ? date(item.modifiedTime)
                        : undefined,
                      日历: item.calendarTitle,
                      开始时间: item.startTime,
                      结束时间: item.endTime,
                      地点: item.address,
                      说明: item.scheduleDesc,
                    })
                      .filter(
                        ([, v]) => v !== undefined && v !== null && v !== "",
                      )
                      .slice(0, 16)
                      .map(([key, value]) => (
                        <React.Fragment key={key}>
                          <dt>{key}</dt>
                          <dd>{String(value)}</dd>
                        </React.Fragment>
                      ))}
                  </dl>
                </details>
              </article>
            );
          })
        )}
      </div>
      {kind === "documents" && query && loaded && (
        <div className="pagination">
          <button disabled={page === 1} onClick={() => load(page - 1)}>
            <ChevronLeft size={15} />
            上一页
          </button>
          <span>第 {page} 页</span>
          <button disabled={items.length < 30} onClick={() => load(page + 1)}>
            下一页
            <ChevronRight size={15} />
          </button>
        </div>
      )}
      {form && (
        <Modal
          title={preview ? "确认预约信息" : "新建日程 / 会议"}
          onClose={() => {
            setForm(false);
            setPreview(undefined);
          }}
        >
          <div className="modal-body">
            {!preview ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  run(async () => {
                    setPreview(
                      await api("office/preview", {
                        ...data,
                        start: data.start.replace("T", " ") + ":00",
                        end: data.end.replace("T", " ") + ":00",
                      }),
                    );
                  });
                }}
              >
                <label>
                  主题
                  <input
                    value={data.title}
                    onChange={(e) => edit("title", e.target.value)}
                    required
                  />
                </label>
                <label>
                  日历
                  <select
                    required
                    value={data.calendarNo}
                    onChange={(e) => edit("calendarNo", e.target.value)}
                  >
                    <option value="">选择日历</option>
                    {calendars.map((c) => (
                      <option key={c.calendarNo} value={c.calendarNo}>
                        {c.title ?? c.calendarTitle ?? c.calendarNo}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="form-grid">
                  <label>
                    开始时间
                    <input
                      type="datetime-local"
                      required
                      value={data.start}
                      onChange={(e) => edit("start", e.target.value)}
                    />
                  </label>
                  <label>
                    结束时间
                    <input
                      type="datetime-local"
                      required
                      value={data.end}
                      onChange={(e) => edit("end", e.target.value)}
                    />
                  </label>
                </div>
                <label>
                  地点
                  <input
                    value={data.location}
                    onChange={(e) => edit("location", e.target.value)}
                  />
                </label>
                <label>
                  参与人账号（逗号分隔）
                  <input
                    value={data.attendees}
                    onChange={(e) => edit("attendees", e.target.value)}
                  />
                </label>
                <label>
                  说明
                  <textarea
                    rows={3}
                    value={data.description}
                    onChange={(e) => edit("description", e.target.value)}
                  />
                </label>
                <p className="muted">
                  时间使用 Asia/Shanghai。创建日程不等于占用会议室。
                </p>
                <div className="modal-actions">
                  <button className="primary">预览预约</button>
                </div>
              </form>
            ) : (
              <>
                <div className="review-schedule">
                  <h3>{preview.summary.title}</h3>
                  <p>
                    {preview.summary.start} → {preview.summary.end}
                  </p>
                  <p>地点：{preview.summary.location || "未填写"}</p>
                  <p>参与人：{preview.summary.attendees || "仅自己"}</p>
                  <p>{preview.summary.description}</p>
                </div>
                <p className="notice">
                  确认后会在 HikLink
                  创建真实日程。请求超时请先检查日历，避免重复预约。
                </p>
                <div className="modal-actions">
                  <button onClick={() => setPreview(undefined)}>
                    返回修改
                  </button>
                  <button
                    className="primary"
                    onClick={() =>
                      run(async () => {
                        await api("office/commit", { id: preview.id });
                        setPreview(undefined);
                        setForm(false);
                        setLoaded(false);
                      })
                    }
                  >
                    确认创建
                  </button>
                </div>
              </>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
function Preferences({
  onSignIn,
  s,
  run,
}: {
  s: Snapshot;
  onSignIn: (base: string) => void;
  run: (fn: () => Promise<void>) => void;
}) {
  const [base, setBase] = useState(s.cloudUrl || "http://10.43.104.178:32083");

  const [pluginToken, setPluginToken] = useState("");
  const [logout, setLogout] = useState(false);
  return (
    <>
      <div className="preferences-page">
        <section className="account-settings-section" aria-labelledby="account-settings-title">
          <div className="settings-section-heading"><UserRound size={18} aria-hidden="true" /><h2 id="account-settings-title">账号与同步</h2></div>
          <div className="account-profile-row">
            <div className="account-profile"><span className="account-initial" aria-hidden="true">{s.account?.username?.slice(0, 1).toUpperCase()}</span><div><strong>{s.account?.username}</strong><span>OA 账号 · HikLink 与 HikBot</span></div></div>
            <span className="connection-status" data-connected={!s.paused && s.account?.status === "verified"}>{s.authRecovery ? "等待重新认证" : s.paused ? "同步已暂停" : "同步已开启"}</span>
          </div>
          <dl className="account-sync-details">
            <div><dt>刷新间隔</dt><dd>10 秒；失败后 30 秒重试</dd></div>
            <div><dt>会话范围</dt><dd>最近 15 天活跃会话</dd></div>
            <div><dt>状态</dt><dd>{s.authRecovery ? "登录失效，每分钟尝试恢复" : s.paused ? "已暂停" : s.lastSync ? "最近同步 " + date(s.lastSync) : "尚未同步"}</dd></div>
          </dl>
          <div className="settings-actions">
            <button onClick={() => onSignIn("")}>{s.account?.status === "expired" ? "重新登录" : "更新 OA 密码"}</button>
            <button onClick={() => run(async () => { await api("pause", { paused: !s.paused }); })}>{s.paused ? "恢复同步" : "暂停同步"}</button>
            {s.authRecovery && <button onClick={() => run(async () => { await api("pause", { paused: true }); })}>停止自动恢复</button>}
            <button className="danger-text settings-logout" onClick={() => setLogout(true)}><LogOut size={14} aria-hidden="true" />退出登录</button>
          </div>
        </section>
        <CodexRuntimeSettings />
        <PlatformConnections workbenchControls={
          <details className="platform-connection-editor">
            <summary>管理连接</summary>
            <form onSubmit={e => {
              e.preventDefault();
              if (pluginToken) run(async () => { await api("cloud/connect", { base, token: pluginToken, auth: "bearer" }); setPluginToken(""); });
              else onSignIn(base);
            }}>
              <label>平台地址<input type="url" value={base} onChange={e => setBase(e.target.value)} required /></label>
              <label>DSH 专用凭证<input type="password" autoComplete="off" value={pluginToken} onChange={e => setPluginToken(e.target.value)} placeholder="在平台 HikBot 页面获取" /></label>
              <button className="secondary">{pluginToken ? "使用凭证连接平台" : "登录平台"}</button>
            </form>
          </details>
        } />
      </div>
      {logout && (
        <Modal title="退出 HikLink" onClose={() => setLogout(false)}>
          <div className="modal-body">
            <p>
              将清除工作台登录态、删除 DSH 保存的 OA 密码并暂停同步。执行中的任务结束后才能退出。
            </p>
            <div className="modal-actions">
              <button onClick={() => setLogout(false)}>取消</button>
              <button
                className="primary"
                onClick={() =>
                  run(async () => {
                    await api("logout", {});
                    setLogout(false);
                  })
                }
              >
                确认退出
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
function ProjectRules({ s, p, run }: {
  s: Snapshot;
  p: WorkProject;
  run: (fn: () => Promise<void>) => void;
}) {
  const projectId = p.id, policies = p.policies;
  const [rule, setRule] = useState<Policy>();
  return (
    <>
      <section className="project-preference-group">
        <div className="section-title">
          <h2>自动处理规则</h2>
          <button
            onClick={() =>
              setRule({
                id: newRequestId(),
                name: "",
                chatIds: [],
                senderIds: [],
                actions: ["summarize"],
                keyword: "",
                autoExecute: false,
                autoReply: false,
                expiresAt: Date.now() + 7 * 86400000,
                enabled: true,
              })
            }
          >
            <Plus size={15} />
            新增规则
          </button>
        </div>
        <p className="muted">
          规则同时匹配会话、发起人、关键词和事项类型。自动执行仅允许无工具的答复和摘要；发送反馈单独授权。
        </p>
        {!p.policies.length ? (
          <div className="settings-empty">
            尚未配置规则。所有事项默认需要确认。
          </div>
        ) : (
          p.policies.map((p) => (
            <div className="policy" key={p.id}>
              <div>
                <b>{p.name}</b>
                <p>
                  {p.senderIds.join("、")} · 包含「{p.keyword}」 ·{" "}
                  {p.actions.map((a) => labels[a]).join("、")}
                </p>
                <small>
                  有效至 {date(p.expiresAt)} ·{" "}
                  {p.autoExecute ? "允许自动文本处理" : "需确认执行"} ·{" "}
                  {p.autoReply ? "允许自动反馈" : "需确认发送"}
                </small>
              </div>
              <Badge>{p.enabled ? "启用" : "停用"}</Badge>
              <button onClick={() => setRule(structuredClone(p))}>
                编辑
              </button>
              <button
                onClick={() =>
                  run(async () => {
                    await api("projects/policies", {
                      id: projectId,
                      policies: policies.filter((x) => x.id !== p.id),
                    });
                  })
                }
              >
                删除
              </button>
            </div>
          ))
        )}
      </section>
      {rule && (
        <Modal title="配置自动处理范围" onClose={() => setRule(undefined)}>
          <form
            className="modal-body rule-form"
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                await api("projects/policies", {
                  id: p.id,
                  policies: [
                    ...p.policies.filter((p) => p.id !== rule.id),
                    rule,
                  ],
                });
                setRule(undefined);
              });
            }}
          >
            <label>
              规则名称
              <input
                required
                value={rule.name}
                onChange={(e) => setRule({ ...rule, name: e.target.value })}
              />
            </label>
            <label>
              允许的发起人账号（逗号分隔）
              <input
                required
                value={rule.senderIds.join(",")}
                onChange={(e) =>
                  setRule({
                    ...rule,
                    senderIds: e.target.value
                      .split(",")
                      .map((x) => x.trim())
                      .filter(Boolean),
                  })
                }
              />
            </label>
            <label>
              消息必须包含的关键词
              <input
                required
                minLength={2}
                value={rule.keyword}
                onChange={(e) => setRule({ ...rule, keyword: e.target.value })}
              />
            </label>
            <fieldset>
              <legend>适用会话</legend>
              {s.bindings
                .filter((b) => b.projectId === p.id)
                .map((b) => (
                  <label className="check-label" key={b.chatId}>
                    <input
                      type="checkbox"
                      checked={rule.chatIds.includes(b.chatId)}
                      onChange={() =>
                        setRule({
                          ...rule,
                          chatIds: toggle(rule.chatIds, b.chatId),
                        })
                      }
                    />
                    {s.chats.find((c) => c.id === b.chatId)?.name ?? b.chatId}
                  </label>
                ))}
            </fieldset>
            <fieldset>
              <legend>事项类型</legend>
              {Object.entries(labels).map(([key, label]) => (
                <label className="check-label" key={key}>
                  <input
                    type="checkbox"
                    checked={rule.actions.includes(key as any)}
                    onChange={() =>
                      setRule({
                        ...rule,
                        actions: toggle(rule.actions, key) as Policy["actions"],
                      })
                    }
                  />
                  {label}
                </label>
              ))}
            </fieldset>
            <label>
              到期时间
              <input
                type="datetime-local"
                required
                value={new Date(
                  rule.expiresAt - new Date().getTimezoneOffset() * 60000,
                )
                  .toISOString()
                  .slice(0, 16)}
                onChange={(e) =>
                  setRule({
                    ...rule,
                    expiresAt: new Date(e.target.value).getTime(),
                  })
                }
              />
            </label>
            <label className="check-label">
              <input
                type="checkbox"
                checked={rule.autoExecute}
                onChange={(e) =>
                  setRule({ ...rule, autoExecute: e.target.checked })
                }
              />
              允许自动执行文本答复与摘要（仅本地，禁止工具）
            </label>
            <label className="check-label">
              <input
                type="checkbox"
                checked={rule.autoReply}
                onChange={(e) =>
                  setRule({ ...rule, autoReply: e.target.checked })
                }
              />
              允许将对应任务结果自动发送至原会话并 @ 发起人
            </label>
            <label className="check-label">
              <input
                type="checkbox"
                checked={rule.enabled}
                onChange={(e) =>
                  setRule({ ...rule, enabled: e.target.checked })
                }
              />
              启用规则
            </label>
            <div className="modal-actions">
              <button type="button" onClick={() => setRule(undefined)}>
                取消
              </button>
              <button className="primary">保存规则</button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}

class WorkbenchBoundary extends React.Component<{children:ReactNode},{failed:boolean}> {
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){return this.state.failed ? <div className="loading"><p role="alert">工作台暂时无法显示，请重新加载。</p><button onClick={()=>location.reload()}>重新加载</button></div> : this.props.children;}
}
createRoot(document.getElementById("root")!).render(<WorkbenchBoundary><App /></WorkbenchBoundary>);
