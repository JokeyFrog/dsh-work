import { CodexRuntimeSettings } from "./codex-runtime.js";
import { ControllerPanel } from "./controller.js";
import React, {
  useEffect,
  useRef,
  useState,
  useCallback,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import {
  Gamepad2, Layers3, ListChecks, Rocket, Bot, History, Settings2,
  CheckSquare,
  Workflow,
  Search,
  RefreshCw,
  Users,
  ChevronRight,
  ArrowUpRight,
  Plus,
  FolderOpen,
  X,
  Check,
  AlertCircle,
  Inbox,
  Activity,
  ChevronLeft,
} from "lucide-react";
import type {
  Target,
  Todo,
} from "../src/types.js";
import "./style.css";
import { followHostTheme } from "./theme.js";
import { api, loadSnapshot, WorkbenchConnectionError, type SnapshotCache, type Snapshot, type Catalog } from "./ui.js";
import { ProjectSettings, ProjectBinding } from "./projects.js";
import { isPendingTodo, isRunningTodo } from "../src/todo-tracking.js";
import { TodoRow, TodoMore } from "./todo-row.js";
import { todoStatus } from "./todo-status.js";
import { Modal } from "./modal.js";
import { todoAge, todoAgeOptions, todoSourceTime, type TodoAge } from "./todo-time.js";
import { GameCenterPage } from "./game-center-page.js";
import { GameStudioPage } from "./game-studio-page.js";
import "./workflow.css";
import type { StudioNavigateOptions, StudioSection, StudioTab } from "./studio-shared.js";
followHostTheme();
type View =
  | "operations"
  | "game-center"
  | "studio"
  | "research"
  | "todos"
  | "publish"
  | "controller"
  | "runs"
  | "settings"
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
function App() {
  const creatingProject = new URLSearchParams(location.search).has("createProject");
  const [s, setS] = useState<Snapshot>();
  const [,setClock]=useState(0);
  useEffect(()=>{
    const timer=setInterval(()=>{if(document.visibilityState!=="hidden")setClock(value=>value+1);},30000);
    return ()=>clearInterval(timer);
  },[]);
  const [catalog, setCatalog] = useState<Catalog>({ projects: [], models: [] });
  const [view, setView] = useState<View>(() => {
    const value = new URLSearchParams(location.search).get("view");
    if (value === "messages" || value === "research" || value === "publish" || value === "memory") return "studio";
    return ["operations", "game-center", "studio", "todos", "controller", "runs", "project-settings", "settings"].includes(value ?? "") ? value as View : "studio";
  });
  const [studioTab, setStudioTab] = useState<StudioTab | undefined>(() => {
    const params = new URLSearchParams(location.search);
    const tab = params.get("tab");
    if (tab === "design" || tab === "craft" || tab === "publish") return tab;
    const rawView = params.get("view");
    if (rawView === "messages" || rawView === "research") return "design";
    if (rawView === "publish") return "publish";
    return undefined;
  });
  const [studioGame, setStudioGame] = useState<string | undefined>(() => new URLSearchParams(location.search).get("game") ?? undefined);
  const [projectId, setProjectId] = useState<string | undefined>(() => new URLSearchParams(location.search).get("project") ?? undefined);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [binding, setBinding] = useState(() => new URLSearchParams(location.search).has("addProject"));
  const [batch, setBatch] = useState<{ ids: string[]; mode: "follow" | "execute" }>();
  const [stateError, setStateError] = useState("");
  const [todoOpening, setTodoOpening] = useState(0);
  const [todoFilter, setTodoFilter] = useState<"pending" | "owner" | undefined>(() => { const filter = new URLSearchParams(location.search).get("todoFilter"); return filter === "pending" || filter === "owner" ? filter : undefined; });
  const openTodos = (id?: string, filter?: "pending" | "owner", gamePath?: string) => {
    setStudioGame(gamePath);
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
    if ((view === "operations" || view === "game-center" || view === "studio" || view === "research" || view === "publish") && !creatingProject) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      await refresh();
      if (!disposed) timer = setTimeout(poll, 3000);
    };
    void poll();
    return () => { disposed = true; clearTimeout(timer); };
  }, [refresh, view, creatingProject]);
  const studioView = view === "operations" || view === "game-center" || view === "studio" || view === "research" || view === "publish";
  const needsModelCatalog = creatingProject || !studioView && (binding || view === "controller" || view === "project-settings");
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
  const primaryNav: [View, string][] = [
    ["studio", "游戏工坊"],
    ["game-center", "游戏中心"],
    ["todos", "开发待办"],
    ["operations", "发行与运营"],
  ];
  const systemNav: [View, string][] = [
    ["controller", "主控配置"],
    ["runs", "执行记录"],
    ["settings", "设置"],
  ];
  const nav: [View, string][] = [...primaryNav, ...systemNav];
  const embedded = new URLSearchParams(location.search).get("embedded") === "1";
  const navigateStudio = (target: StudioSection, targetProject?: string, opts?: StudioNavigateOptions) => {
    const nextProject = targetProject ?? projectId;
    const nextTab: StudioTab | undefined = opts?.tab ?? (target === "research" ? "design" : target === "publish" ? "publish" : undefined);
    const nextView: View = target === "research" || target === "publish" ? "studio" : target;
    if (embedded && window.parent !== window) {
      window.parent.postMessage({
        type: "amr-test-work/studio-navigate",
        view: nextView,
        ...(nextProject ? { projectId: nextProject } : {}),
        ...(nextTab ? { tab: nextTab } : {}),
        ...(opts?.gamePath ? { gamePath: opts.gamePath } : {}),
      }, location.origin);
      return;
    }
    if (nextView === "todos") openTodos(nextProject, "pending", opts?.gamePath);
    else if (nextView === "controller") { setProjectId(undefined); setView("controller"); }
    else {
      setProjectId(nextProject);
      setStudioTab(nextTab);
      setStudioGame(opts?.gamePath);
      setView(nextView);
    }
  };
  const openControllerChat = () => {
    if (embedded && window.parent !== window) window.parent.postMessage({ type: "amr-test-work/open-controller" }, location.origin);
    else { setProjectId(undefined); setView("controller"); }
  };
  const selectStudioProject = (id?: string) => {
    setStudioGame(undefined);
    setProjectId(id);
  };
  const navTitle = (id: View, title: string) => {
    const Icon = ({studio:Gamepad2, "game-center":Layers3, todos:ListChecks, operations:Rocket, controller:Bot, runs:History, settings:Settings2} as Partial<Record<View, typeof Gamepad2>>)[id] || FolderOpen;
    return <><Icon aria-hidden="true" size={17} />{title}</>;
  };
  if (studioView && !creatingProject) {
    const label = primaryNav.find(([id]) => id === view)?.[1] ?? "小游戏工作台";
    return <div className="app">
      <div className={"shell studio-shell" + (embedded ? " embedded" : "")}>
        {!embedded && <aside className="nav">
          <div className="brand"><Mark small /><div><b>小游戏工作台</b><span>amr-test-work</span></div></div>
          <div className="nav-label">小游戏主流程</div>
          <nav>{primaryNav.map(([id, title]) => <button key={id} aria-current={id === view ? "page" : undefined} className={id === view ? "selected" : ""} onClick={() => { if (id === "todos") openTodos(projectId); else if (id !== view) { setStudioGame(undefined); setStudioTab(undefined); setView(id); } }}>{navTitle(id,title)}</button>)}</nav>
          <div className="nav-label">系统</div>
          <nav>{systemNav.map(([id, title]) => <button key={id} className={id === view ? "selected" : ""} onClick={() => { setProjectId(undefined); setView(id); }}>{navTitle(id,title)}</button>)}</nav>
        </aside>}
        <div className="workspace"><main aria-label={label} className="content studio-content">
          {(view === "game-center" || view === "operations") && <GameCenterPage key={view} operations={view === "operations"} initialGamePath={studioGame} projectId={projectId} onSelectProject={selectStudioProject} onNavigate={navigateStudio} onOpenController={openControllerChat} />}
          {view === "studio" || view === "research" || view === "publish" ? (
            <GameStudioPage
              projectId={projectId}
              initialTab={studioTab}
              initialGamePath={studioGame}
              onSelectProject={selectStudioProject}
              onNavigate={navigateStudio}
              onOpenController={openControllerChat}
            />
          ) : null}
        </main></div>
      </div>
    </div>;
  }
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
      <ProjectBinding s={s} catalog={catalog} onClose={close}
        onComplete={async id => {window.parent.postMessage({type:"amr-test-work/project-created",projectId:id}, location.origin);}} />
    </section>;
  }
  const newTodos = s.todos.filter(t => !(s.seenTodoIds ?? []).includes(t.id));
  const project = s.projects.find((p) => p.id === projectId);
  const scoped = project
    ? {
        ...s,
        todos: s.todos.filter((t) => t.projectId === project.id),
        runs: s.runs.filter((r) => r.projectId === project.id),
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
        <div className={"shell" + (embedded ? " embedded" : "")}>
          <aside className="nav">
            <div className="brand">
              <Mark small />
              <div>
                <b>小游戏工作台</b>
                <span>amr-test-work</span>
              </div>
            </div>
            <div className="nav-label">小游戏主流程</div>
            <nav>
              {primaryNav.map(([id, title]) => (
                <button
                  key={id}
                  className={view === id && !project ? "selected" : ""}
                  onClick={() => {
                    if (id === "todos") openTodos();
                    else setView(id);
                  }}
                >
                  {navTitle(id,title)}
                  {id === "todos" && newTodos.length > 0 && (
                    <em aria-label={`${newTodos.length} 项新增待办`}>{newTodos.length}</em>
                  )}
                </button>
              ))}
            </nav>
            <div className="nav-label">系统</div>
            <nav>
              {systemNav.map(([id, title]) => (
                <button
                  key={id}
                  className={
                    (view === id && !project) ||
                    (id === "controller" && !!project?.controller)
                      ? "selected"
                      : ""
                  }
                  onClick={() => { setProjectId(undefined); setView(id); }}
                >
                  {navTitle(id,title)}
                </button>
              ))}
            </nav>
            <div className="project-nav">
              <div className="nav-label">
                项目{" "}
                <button
                  className="icon"
                  aria-label="新建项目"
                  onClick={() => setBinding(true)}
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
          </aside>
          <div className="workspace">
            <main aria-label={nav.find(([id]) => id === view)?.[1] ?? (view === "project-settings" ? "项目设置" : "项目管理")} className="content">
              {project && ["project-settings", "todos", "runs"].includes(view) && <>
                <div className="project-page-bar">
                <nav className="project-tabs" aria-label="项目页面">
                  {([["studio", "游戏工坊"], ["game-center", "游戏中心"], ["todos", "开发待办"], ["operations", "发行与运营"], ["runs", "执行记录"], ["project-settings", "项目设置"]] as [View, string][]).map(([id,label]) => <button key={id} aria-current={view === id ? "page" : undefined} onClick={() => { if (id === "game-center" || id === "studio" || id === "operations") navigateStudio(id, project?.id); else if (id === "todos") openTodos(project?.id); else setView(id); }}>{label}</button>)}
                </nav></div>
              </>}
                            {view === "controller" && (
                <ControllerPanel
                  key={JSON.stringify([s.account?.username,s.projects.find((p) => p.controller)?.id])}
                  s={s}
                  catalog={catalog}
                  run={run}
                />
              )}
              {["todos","runs","project-settings"].includes(view) && projectId && !project && <div className="studio-welcome" role="status"><h2>原项目已不可用</h2><p>请从工作台重新选择项目。</p><button onClick={()=>{setProjectId(undefined);setView("studio");}}>返回游戏工坊</button></div>}
              {view === "todos" && (!projectId || project) && (
                <Todos
                  key={(project?.id ?? "all") + ":" + todoOpening}
                  gamePath={studioGame}
                  initialFilter={todoFilter}
                  onNavigate={navigateStudio}
                  s={s}
                  projectId={project?.id}
                  busy={busy}
                  onExecute={(ids, mode = "follow") => setBatch({ ids, mode })}
                  run={(fn) => void run(fn)}
                />
              )}
              {view === "runs" && (!projectId || project) && (
                <Runs key={projectId ?? "all"} s={scoped} gamePath={studioGame} onTodos={path=>openTodos(projectId,undefined,path)} />
              )}
              {view === "project-settings" && project && <ProjectSettings key={project.id} p={project} catalog={catalog} run={run} />}
              {view === "settings" && <Preferences s={s} run={fn => void run(fn)} />}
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
            </div>
            <div className="section-title">最近事件</div>
            {!s.events.length ? (
              <p className="muted">
                项目与任务的运行事件会显示在这里。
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
      {binding && (
        <Modal
          title="新建项目"
          onClose={() => setBinding(false)}
        >
          <ProjectBinding
            s={s}
            catalog={catalog}
            onClose={() => setBinding(false)}
            onComplete={async (id) => {
              await refresh();
              setBinding(false);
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
  initialFilter, onNavigate, gamePath,
  s,
  projectId,
  busy,
  onExecute,
  run,
}: {
  gamePath?: string;
  initialFilter?: "pending" | "owner";
  onNavigate: (view: StudioSection, projectId?: string, opts?: StudioNavigateOptions) => void;
  s: Snapshot;
  projectId?: string;
  busy: boolean;
  onExecute: (ids: string[], mode?: "follow" | "execute") => void;
  run: (fn: () => Promise<void>) => void;
}) {
  const [selection, setSelected] = useState<string[]>([]);
  const [chosenFilter, setFilter] = useState(initialFilter ?? "auto");
  const [ageFilter, setAgeFilter] = useState<TodoAge>("all");
  const [query, setQuery] = useState("");
  const [path, setPath] = useState(gamePath);
  const [source, setSource] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const keywords = query.trim().toLowerCase();
  const names = new Map(s.projects.map(p=>[p.id, p.name]));
  const allFilterButton = useRef<HTMLButtonElement>(null);
  const now = Date.now();
  const times = new Map(s.todos.map(t => [t.id, todoSourceTime(t, s.messages)]));
  const current = projectId || projectFilter;
  const scoped = s.todos.filter(t => (!current || t.projectId === current)
    && (!path || t.gamePath === path)
    && (!source || (source === "studio" ? t.gamePath || t.chatId?.startsWith("game-studio:") : t.gameLibraryOrigin))
    && (!keywords || [t.title,t.detail,t.gamePath,t.senderName,names.get(t.projectId ?? ""),...(t.acceptance ?? [])]
      .some(field=>field?.toLowerCase().includes(keywords))));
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
      <div className="workflow-heading">
        <div className="studio-identity"><span className="studio-mark"><ListChecks size={22}/></span>
          <div><h2>开发待办</h2><p>{current ? names.get(current) : "全部项目"} · 确认任务范围和验收条件后交办</p></div>
        </div>
        <div className="studio-buttons">
          <button onClick={()=>onNavigate("runs",current,{gamePath:path})}>执行记录<ChevronRight size={15}/></button>
          <button onClick={()=>onNavigate("studio",current,{tab:"design",gamePath:path})}><Gamepad2 size={15}/>立项与灵感</button>
        </div>
      </div>
      {s.workerModelIssues?.filter(issue=>!current || current === issue.projectId).map(issue=>
        <div className="studio-warning" role="alert" key={issue.projectId}>
          {names.get(issue.projectId)} · {issue.count} 项待办未启动 · {issue.provider} / {issue.model} · {issue.reason}
          <button onClick={()=>onNavigate("project-settings", issue.projectId)}>检查项目模型</button>
        </div>)}
      <div className="workflow-filter" role="search" aria-label="查找开发待办">
        <input type="search" value={query} aria-label="搜索开发待办" placeholder="搜索任务、游戏路径或验收条件" onChange={e=>{setQuery(e.target.value); setSelected([]);}}/>
        {!projectId && <select value={projectFilter} aria-label="待办项目" onChange={e=>{setProjectFilter(e.target.value); setSelected([]);}}>
          <option value="">全部项目</option>
          {s.projects.filter(p=>!p.controller).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
        </select>}
        <select value={source} aria-label="待办来源" onChange={e=>{setSource(e.target.value);setSelected([]);}}>
          <option value="">全部来源</option><option value="studio">游戏工程</option><option value="library">案例素材库</option>
        </select>
      </div>
      {path && <div className="studio-buttons"><button onClick={()=>{setPath(undefined);setSelected([]);}} title="清除游戏筛选">工程 {path}<X size={14}/></button>
        <button onClick={()=>onNavigate("operations",current,{gamePath:path})}>发行与运营</button></div>}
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
          <Empty title={s.todos.length ? "暂无符合条件的待办事项" : "暂无待办事项"}>
            {s.todos.length > 0 && <button className="text-button" onClick={() => {
              setQuery(""); setSource(""); setProjectFilter(""); setPath(undefined);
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
function Runs({ s, onTodos, gamePath }: { s: Snapshot; gamePath?:string; onTodos: (path?:string) => void }) {
  const [path, setPath] = useState(gamePath);
  const [query, setQuery] = useState("");
  const [state, setState] = useState("");
  const [harness, setHarness] = useState("");
  const todos = new Map(s.todos.map(t=>[t.id,t]));
  const keyword = query.trim().toLowerCase();
  const runs = s.runs.filter(r => (!path || r.todoIds.some(id=>todos.get(id)?.gamePath===path)) && (!state || state === r.state) && (!harness || (r.harness ?? "dsh") === harness)
    && (!keyword || [r.target.name, r.id, r.sessionId, ...r.todoIds.flatMap(id=>[todos.get(id)?.title, todos.get(id)?.gamePath])]
      .some(value=>value?.toLowerCase().includes(keyword)))).sort((a,b)=>b.createdAt-a.createdAt);
  return (
    <div className="runs-page">
      <div className="workflow-heading">
        <div className="studio-identity"><span className="studio-mark"><History size={22}/></span>
          <div><h2>执行记录</h2><p>共 {runs.length} 次 · 按开始时间倒序</p></div>
        </div>
        <button onClick={()=>onTodos(path)}>开发待办<ChevronRight size={15}/></button>
      </div>
      <div className="workflow-filter" role="search" aria-label="查找执行记录">
        <input type="search" value={query} aria-label="搜索执行记录" placeholder="搜索项目、游戏路径、任务或会话 ID" onChange={e=>setQuery(e.target.value)}/>
        <select aria-label="按执行底座筛选" value={harness} onChange={e=>setHarness(e.target.value)}>
          <option value="">全部底座</option><option value="codex">Codex CLI</option><option value="dsh">DSH</option>
        </select>
        <select aria-label="按执行状态筛选" value={state} onChange={e=>setState(e.target.value)}>
          <option value="">全部状态</option>
          {["queued","running","failed","done","unknown"].map(key=><option value={key} key={key}>{statusLabels[key] ?? "状态未知"}</option>)}
        </select>
      </div>
      {path && <div className="studio-buttons"><button onClick={()=>setPath(undefined)} title="清除游戏筛选">工程 {path}<X size={14}/></button></div>}
      <div className="run-list">
        {!s.runs.length ? (
          <Empty title="暂无执行记录">在开发待办中选择任务并确认执行。</Empty>
        ) : !runs.length ? <Empty title="没有匹配的执行记录"><button onClick={()=>{ setQuery(""); setHarness(""); setState(""); setPath(undefined); }}>清除筛选</button></Empty> : (
          runs.map((r) => (
            <article className="run-card" key={r.id}>
              <div className="run-title">
                <span className="run-icon">
                  <Workflow size={20} />
                </span>
                <div>
                  <h3>{r.target.name}</h3>
                  <p>
                    {r.todoIds.length} 项待办 · {date(r.createdAt)}{r.harness === "codex" ? " · Codex CLI" : " · DSH"}{r.progression ? r.progression.phase === "investigate" ? " · 调查" : " · 执行" : ""}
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
                {r.todoIds.map(id=>todos.get(id)).filter((t): t is Todo=>!!t)
                  .map((t) => (
                    <span key={t.id}>
                      {r.state === "done" && <Check size={14} />}
                      {t.title}{t.gamePath && <code>{t.gamePath}</code>}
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
            </article>
          ))
        )}
      </div>
    </div>
  );
}
function Preferences({ s, run }: { s: Snapshot; run: (fn: () => Promise<void>) => void }) {
  const [base, setBase] = useState(s.cloudUrl || "");
  const [token, setToken] = useState("");
  return <div className="preferences-page">
    <div className="studio-identity"><span className="studio-mark"><Settings2 size={22}/></span>
      <div><h2>工作台设置</h2><p>检查本机 CLI 与可选的云端连接。项目模型和执行底座在项目设置中选择。</p></div>
    </div>
    <CodexRuntimeSettings />
    <section className="panel-card">
      <h3>云端执行平台（可选）</h3>
      <p className="muted">{s.cloudUrl ? "已配置云端地址 " + s.cloudUrl : "尚未连接外部云端执行平台。本地制作和预览无需配置。"}</p>
      <details className="platform-connection-editor">
        <summary>管理连接</summary>
        <form onSubmit={e => {
          e.preventDefault();
          run(async () => { await api("cloud/connect", { base, token: token.trim(), auth: "bearer" }); setToken(""); });
        }}>
          <label>平台地址<input type="url" value={base} onChange={e => setBase(e.target.value)} required /></label>
          <label>平台访问凭证<input type="password" autoComplete="off" value={token} onChange={e => setToken(e.target.value)} required /></label>
          <button className="secondary">连接平台</button>
        </form>
      </details>
    </section>
  </div>;
}

class WorkbenchBoundary extends React.Component<{children:ReactNode},{failed:boolean}> {
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){return this.state.failed ? <div className="loading"><p role="alert">工作台暂时无法显示，请重新加载。</p><button onClick={()=>location.reload()}>重新加载</button></div> : this.props.children;}
}
createRoot(document.getElementById("root")!).render(<WorkbenchBoundary><App /></WorkbenchBoundary>);
