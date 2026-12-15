import { newRequestId } from "./request-id.js";
import { currentApproval, currentVerification, matchesMergeTarget, canConfirmAgain, pullRequestName, type MergeTarget } from "../src/merge-state.js";
import { canClarifyTodo, canResumeInvestigation, settledInvestigation } from "../src/todo-tracking.js";
import React, { useEffect, useRef, useState, type ReactNode } from "react";
import { Ellipsis } from "lucide-react";
import { api, type Snapshot, type RunAction } from "./ui.js";
import type { Todo } from "../src/types.js";
import { TodoSummary } from "./todo-summary.js";
import { TodoProgression } from "./todo-progression.js";
import { ownerAction, todoStatus } from "./todo-status.js";
import { Modal } from "./modal.js";
import { GameOrigin } from "./game-origin.js";

export function TodoMore({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) ref.current?.removeAttribute("open"); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);
  return <details ref={ref} className="todo-more"
    onToggle={e => setOpen(e.currentTarget.open)}
    onBlur={e => {
      if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
    }}
    onKeyDown={e => {
      if (e.key === "Escape") {
        e.currentTarget.open = false;
        e.currentTarget.querySelector("summary")?.focus();
        e.stopPropagation();
      }
    }}>
    <summary aria-label={label} title={label}><Ellipsis size={16} aria-hidden="true"/></summary>
    <div className="todo-more-menu" onClick={e => {
      if ((e.target as HTMLElement).closest("button:not(:disabled)")) {
        ref.current?.querySelector("summary")?.focus();
        ref.current?.removeAttribute("open");
      }
    }}>{children}</div>
  </details>;
}

