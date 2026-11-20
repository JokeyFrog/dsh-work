import { canLinkMemory, matchProjectMemories, projectKey, sameRepository } from "../src/project-memory-match.js";
import React, { useEffect, useState } from "react";
import { ChevronRight, Folder, MessagesSquare, Play, RefreshCw, Search, Square, X } from "lucide-react";
import type { MemoryQuery, MemoryResult } from "../src/controller-memory-browser.js";
import { MemoryDocument } from "./memory-document.js";
import { api, type RunAction, type Snapshot } from "./ui.js";

type Part = MemoryQuery["part"];
type Query<P extends Part> = Extract<MemoryQuery, { part: P }>;
type Data<P extends Part> = Extract<MemoryResult, { part: P }>;
const number = (value: number) => value.toLocaleString("zh-CN");

function useMemory<P extends Part>(owner: string, query: Query<P>, revision: number, active: boolean) {
  const request = JSON.stringify({ owner, query });
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<{ request: string; attempt: number; data?: Data<P> | null; error?: string }>();
  useEffect(() => {
    if (!active) return;
    let current = true;
    api<Data<P> | null>("controller/memory-browse", JSON.parse(request)).then(
      data => { if (current) setResult({ request, attempt, data }); },
      error => { if (current) setResult(last => ({ request, attempt, data: last?.request === request ? last.data : undefined, error: error.message })); },
    );
    return () => { current = false; };
  }, [request, revision, attempt, active]);
  const current = result?.request === request ? result : undefined;
  const refresh = () => retry(n => n + 1);
  const pending = current?.attempt !== attempt;
  return { data: current?.data, refresh, pending, feedback: !active ? null : !current ? <p className="memory-feedback" role="status">正在读取云端记忆…</p> :
    current.error ? <div className="memory-feedback" role="alert">{current.error} <button disabled={pending} onClick={refresh}>重试</button></div> :
    current.data === null ? <p className="memory-feedback">当前账号还没有云端记忆。</p> : null };
}

type Source = { owner: string; revision: number; active: boolean };

function TextDetail({ owner, revision, active, query }: Source & { query: Query<"project"> | Query<"round"> }) {
  const { data, feedback } = useMemory<"project" | "round">(owner, query, revision, active);
  return feedback ?? (data?.text ? <MemoryDocument content={data.text}/> : <p className="memory-feedback">暂无正文。</p>);
}

export function HabitText({ text }: { text: string }) {
  if (text.length <= 180) return <>{text}</>;
  return <details className="habit-text"><summary>{text.slice(0, 84).trimEnd()}…</summary><p>{text}</p></details>;
}

function Habits({ owner, revision, active }: Source) {
  const { data, feedback } = useMemory<"habits">(owner, { part: "habits" }, revision, active);
  const [showPreferences, setShowPreferences] = useState(false);
  if (!data) return feedback;
  return <>
    <details className="memory-entry" onToggle={e => setShowPreferences(e.currentTarget.open)}>
      <summary><ChevronRight/><strong>我的工作习惯</strong></summary>
      {showPreferences && (data.preferences.trim() ? <MemoryDocument content={data.preferences}/> : <p>尚未填写工作习惯。</p>)}
    </details>
    <h3 className="memory-list-title">已记住的习惯</h3>
    {data.habits.length ? <ul className="habit-rows">{data.habits.map((habit, i) =>
      <li key={i}>{habit.status === "superseded" ? <small>已替代</small> : habit.status === "forgotten" ? <small>已停用</small> :
        habit.expiresAt && habit.expiresAt <= Date.now() ? <small>已过期</small> : null}<HabitText text={habit.fact}/></li>)}</ul> : <p>暂无习惯记录。</p>}
  </>;
}

