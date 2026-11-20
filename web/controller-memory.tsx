import React, { useEffect, useRef, useState } from "react";
import { ChevronRight, Cloud, Folder, Search, X } from "lucide-react";
import type { MemoryQuery, MemoryResult } from "../src/controller-memory-browser.js";
import { MemoryDocument } from "./memory-document.js";
import { Modal } from "./modal.js";
import { api, type Snapshot } from "./ui.js";

type Part = MemoryQuery["part"];
type Query<P extends Part> = Extract<MemoryQuery, { part: P }>;
type Data<P extends Part> = Extract<MemoryResult, { part: P }>;
const number = (value: number) => value.toLocaleString("zh-CN");

function useMemory<P extends Part>(owner: string, query: Query<P>, revision: number) {
  const request = JSON.stringify({ owner, query });
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<{ request: string; attempt: number; data?: Data<P> | null; error?: string }>();
  useEffect(() => {
    let active = true;
    api<Data<P> | null>("controller/memory-browse", JSON.parse(request)).then(
      data => { if (active) setResult({ request, attempt, data }); },
      error => { if (active) setResult({ request, attempt, error: error.message }); },
    );
    return () => { active = false; };
  }, [request, revision, attempt]);
  const current = result?.request === request && result.attempt === attempt ? result : undefined;
  return { data: current?.data, feedback: !current ? <p className="memory-feedback" role="status">正在读取云端记忆…</p> :
    current.error ? <div className="memory-feedback" role="alert">{current.error} <button onClick={() => retry(n => n + 1)}>重试</button></div> :
    current.data === null ? <p className="memory-feedback">当前账号还没有云端记忆。</p> : null };
}

type Source = { owner: string; revision: number };

function TextDetail({ owner, revision, query }: Source & { query: Query<"project"> | Query<"round"> }) {
  const { data, feedback } = useMemory<"project" | "round">(owner, query, revision);
  return feedback ?? (data?.text ? <MemoryDocument content={data.text}/> : <p className="memory-feedback">暂无正文。</p>);
}

export function HabitText({ text }: { text: string }) {
  if (text.length <= 180) return <>{text}</>;
  return <details className="habit-text"><summary>{text.slice(0, 84).trimEnd()}…</summary><p>{text}</p></details>;
}

function Habits({ owner, revision }: Source) {
  const { data, feedback } = useMemory<"habits">(owner, { part: "habits" }, revision);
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
  const last = useRef("");
  const navigation = useRef<HTMLButtonElement>(null);
  const directory = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (selected) {
      last.current = selected;
      navigation.current?.focus();
    } else if (last.current) {
      Array.from(directory.current?.querySelectorAll("button") ?? [])
        .find(button => button.dataset.key === last.current)?.focus();
    }
  }, [selected]);
  const [linking, setLinking] = useState(false);
  const [linkError, setLinkError] = useState("");
  const [linked, setLinked] = useState<{ id: string; key: string }>();
  const targets = s.projects.filter(t => !t.controller && t.target.kind === "local");
  const project = projects.find(p => p.key === selected);
  async function link(targetId: string) {
    setLinking(true); setLinkError("");
    try {
      await api("controller/link-memory", { targetId, key: selected });
      setLinked({ id: targetId, key: selected });
    } catch (error) { setLinkError((error as Error).message); }
    finally { setLinking(false); }
  }
  if (!projects.length) return <p className="memory-feedback">暂无项目记忆。</p>;
  if (project) {
    const mapped = targets.find(t => (t.memorySourceKey ?? JSON.stringify(["local", t.id])) === selected);
    return <>
      <button ref={navigation} className="memory-back" disabled={linking} onClick={() => { setSelected(""); setLinkError(""); }}>返回项目列表</button>
      <h3 className="memory-list-title">{project.name}</h3>
      {s.handoff?.phase === "standby" && project.key.startsWith('["local",') && <label className="memory-link-project">接管时恢复到本地项目
        <select aria-label={"关联 " + project.name} value={linked?.key === selected ? linked.id : mapped?.id ?? ""}
          disabled={linking || !targets.length} onChange={e => void link(e.target.value)}>
          <option value="" disabled>{targets.length ? "选择项目" : "暂无本地项目"}</option>
          {targets.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select></label>}
      {linkError && <p role="alert">{linkError}</p>}
      <TextDetail {...source} query={{ part: "project", key: selected }}/>
    </>;
  }
  return <ul ref={directory} className="memory-project-list">{projects.map(p => <li key={p.key}>
    <button data-key={p.key} onClick={() => setSelected(p.key)}><Folder size={16}/><span>{p.name}</span><ChevronRight size={15}/></button>
  </li>)}</ul>;
}