export function TodoRow({ todo: t, sourceTime, s, run, busy, selected, disabled, onSelect, onExecute }: {
  todo: Todo; sourceTime: number | undefined; s: Snapshot; run: RunAction; busy: boolean; selected: boolean; disabled: boolean;
  onSelect: () => void; onExecute: (ids: string[]) => void;
}) {
  const [editor, setEditor] = useState<"project" | "answer">();
  const [approval,setApproval] = useState<MergeTarget & {requestId:string}>();
  const [target, setTarget] = useState("");
  const [answer, setAnswer] = useState("");
  const submission = useRef<{ key: string; id: string } | undefined>(undefined);
  const [submitError, setSubmitError] = useState("");
  const status = todoStatus(t, s);
  const attention = ownerAction(t);
  const pending = t.state === "pending", active = pending || t.state === "running";
  const resumable = canResumeInvestigation(t,s.runs);
  const canAnswer = canClarifyTodo(t,s.runs);
  const needsInput = !!status.question || (t.progression?.phase === "ready" && !t.acceptance?.length);
  const answerFirst = canAnswer && (needsInput || t.state === "failed" && !resumable && t.autoAdvance !== false);
  const projectFirst = pending && !needsInput && !status.project;
  const canClose = pending || t.state === "failed";
  const canPause = t.autoAdvance !== false && (active || (t.state === "failed" && !!t.controllerId));
  const controller = s.projects.find(p => p.controller);
  const mr = t.requestTracking, approving = currentApproval(t);
  const canFollow = !s.paused && controller?.controller?.enabled && controller.controller.autoProgress !== "off" &&
    controller.id === t.controllerId && t.autoAdvance !== false && status.project?.target.kind === "local";
  const canApprove = t.state === "tracking" && mr?.state === "open" && canFollow && canConfirmAgain(t, status.project);
  const sameVersion = approval && matchesMergeTarget(t, approval);
  const result = s.runs.find(r => r.id === t.runId);
  const openProject = () => { setSubmitError(""); setTarget(status.project?.id ?? status.suggested?.id ?? ""); setEditor("project"); };
  const follow = () => run(async () => { await api("todos/auto-progress", { ids: [t.id], enabled: true }); });
  return <article className="todo-card" data-todo-id={t.id}>
    <input type="checkbox" aria-label={"选择待办 " + t.title} disabled={disabled} checked={selected} onChange={onSelect}/>
    <details className={"todo-details" + (t.controllerId ? " controller-turn" : "")}>
      <TodoSummary title={t.title} status={attention ? { ...status, reason: attention } : status} showDelegation={active || (t.state === "failed" && !!t.controllerId)}
        showReason={!!attention || !!t.coordinationReceipt || t.feedbackOnly || t.state === "closed" || !!status.question || status.tone === "amber"}
        source={t.gamePath ? `${status.project?.name || "游戏工程"} · ${t.gamePath}` : t.gameLibraryOrigin ? `小游戏工作台 · ${t.gameLibraryOrigin.sources.length} 个来源` : `${s.chats.find(c => c.id === t.chatId)?.name ?? t.chatId} · ${t.senderName}`} sourceTime={sourceTime}/>
      <div className="todo-body">
        <p>{t.detail}</p>
        {t.gamePath && !!t.acceptance?.length && <section className="game-criteria"><b>验收条件</b><ol>{t.acceptance.map((a,i)=><li key={i}>{a}</li>)}</ol></section>}
        {t.consolidatedInto && <p>已归入「{s.todos.find(item=>item.id===t.consolidatedInto)?.title ?? t.consolidatedInto}」</p>}
        {t.coordinationUpdates?.map(entry=><p key={entry.chatId+entry.messageIds.join(",")}>{entry.summary}</p>)}
        {!!t.transitions?.length && <details className="todo-guidance"><summary>关闭与重开记录</summary>
          {t.transitions.map((entry, i) => <p key={i}>{entry.kind === "close" ? "已关闭" : "已重开"} · {entry.actor === "controller" ? "主控" : "本人"} · {new Date(entry.at).toLocaleString()}<br/>{entry.reason}</p>)}
        </details>}
        {t.controllerId && t.state !== "closed" && <TodoProgression todo={t} projects={s.projects}/>}
        <details className="todo-guidance"><summary>{t.coordinationReceipt ? "归并前的建议与步骤" : "处理建议与步骤"}</summary>
          <ol>{t.steps?.map((step, i) => <li key={i}>{step}</li>)}</ol><p>{t.suggestion}</p>
        </details>
        <details className="todo-evidence"><summary>来源与执行记录</summary>
          {t.gameLibraryOrigin?.sources.map(source=><blockquote key={source.id}><strong>{source.title}</strong><p>{source.excerpt}</p><GameOrigin source={source}/></blockquote>)}
          {s.messages.filter(m => t.messageIds.includes(m.id)).sort((a,b)=>a.time-b.time || a.seq-b.seq).map(m => <blockquote key={m.id}>
            {(t.coordinationMerges?.length || t.coordinationUpdates?.length) ? <small>{new Date(m.time).toLocaleString()} · {s.chats.find(c=>c.id===m.chatId)?.name ?? m.chatId} · </small> : null}
            {m.senderName}：{m.text}</blockquote>)}
          {result && <p>{result.error ?? result.result ?? "等待执行结果"}</p>}
        </details>
      </div>
    </details>
    <div className="todo-row-actions">
      {settledInvestigation(t) && <button disabled={busy || !canFollow} onClick={() => run(async () => {
        await api("todos/track-resolution",{id:t.id});
      })}>跟踪关联修复</button>}
      {t.state==="tracking" && mr?.state==="open" && !["queued","sending","sent"].includes(approving?.state ?? "") && <button className="primary" disabled={busy || !canApprove} onClick={()=>{
        setSubmitError("");setApproval({projectId:t.projectId!,url:mr.url,branch:mr.branch,targetBranch:mr.targetBranch,commit:mr.commit,requestId:newRequestId()});
      }}>确认合入</button>}
      {t.state==="tracking" && mr?.state==="merged" && currentVerification(t)?.state==="failed" &&
        <button className="primary" disabled={busy || !canFollow} onClick={()=>run(async()=>{await api("todos/retry-merge-validation",{id:t.id,commit:mr.mergeCommit});})}>重新验证</button>}
      {t.state === "tracking" && <button className={t.autoAdvance === false ? "primary" : "quiet-button"} disabled={busy} onClick={() => run(async () => {await api("todos/auto-progress",{ids:[t.id],enabled:t.autoAdvance === false});})}>{t.autoAdvance === false ? "恢复跟进" : "暂停跟进"}</button>}
      {t.state === "closed" && <button disabled={busy} onClick={() => run(async () => { await api("todos/transition", { id: t.id, kind: "reopen" }); })}>重开事项</button>}
      {t.state === "failed" && t.controllerId && !resumable && t.autoAdvance === false && <button className={answerFirst ? "" : "primary"} disabled={busy || !controller} onClick={follow}>恢复复核</button>}
      {resumable && <button className={answerFirst ? "" : "primary"} disabled={busy || !controller || s.paused} onClick={follow}>继续调查</button>}
      {pending && !status.project && <button className={projectFirst ? "primary" : "quiet-button"} disabled={busy || !controller} onClick={openProject}>关联项目</button>}
      {canAnswer && <button className={answerFirst ? "primary" : "quiet-button"} disabled={busy || !controller} onClick={() => { setSubmitError(""); setEditor("answer"); }}>{status.question ? "回答澄清" : "补充信息"}</button>}
      {active && (!t.autoAdvance || t.followupAction !== t.action) && <button className={answerFirst || projectFirst ? "quiet-button" : "primary"} disabled={busy || !controller} title={"交办当前事项：主控会调查、向来源澄清并推进本地工作。" + status.reason} onClick={follow}>{t.autoAdvance ? "确认跟进" : "智能跟进"}</button>}
      {(canClose || canPause) && <TodoMore label="更多操作">
        {pending && status.project && <button disabled={busy || !controller} onClick={openProject}>改项目</button>}
        {pending && <button disabled={busy || s.paused} onClick={() => onExecute([t.id])}>直接执行</button>}
        {canPause && <button disabled={busy} onClick={() => run(async () => { await api("todos/auto-progress", { ids: [t.id], enabled: false }); })}>暂停跟进</button>}
        {canClose && <button disabled={busy} onClick={() => run(async () => { await api("todos/transition", { id: t.id, kind: "close" }); })}>关闭事项</button>}
        {pending && <button disabled={busy} onClick={() => run(async () => { await api("dismiss", { ids: [t.id] }); })}>忽略事项</button>}
      </TodoMore>}
    </div>
    {approval && <Modal title="确认合入" onClose={()=>setApproval(undefined)}>
      <div className="modal-body">
        <p><b>{status.project?.name} · {t.title}</b></p>
        <p className="muted">待确认合入 · 请先审查改动与本地验证结果</p>
        <p><a href={approval.url} target="_blank" rel="noreferrer">查看 {pullRequestName(approval.url)}</a></p>
        <p style={{overflowWrap:"anywhere"}}>{approval.branch} → <b>{approval.targetBranch}</b><br/>审查基线提交 <code>{approval.commit}</code></p>
        <section aria-label="分支改动说明"><b>分支改动说明</b>
          <p style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{sameVersion ? mr?.changeSummary ?? `尚未读取到改动说明，请先查看 ${pullRequestName(approval.url)} 的修改内容。` : "版本已变化，请重新审查改动说明。"}</p>
          {sameVersion && mr?.changeSummary && <p className="muted">摘自当前 {pullRequestName(approval.url)} 的标题与描述；完整差异请查看上方链接。</p>}
        </section>
        <p>同意后，将在 DSH 已打开的“{status.project?.name}”项目下新建对话，完成本次合入，并在合入后运行本地验证。对话可更新分支、解决冲突并提交必要修改；同项目的不同合入任务可并行处理。</p>
        {!sameVersion && <p className="inline-error" role="status">{pullRequestName(approval.url)} 版本已变化，请关闭窗口并重新审查。</p>}
        {submitError && <p className="inline-error" role="alert">{submitError}</p>}
        <div className="modal-actions"><button disabled={busy} onClick={()=>setApproval(undefined)}>取消</button>
          <button className="primary" disabled={busy || !sameVersion || !canApprove} onClick={()=>run(async()=>{
            try { await api("todos/confirm-merge",{id:t.id,...approval});setApproval(undefined); }
            catch(e) {setSubmitError(e instanceof Error ? e.message : "合入确认未保存");}
          })}>{busy ? "正在保存…" : "同意合入"}</button></div>
      </div></Modal>}
    {editor && <Modal title={editor === "project" ? "关联项目" : status.question ? "回答澄清" : "补充信息"} onClose={() => setEditor(undefined)}>
      <form className="modal-body" onSubmit={e => { e.preventDefault(); run(async () => {
        setSubmitError("");
        try {
          if (editor === "project") await api("controller/associate", { id: t.id, targetProjectId: target });
          else {
            const questions = t.questions ?? [], text = answer.trim(), key = JSON.stringify([t.id,questions,text]);
            if (submission.current?.key !== key) submission.current = {key, id: newRequestId()};
            await api("controller/clarify", {id:t.id, answer:text, questions, requestId:submission.current.id});
            submission.current = undefined;
          }
          setEditor(undefined); setAnswer("");
        } catch (error) { setSubmitError(error instanceof Error ? error.message : "提交失败，请重试"); }
      }); }}>
        <p><b>{t.title}</b></p>
        {submitError && <p className="inline-error" role="alert">{submitError}</p>}
        {!(editor === "project" ? pending : canAnswer) && <p className="inline-error" role="status">事项状态已变化，请关闭窗口后查看最新进展。</p>}
        {editor === "project" ? <>
          <label>执行项目<select aria-label="执行项目" required autoFocus value={target} onChange={e => setTarget(e.target.value)}>
            <option value="">选择项目</option>{s.projects.filter(p => !p.controller).map(p => <option key={p.id} value={p.id}>{p.name}{p.target.kind === "cloud" ? " · 云端" : ""}</option>)}
          </select></label>
          <p className="muted">确认项目并交办当前事项。主控会调查、向原始来源澄清，再推进本地工作。</p>
        </> : <>
          {t.questions?.length ? <ul>{t.questions.map((q, i) => <li key={i}>{q}</li>)}</ul> : <p>{t.suggestion ?? "补充要求、背景或完成条件，主控将更新当前事项。"}</p>}
          <label>补充回答<textarea autoFocus required maxLength={8000} value={answer} onChange={e => setAnswer(e.target.value)} placeholder="补充后，主控重新判断下一步"/></label>
        </>}
        <div className="modal-actions"><button type="button" onClick={() => setEditor(undefined)}>取消</button>
          <button className="primary" disabled={busy || (editor === "project" ? !pending || !s.projects.some(p => p.id === target && !p.controller) : !canAnswer || !answer.trim())}>{busy ? "处理中…" : editor === "project" ? "关联并跟进" : "提交补充"}</button>
        </div>
      </form>
    </Modal>}
  </article>;
}