function Projects({ projects, s, ...source }: Source & { projects: Data<"index">["projects"]; s: Snapshot }) {
  const [selected, setSelected] = useState("");
  const [linking, setLinking] = useState(false);
  const [linkError, setLinkError] = useState("");
  const [linked, setLinked] = useState<{ id: string; key: string }>();
  const targets = s.projects.filter(t => !t.controller && t.target.kind === "local");
  const project = projects.find(p => p.key === selected) ?? projects[0];
  async function link(key: string, targetId: string) {
    setLinking(true); setLinkError("");
    try {
      await api("controller/link-memory", { targetId, key });
      setLinked({ id: targetId, key });
    } catch (error) { setLinkError((error as Error).message); }
    finally { setLinking(false); }
  }
  if (!project) return <p className="memory-feedback">暂无项目记忆。</p>;
  const { matches } = matchProjectMemories(s.projects, projects);
  const mapped = targets.find(t => matches.get(t.id)?.key === project.key);
  const cloudRepo = project.repository;
  const ambiguous = !mapped && cloudRepo && targets.some(t => t.repository && canLinkMemory(t, project) && sameRepository(t.repository, cloudRepo));
  const changed = targets.some(t => t.repositoryChanged && projectKey(t) === project.key);
  const choices = targets.filter(t => canLinkMemory(t, project) && (!mapped || t === mapped));
  const repo = project.repository ?? mapped?.repository;
  const byRepository = !!project.repository && !!mapped?.repository && sameRepository(mapped.repository, project.repository);
  function choose(key: string) { setSelected(key); setLinkError(""); }
  return <div className="cloud-projects">
    <nav className="memory-project-list" aria-label="云端项目">
      {projects.map(p => <button key={p.key} disabled={linking} aria-current={p === project ? "page" : undefined}
        onClick={() => choose(p.key)}><Folder size={15} aria-hidden="true"/><span>{p.name}</span></button>)}
    </nav>
    <label className="cloud-project-picker">选择项目
      <select value={project.key} disabled={linking} onChange={e => choose(e.target.value)}>
        {projects.map(p => <option key={p.key} value={p.key}>{p.name}</option>)}
      </select>
    </label>
    <article key={project.key} className="cloud-project-detail" aria-label={project.name}>
      <h3>{project.name}</h3>
      {repo && <p className="cloud-repo-identity">{project.repository ? "仓库" : "本机仓库"} · {repo.host}/{repo.path}{repo.directory && " · " + repo.directory}</p>}
      {s.handoff?.phase === "standby" && project.key.startsWith('["local",') && <details className="cloud-project-binding">
        <summary>本地项目关联{mapped ? " · " + (byRepository ? "仓库匹配" : "已关联") + " · " + mapped.name : ambiguous ? " · 请选择对应项目" : ""}</summary>
        <label className="memory-link-project">接管时恢复到
          <select aria-label={"关联 " + project.name} value={linked?.key === project.key ? linked.id : mapped?.id ?? ""}
            disabled={linking || !choices.length} onChange={e => void link(project.key, e.target.value)}>
            <option value="" disabled>{choices.length ? "选择本地项目" : "没有可关联的本地项目"}</option>
            {choices.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        {changed && <p>本机项目的仓库或子目录已变化，请核对工作目录后再恢复。</p>}
        {linkError && <p role="alert">{linkError}</p>}
      </details>}
      <div className="cloud-reading-area" role="region" aria-label="项目记忆正文" tabIndex={0}>
        <TextDetail {...source} query={{ part: "project", key: project.key }}/>
      </div>
    </article>
  </div>;
}

function PageJump({ current, total, select }: { current: number; total: number; select: (page: number) => void }) {
  const [value, setValue] = useState(String(current));
  function jump() {
    const page = Number(value);
    if (Number.isInteger(page) && page >= 1 && page <= total && page !== current) select(page);
    else setValue(String(current));
  }
  return <form onSubmit={e => { e.preventDefault(); jump(); }}>
    <label className="memory-page-jump"><input aria-label="跳转到摘要页" inputMode="numeric" autoComplete="off" value={value}
      onFocus={e => e.target.select()} onChange={e => setValue(e.target.value)} onBlur={jump}/> / {number(total)}</label>
  </form>;
}

const dateFormat = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

function SummaryDate({ time }: { time: number }) {
  const date = new Date(time);
  return Number.isFinite(date.valueOf()) ? <time dateTime={date.toISOString()}>{dateFormat.format(date)}</time> : <small>日期未知</small>;
}

function Rounds({ owner, revision, active }: Source) {
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState("");
  const { data, feedback } = useMemory<"rounds">(owner, { part: "rounds", page, search }, revision, active);
  function filter(value: string) { setSearch(value.trim()); setPage(1); setSelected(""); }
  return <>
    <form className="memory-search" onSubmit={e => { e.preventDefault(); filter(input); }}>
      <label><Search size={16}/><input aria-label="搜索对话摘要" placeholder="搜索摘要内容" value={input}
        maxLength={200} onChange={e => setInput(e.target.value)}/></label>
      {(input || search) && <button type="button" className="icon" aria-label="清除搜索" onClick={() => { setInput(""); filter(""); }}><X size={16}/></button>}
      <button type="submit">搜索</button>
    </form>
    {feedback}
    {data && <div>
      <div className="cloud-pagination">
        <span aria-live="polite">{number(data.total)} 份摘要</span>
        {data.pages > 1 && <nav aria-label="摘要分页">
          <button disabled={data.page <= 1} onClick={() => { setPage(data.page - 1); setSelected(""); }}>上一页</button>
          <PageJump key={data.page} current={data.page} total={data.pages} select={n => { setPage(n); setSelected(""); }}/>
          <button disabled={data.page >= data.pages} onClick={() => { setPage(data.page + 1); setSelected(""); }}>下一页</button>
        </nav>}
      </div>
      {data.rows.length ? <div className="cloud-reading-area" key={JSON.stringify([data.page, search])} role="region" aria-label="摘要结果">{data.rows.map(row => <div className="memory-round" key={row.key}>
        <button aria-expanded={selected === row.key} onClick={() => setSelected(selected === row.key ? "" : row.key)}>
          <SummaryDate time={row.time}/>
          <span>{row.preview || "查看摘要"}</span><ChevronRight size={15}/>
        </button>
        {selected === row.key && <TextDetail owner={owner} revision={revision} active={active} query={{ part: "round", key: row.key }}/>}
      </div>)}</div> : <p className="memory-feedback">{search ? "没有匹配的摘要。" : "暂无对话摘要。"}</p>}
    </div>}
  </>;
}

function ControllerRuntime({ s, run }: { s: Snapshot; run: RunAction }) {
  const [acting, setActing] = useState(false);
  const cloud = s.handoff!;
  const project = s.projects.find(p => p.controller);
  const running = cloud.phase === "running";
  const transitioning = ["waiting", "restoring", "stopping"].includes(cloud.phase);
  const phaseLabel = {
    standby: cloud.otherActive ? "其他终端持有主控权" : "本机主控已停止",
    waiting: "等待其他终端交接", restoring: "正在恢复云端记忆",
    running: "本机持有主控权", stopping: "正在保存并停止主控",
  }[cloud.phase];
  function control() {
    run(async () => {
      setActing(true);
      try { await api(running ? "controller/stop" : "controller/start", {}); }
      finally { setActing(false); }
    });
  }
  return <section className="cloud-runtime" aria-label="跨终端主控">
    <div className="cloud-runtime-row">
      <div><h2>主控运行</h2><span role="status" className="controller-phase" data-phase={cloud.phase}>{phaseLabel}</span></div>
      <div className="controller-commands">
        {project?.chatSessionId && running && <button onClick={() => window.parent.postMessage({type:"amr-test-work/open-controller"},window.location.origin)}><MessagesSquare size={15}/>打开主控对话</button>}
        <button disabled={acting || !project || s.paused && !running || transitioning} onClick={control}>
          {running ? <Square size={13}/> : <Play size={14}/>}
          {running ? "停止本机主控" : transitioning ? "交接中…" : cloud.otherActive ? "接管到本机" : "在本机启动主控"}</button>
      </div>
    </div>
    {cloud.otherActive && cloud.phase === "standby" && <p className="controller-note">接管后，其他终端的主控将停止。</p>}
    {(!project || s.paused) && !running && <p className="controller-note">{!project ? "保存主控配置后可启动。" : "工作台已暂停，恢复后可启动主控。"}</p>}
    {cloud.message && <p className="controller-note" role="status">{cloud.message}</p>}
    {project?.controller?.error && <p className="controller-note" role={running ? "alert" : undefined}>最近一次整理异常：{project.controller.error}</p>}
    {project?.controller?.noticeError && <p className="controller-note">通知未送达：{project.controller.noticeError}</p>}
  </section>;
}

export function CloudSettings({ s, active, run }: { s: Snapshot; active: boolean; run: RunAction }) {
  const owner = s.account!.username;
  const { data, feedback, pending, refresh } = useMemory<"index">(owner, { part: "index" }, s.handoff!.revision, active);
  const [section, setSection] = useState<"projects" | "habits" | "rounds">("projects");
  return <>
    <ControllerRuntime s={s} run={run}/>
    <section className="cloud-memory-reader" aria-label="云端记忆">
      <header className="cloud-memory-reader-heading"><h2>云端记忆</h2>
        <button onClick={refresh} disabled={pending} aria-label="刷新云端记忆"><RefreshCw size={14} aria-hidden="true"/>刷新</button>
      </header>
      {feedback}
      {data && <>
        <dl className="memory-stats"><div><dt>云端版本</dt><dd>{number(data.revision)}</dd></div>
          <div><dt>已整理消息</dt><dd>{number(data.completed)} <small>条</small></dd></div>
          {data.partial && <div><dt>分段进度</dt><dd>{number(data.partial.offset)} / {number(data.partial.total)}</dd></div>}
        </dl>
        <nav className="memory-categories" aria-label="云端记忆分类">
          {([["projects", "项目记忆", data.projects.length], ["habits", "工作习惯", data.habits], ["rounds", "对话摘要", data.rounds]] as const).map(([key, name, count]) =>
            <button key={key} aria-current={section === key ? "page" : undefined} onClick={() => setSection(key)}>{name}<small>{number(count)}</small></button>)}
        </nav>
        <div hidden={section !== "projects"}><Projects owner={owner} revision={data.revision} active={active && section === "projects"} projects={data.projects} s={s}/></div>
        <div className="cloud-reading-area" role="region" aria-label="云端工作习惯" tabIndex={0} hidden={section !== "habits"}><Habits owner={owner} revision={data.revision} active={active && section === "habits"}/></div>
        <div hidden={section !== "rounds"}><Rounds owner={owner} revision={data.revision} active={active && section === "rounds"}/></div>
      </>}
    </section>
  </>;
}