function PageJump({ current, total, select }: { current: number; total: number; select: (page: number) => void }) {
  const [value, setValue] = useState(String(current));
  function jump() {
    const page = Number(value);
    if (Number.isInteger(page) && page >= 1 && page <= total) select(page);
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

function Rounds({ owner, revision }: Source) {
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const { data, feedback } = useMemory<"rounds">(owner, { part: "rounds", page, search }, revision);
  function filter(value: string) { setSearch(value.trim()); setPage(1); setSelected(""); }
  useEffect(() => { list.current?.closest(".memory-reader-body")?.scrollTo(0, 0); }, [page, search]);
  return <>
    <form className="memory-search" onSubmit={e => { e.preventDefault(); filter(input); }}>
      <label><Search size={16}/><input aria-label="搜索对话摘要" placeholder="搜索摘要内容" value={input}
        maxLength={200} onChange={e => setInput(e.target.value)}/></label>
      {(input || search) && <button type="button" className="icon" aria-label="清除搜索" onClick={() => { setInput(""); filter(""); }}><X size={16}/></button>}
      <button type="submit">搜索</button>
    </form>
    {feedback}
    {data && <div ref={list}>
      <div className="memory-pagination">
        <span aria-live="polite">{number(data.total)} 份摘要</span>
        {data.pages > 1 && <nav aria-label="摘要分页">
          <button disabled={data.page <= 1} onClick={() => { setPage(data.page - 1); setSelected(""); }}>上一页</button>
          <PageJump key={data.page} current={data.page} total={data.pages} select={n => { setPage(n); setSelected(""); }}/>
          <button disabled={data.page >= data.pages} onClick={() => { setPage(data.page + 1); setSelected(""); }}>下一页</button>
        </nav>}
      </div>
      {data.rows.length ? data.rows.map(row => <div className="memory-round" key={row.key}>
        <button aria-expanded={selected === row.key} onClick={() => setSelected(selected === row.key ? "" : row.key)}>
          <SummaryDate time={row.time}/>
          <span>{row.preview || "查看摘要"}</span><ChevronRight size={15}/>
        </button>
        {selected === row.key && <TextDetail owner={owner} revision={revision} query={{ part: "round", key: row.key }}/>}
      </div>) : <p className="memory-feedback">{search ? "没有匹配的摘要。" : "暂无对话摘要。"}</p>}
    </div>}
  </>;
}

export function ControllerMemory({ s, onClose }: { s: Snapshot; onClose: () => void }) {
  const source = { owner: s.account!.username, revision: s.handoff!.revision };
  const { data, feedback } = useMemory<"index">(source.owner, { part: "index" }, source.revision);
  const [section, setSection] = useState<"projects" | "habits" | "rounds">("projects");
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => { body.current?.scrollTo(0, 0); }, [section]);
  return <Modal title="云端记忆" onClose={onClose} className="memory-reader">
    {feedback}
    {data && <>
      <div className="memory-reader-meta"><span><Cloud size={15}/> 云端版本 {number(data.revision)}</span>
        <span>已整理 <strong>{number(data.completed)}</strong> 条消息</span>
        {data.partial && <span>分段进度 {number(data.partial.offset)} / {number(data.partial.total)}</span>}</div>
      <nav className="memory-categories" aria-label="云端记忆分类">
        {([["projects", "项目记忆", data.projects.length], ["habits", "工作习惯", data.habits], ["rounds", "对话摘要", data.rounds]] as const).map(([key, name, count]) =>
          <button key={key} aria-current={section === key ? "page" : undefined} onClick={() => setSection(key)}>{name}<small>{number(count)}</small></button>)}
      </nav>
      <div className="memory-reader-body" ref={body}>
        {section === "projects" && <Projects {...source} projects={data.projects} s={s}/>}
        {section === "habits" && <Habits {...source}/>}
        {section === "rounds" && <Rounds {...source}/>}
      </div>
    </>}
  </Modal>;
}
