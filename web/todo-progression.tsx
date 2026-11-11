import { currentApproval } from "../src/merge-state.js";
import { noticeStatus } from "../src/todo-tracking.js";
import React, { useState } from "react";
import type { Todo, WorkProject, Reply } from "../src/types.js";
import type { RunAction } from "./ui.js";
import { api } from "./ui.js";

export function TodoProgression({ todo: t, projects, replies = [] }: { todo: Todo; projects: WorkProject[]; replies?: Reply[] }) {
  const activity = projects.find(p => p.id === t.projectId)?.activity;
  const approval = currentApproval(t);
  const notice = noticeStatus(t,replies);
  const noticeLabels = {waiting:"等待部署证据", draft:"待发送", sending:"发送中", sent:"已发送", unknown:"发送结果待核对", manual:"本人已通知", withdrawn:"发起人已撤回"};
  const match = [...(t.projectMatches ?? [])].sort((a,b) => b.score-a.score)[0];
  const previousReview=!!t.coordinationReceipt && (t.coordinationMerges?.at(-1)?.at ?? 0) > (t.review?.checkedAt ?? 0);
  const labels = { investigating: "项目调查中", waiting: t.needsClarification || t.questions?.length ? "需要你回答" : "等待后续反馈", ready: "调查完成，等待执行", executing: "执行与验证中", verified: "已验证完成", review: "需要核对结果" };
  return <section className="todo-guidance" aria-label="自动推进">
    {notice && t.deploymentNotice && <details><summary>上线通知 · {noticeLabels[notice]}</summary>
      <p>{t.deploymentNotice.quote}</p>
      {t.deploymentNotice.manualReceipt && <p>{t.deploymentNotice.manualReceipt.quote}</p>}
      {t.deploymentNotice.withdrawn && <p>{t.deploymentNotice.withdrawn.quote}</p>}
    </details>}
    {t.confirmedProject && <p>已确认项目：{projects.find(p=>p.id===t.confirmedProject!.id)?.name ?? "项目已移除"} · {t.autoAdvance !== false ? "自动跟进当前事项" : "跟进已暂停"}</p>}
    {!t.confirmedProject && match && <p><b>匹配项目：{projects.find(p=>p.id===match.projectId)?.name ?? "项目已移除"} · {Math.round(match.score*100)}%</b><br/>{match.reason}<br/><small className="muted">模型评估；达到 90% 且领先其他候选 15 个百分点后进入项目调查。</small></p>}
    {t.catalogReview && <details><summary>新增项目匹配评估</summary>
      <small className="muted">{new Date(t.catalogReview.at).toLocaleString()} · 仅供确认项目或交办时参考</small>
      {t.catalogReview.matches.length ? t.catalogReview.matches.map(m => <p key={m.projectId}>
        <b>{projects.find(p => p.id === m.projectId)?.name ?? "已移除项目"} · {Math.round(m.score * 100)}%</b><br/>{m.reason}
      </p>) : <p>现有来源不足以推荐项目。</p>}
    </details>}
    {t.progression && (t.state !== "tracking" || !t.pullRequest) && <><p><span className="badge">{t.progression.phase === "waiting" && t.sourceQuestions?.length ? "等待来源澄清" : t.state === "tracking" && !t.pullRequest ? "调查结论已核对" : labels[t.progression.phase]}</span> {t.progression.summary}</p><p><b>下一步：</b>{t.progression.nextStep ?? "结合项目资料核对问题和可行步骤"}</p></>}
    {t.pullRequest && <section aria-label="代码交付"><p><a href={t.pullRequest.url} target="_blank" rel="noreferrer">查看 PR / MR</a> · {t.requestTracking?.state === "merged" ? "已合入" : t.requestTracking?.state === "closed" ? "已关闭" : approval && ["queued","sending","sent","uncertain"].includes(approval.state) ? "已确认，正在核对合入结果" : "等待用户确认合入"}</p>
      <p>{t.pullRequest.branch} → {t.pullRequest.targetBranch} · {t.pullRequest.commit.slice(0,12)}</p>
      {t.requestTracking?.state === "merged" && <p>合入提交：{t.requestTracking.mergeCommit?.slice(0,12)} · {t.requestTracking.incompleteDeployments ? "部署来源待刷新" : t.requestTracking.productionReceipt ? "已取得生产部署成功回执" : t.requestTracking.deployments.length ? "关联部署记录" : "等待包含该提交的部署回执"}</p>}
      {!!t.mergeApprovals?.length && <details><summary>合入确认记录</summary>{t.mergeApprovals.map(a=><p key={a.id}>
        {new Date(a.approvedAt).toLocaleString()} · {a.owner} · {a.commit.slice(0,12)} · {a.detail ?? "合入对话已进入项目队列"}
        {a.sessionId && <><br/>DSH 对话：<code>{a.sessionId}</code></>}</p>)}</details>}
      {t.mergeVerification && <details><summary>合入后验证 · {{queued:"待验证",running:"执行中",failed:"未通过",passed:"通过"}[t.mergeVerification.state]}</summary>
        <p>验证提交 {t.mergeVerification.commit.slice(0,12)}</p>
        {t.mergeVerification.checks.map((c,i)=><p key={i}>{c.passed?"通过":"失败"} · {c.label}</p>)}
        {t.mergeVerification.detail && <p>{t.mergeVerification.detail}</p>}</details>}
      {t.requestTracking?.deployments.map(row => <p key={row.id}>{row.summary}</p>)}</section>}
    {t.answers?.length ? <details><summary>已保存的补充回答（{t.answers.length}）</summary>{t.answers.map(a =>
      <p key={a.id}>{a.questions.length > 0 && <small>{a.questions.join(" / ")}<br/></small>}{a.text}</p>)}</details> : null}
    {activity && <details><summary>项目记录 · 最近检查 {new Date(activity.checkedAt).toLocaleTimeString()}</summary>
      <p>远端最近提交：{activity.sources.remote?.[0] ? activity.sources.remote[0].id.slice(7,15) + " · " + activity.sources.remote[0].summary : "暂无记录"}</p>
      <p>近期平台部署 {activity.sources.deployments?.length ?? 0} 条，本机部署记录 {activity.sources.records?.length ?? 0} 条。</p>
      {activity.unavailable.length > 0 && <small>部分来源暂时不可读取，已保留上次读到的记录。</small>}</details>}
    {t.projectFindings?.projectId === t.projectId && !!t.projectFindings?.evidence.length && <details><summary>关联的提交与部署记录</summary>
      <ul>{t.projectFindings.evidence.map(row => <li key={row.id}>{row.id} · {row.summary}</li>)}</ul></details>}
    {t.review && <details><summary>{previousReview ? "归并前的主控复核" : t.review.needsAttention ? "主控复核 · 需要关注" : "主控复核"}</summary><p>{t.review.summary}</p><p><b>建议下一步：</b>{t.review.nextStep}</p><small className="muted">复核于 {new Date(t.review.checkedAt).toLocaleString()} · 下次计划复核 {new Date(t.review.nextCheckAt).toLocaleString()} · 复核建议不代表已执行</small></details>}
    {replies.filter(r=>r.clarification?.todoId===t.id).map(r=><details key={r.id}><summary>HikLink 澄清 · {r.state === "sent" ? "已发送，等待回复" : r.state === "unknown" || r.state === "sending" ? "发送结果待核对，不自动重发" : t.autoAdvance !== false ? "等待发送或事项已更新" : "跟进已暂停"}</summary><p style={{whiteSpace:"pre-wrap"}}>{r.text}</p></details>)}
    {!!t.questions?.length && <><b>待回答的问题</b><ul>{t.questions.map((q,i)=><li key={i}>{q}</li>)}</ul></>}
    {!!t.acceptance?.length && <details><summary>完成条件</summary><ul>{t.acceptance.map((a,i)=><li key={i}>{a}</li>)}</ul></details>}
    {!!t.progression?.evidence?.length && <details><summary>调查与验证证据</summary><ul>{t.progression.evidence.map((a,i)=><li key={i}>{a}</li>)}</ul></details>}
  </section>;
}

