import React, { useState } from "react";
import type { Todo, WorkProject } from "../src/types.js";
import type { RunAction } from "./ui.js";
import { api } from "./ui.js";

export function TodoProgression({ todo: t, projects, run }: { todo: Todo; projects: WorkProject[]; run: RunAction }) {
  const [answer, setAnswer] = useState("");
  const match = [...(t.projectMatches ?? [])].sort((a,b) => b.score-a.score)[0];
  const labels = { investigating: "项目调查中", waiting: "需要你回答", ready: "调查完成，等待执行", executing: "执行与验证中", verified: "已验证完成", review: "需要核对结果" };
  return <section className="todo-guidance" aria-label="自动推进">
    {match && <p><b>匹配项目：{projects.find(p=>p.id===match.projectId)?.name ?? "项目已移除"} · {Math.round(match.score*100)}%</b><br/>{match.reason}<br/><small className="muted">模型评估；达到 90% 且领先其他候选 15 个百分点后进入项目调查。</small></p>}
    {t.progression && <><p><span className="badge">{labels[t.progression.phase]}</span> {t.progression.summary}</p><p><b>下一步：</b>{t.progression.nextStep ?? "结合项目资料核对问题和可行步骤"}</p></>}
    {!!t.questions?.length && <><b>待回答的问题</b><ul>{t.questions.map((q,i)=><li key={i}>{q}</li>)}</ul></>}
    {t.state === "pending" && (t.needsClarification || !!t.questions?.length) && <form onSubmit={e=>{e.preventDefault();run(async()=>{await api("controller/clarify",{id:t.id,answer});setAnswer("");});}}>
      <label>补充回答<textarea required value={answer} maxLength={8000} onChange={e=>setAnswer(e.target.value)} placeholder="回答以上问题，主控会更新原事项并重新判断下一步"/></label>
      <button disabled={!answer.trim()}>补充并继续推进</button>
    </form>}
    {!!t.acceptance?.length && <details><summary>完成条件</summary><ul>{t.acceptance.map((a,i)=><li key={i}>{a}</li>)}</ul></details>}
    {!!t.progression?.evidence?.length && <details><summary>调查与验证证据</summary><ul>{t.progression.evidence.map((a,i)=><li key={i}>{a}</li>)}</ul></details>}
  </section>;
}

export function ProjectMemory({ project: p, run }: { project: WorkProject; run: RunAction }) {
  const [removing, setRemoving] = useState(false);
  return <section className="settings-card">
    <h2>主控项目记忆</h2>
    <p className="section-description">项目打开后自动刷新说明和职责，用于匹配待办。关闭的项目暂停自动推进。</p>
    {p.profile ? <><p>{p.profile.available ? "当前可用" : "当前已关闭"} · 更新于 {new Date(p.profile.updatedAt).toLocaleString()}</p><p>{p.profile.understanding?.summary ?? p.profile.error ?? "依据项目说明等待提炼职责"}</p>{p.profile.understanding && <ul>{p.profile.understanding.responsibilities.map((x,i)=><li key={i}>{x}</li>)}</ul>}<details><summary>项目资料与来源</summary><p style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{p.profile.summary}</p><small>来源：{p.profile.sources.join("、") || "仅项目名称和目录，尚无可读取的说明"}</small></details></> : <p>等待主控刷新项目资料</p>}
    {removing ? <><p>移除插件中的「{p.name}」并清理对应主控记忆和推荐。源码目录与历史执行记录保留。</p><button onClick={()=>run(async()=>{await api("projects/remove",{id:p.id});})}>确认移除项目</button><button onClick={()=>setRemoving(false)}>取消</button></> : <button onClick={()=>setRemoving(true)}>移除项目</button>}
  </section>;
}
