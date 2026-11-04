import React, { useState } from "react";
import type { Todo, WorkProject, Reply } from "../src/types.js";
import type { RunAction } from "./ui.js";
import { api } from "./ui.js";

export function TodoProgression({ todo: t, projects, run, replies = [] }: { todo: Todo; projects: WorkProject[]; run: RunAction; replies?: Reply[] }) {
  const [answer, setAnswer] = useState("");
  const match = [...(t.projectMatches ?? [])].sort((a,b) => b.score-a.score)[0];
  const labels = { investigating: "项目调查中", waiting: "需要你回答", ready: "调查完成，等待执行", executing: "执行与验证中", verified: "已验证完成", review: "需要核对结果" };
  return <section className="todo-guidance" aria-label="自动推进">
    <p><b>主控跟进：{t.autoAdvance === true ? "已交办" : t.autoAdvance === false ? "已暂停" : "自动准备，行动前确认"}</b> {["pending","running"].includes(t.state) && <>
      {(!t.autoAdvance || t.followupAction !== t.action) && <button type="button" onClick={()=>run(async()=>{await api("todos/auto-progress",{ids:[t.id],enabled:true});})}>{t.autoAdvance ? "确认新步骤并跟进" : "交给主控跟进"}</button>}
      {t.autoAdvance !== false && <button type="button" onClick={()=>run(async()=>{await api("todos/auto-progress",{ids:[t.id],enabled:false});})}>暂停跟进</button>}
    </>}</p>
    {t.state === "pending" && t.autoAdvance !== true && <p className="muted">交办后会向原始来源澄清，并完成当前事项的本地工作；遇到新的工作范围再请你确认。</p>}
    {t.confirmedProject && <p>已确认项目：{projects.find(p=>p.id===t.confirmedProject!.id)?.name ?? "项目已移除"} · {t.autoAdvance ? "自动跟进当前事项" : "等待交办"}</p>}
    {!t.confirmedProject && match && <p><b>匹配项目：{projects.find(p=>p.id===match.projectId)?.name ?? "项目已移除"} · {Math.round(match.score*100)}%</b><br/>{match.reason}<br/><small className="muted">模型评估；达到 90% 且领先其他候选 15 个百分点后进入项目调查。</small></p>}
    {t.progression && <><p><span className="badge">{t.progression.phase === "waiting" && t.sourceQuestions?.length ? "等待来源澄清" : labels[t.progression.phase]}</span> {t.progression.summary}</p><p><b>下一步：</b>{t.progression.nextStep ?? "结合项目资料核对问题和可行步骤"}</p></>}
    {replies.filter(r=>r.clarification?.todoId===t.id).map(r=><details key={r.id}><summary>HikLink 澄清 · {r.state === "sent" ? "已发送，等待回复" : r.state === "unknown" || r.state === "sending" ? "发送结果待核对，不自动重发" : t.autoAdvance ? "等待发送或事项已更新" : "待交办后向来源发送"}</summary><p style={{whiteSpace:"pre-wrap"}}>{r.text}</p></details>)}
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