export function ProjectMemory({ project: p, run }: { project: WorkProject; run: RunAction }) {
  const [removing, setRemoving] = useState(false);
  return <section className="project-preference-group project-memory">
    <h2>主控项目记忆</h2>
    <p className="section-description">项目打开后自动刷新说明和职责，用于匹配待办。关闭的项目暂停自动推进。</p>
    {p.profile ? <><p>{p.profile.available ? "当前可用" : "当前已关闭"} · 更新于 {new Date(p.profile.updatedAt).toLocaleString()}</p><p>{p.profile.understanding?.summary ?? p.profile.error ?? "依据项目说明等待提炼职责"}</p>{p.profile.understanding && <ul>{p.profile.understanding.responsibilities.map((x,i)=><li key={i}>{x}</li>)}</ul>}<details><summary>项目资料与来源</summary><p style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{p.profile.summary}</p><small>来源：{p.profile.sources.join("、") || "仅项目名称和目录，尚无可读取的说明"}</small></details></> : <p>等待主控刷新项目资料</p>}
    <details><summary>项目记忆原文</summary><pre>{p.memory || "暂无项目记忆。"}</pre></details>
    <div className="project-remove">
    {removing ? <><p>移除插件中的「{p.name}」并清理对应主控记忆和推荐。源码目录与历史执行记录保留。</p><button onClick={()=>run(async()=>{await api("projects/remove",{id:p.id});})}>确认移除项目</button><button onClick={()=>setRemoving(false)}>取消</button></> : <button className="danger-text" onClick={()=>setRemoving(true)}>移除项目</button>}
    </div>
  </section>;
}
