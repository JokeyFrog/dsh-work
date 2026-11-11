import { activeMergeSession, awaitsMergeReview, currentApproval, currentVerification, verifiedMerge } from "../src/merge-state.js";
import type { Todo } from "../src/types.js";
import type { Snapshot } from "./ui.js";

export function ownerAction(t: Todo) {
  if (awaitsMergeReview(t)) return "请审查合并请求，决定是否合入。";
  if (!["failed", "pending"].includes(t.state) || t.autoAdvance === false || t.feedbackOnly || !t.review?.ownerAttention) return;
  if (t.coordinationReceipt && (t.coordinationMerges?.at(-1)?.at ?? 0) >= t.review.checkedAt) return;
  if (t.answers?.some(answer => answer.at >= t.review!.checkedAt)) return;
  return t.review.ownerAttention.action;
}

// Snapshot guidance, not execution permission: the server rechecks before starting work.
export function todoStatus(t: Todo, s: Snapshot) {
  const controller = s.projects.find(p => p.controller);
  const project = s.projects.find(p => p.id === t.projectId && !p.controller);
  const ranked = [...(t.projectMatches ?? [])].sort((a, b) => b.score - a.score);
  const best = ranked[0];
  const matched = best && best.score >= .9 && best.score - (ranked[1]?.score ?? 0) >= .15 - 1e-9 &&
    best.messageIds.length > 0 && best.messageIds.every(id => t.messageIds.includes(id));
  const suggested = s.projects.find(p => !p.controller && p.id === (best?.projectId ?? t.recommendedProjectId));
  const confirmed = t.confirmedProject?.id === project?.id && !!project;
  const manual = !!project && t.progression?.autoProjectId !== project.id;
  const target = project ?? (matched ? suggested : undefined);
  const delegated = t.autoAdvance === true;
  const active = s.runs.filter(r => ["running", "queued", "unknown"].includes(r.state));
  const question = t.questions?.[0] ?? (t.needsClarification ? t.suggestion || "请补充具体需求与完成条件" : undefined);
  const base = { project, suggested, question, delegated,
    ownership: project ? `项目：${project.name}` : suggested ? `推荐：${suggested.name}` : "未关联项目",
    delegation: delegated ? "已交办" : t.autoAdvance === false ? "已暂停" : "自动跟进" };
  const status = (label: string, reason: string, tone = "amber") => ({ ...base, label, reason, tone,
    needsOwnerAction: !!ownerAction(t) });
  if (t.state === "tracking") {
    const session = activeMergeSession(t), verification = currentVerification(t);
    if (session) return status(session.sessionState === "running" ? "合入执行中" : session.sessionState === "queued" ? "合入对话排队中" : "合入进展待核对",
      t.autoAdvance === false ? "已启动的合入对话继续运行，后续跟进已暂停" : session.detail ?? "目标项目正在处理，等待执行与合入回执", "blue");
    if (verification?.state === "running") return status("合入后验证中", "正在核对目标分支上的实际合入提交并运行本地检查", "blue");
    if (t.autoAdvance === false) return status("跟进已暂停", "恢复后核对合入和部署记录");
    if (!t.pullRequest) return status("跟踪关联修复","调查已完成，正在核对项目提交、MR 和部署记录","blue");
    if (t.requestTracking?.state === "closed") return status("MR 已关闭", "等待更新或重新打开合并请求", "amber");
    if (t.requestTracking?.state === "merged") {
      const v=currentVerification(t);
      if (!t.requestTracking.mergeCommit) return status("待合入提交","等待托管平台返回实际合入的版本");
      if (v?.state==="queued" && v.retryAt) return status("等待自动重试", v.detail ?? "稍后重新核对合入版本");
      if (v?.state==="failed") return status("合入验证未通过",v.detail ?? "查看验证记录后可重试", "amber");
      return status("合入后验证中","正在核对目标分支上的实际合入提交并运行本地检查","blue");
    }
    const a=currentApproval(t);
    if (a) {
      if (a.state==="rejected") return status("合入受阻",a.detail ?? "请核对 MR 后重试", "amber");
      if (a.state==="uncertain") return status("合入结果待核对",a.detail ?? "正在读取托管平台状态");
      return status(a.state==="sent" ? "等待合入回执" : a.state==="sending" ? "启动合入对话中" : "合入排队中",a.detail ?? "已确认合入，等待目标项目处理此提交","blue");
    }
    return status("待确认合入", "审查任务分支后，点击确认合入", "blue");
  }
  if (t.state === "done" && verifiedMerge(t))
    return status("合入验证通过","已在实际合入版本完成本地验证","green");
  if (t.state === "done") return status("本轮结束", (t.feedbackOnly ? t.progression?.nextStep : undefined) ?? t.progression?.summary ?? "查看详情中的结果与证据", "green");
  if (t.state === "closed") return status("已关闭", t.closure?.reason ?? "必要时可重开", "");
  if(t.coordinationReceipt && t.state==="pending" && !question && !ownerAction(t)) return status("已答复，观察中",t.coordinationReceipt.reason,"green");
  if (t.consolidatedInto) return status("已归并", "协调记录已归入原需求", "");
  if (t.state === "dismissed") return status("已忽略", "本事项不再推进", "");
  if (["pending","failed"].includes(t.state) && t.progression?.evidencePending && t.answers?.length && t.autoAdvance !== false)
    return status("已收到补充", "回答已保存，等待主控继续调查", "blue");
  if(t.state === "failed" && question && t.autoAdvance !== false)
    return status("需要你确认",question, "amber");
  if (t.state === "failed" || t.progression?.phase === "review") {
    if (t.autoAdvance === false) return status("跟进已暂停", "恢复跟进后继续核对");
    const run = s.runs.find(r => r.id === t.runId);
    return status("需核对结果", t.review?.nextStep ?? run?.error ?? t.progression?.nextStep ?? "查看执行记录，核对本轮结果", "amber");
  }
  if (t.state === "running") return status(t.progression?.phase === "investigating" ? "调查中" : "执行中", t.autoAdvance === false ? "已启动任务继续运行，后续跟进已暂停" : "已启动任务，等待结果", "blue");
  if (!controller) return status("主控未配置", "请先在主控设置中配置 Agent");
  if (s.paused) return status("工作台已暂停", "恢复工作台后才能继续推进");
  if (!controller.controller?.enabled) return status("主控已停用", "启用主控后继续推进");
  if (s.blockedChatIds?.some(id => id === t.chatId || s.messages.some(m => m.chatId === id && t.messageIds.includes(m.id))))
    return status("来源群已屏蔽", "解除来源群屏蔽后才能自动推进");
  if (delegated && t.followupAction !== t.action) return status("需确认新步骤", "事项动作已变化，请重新交办当前步骤", "amber");
  if (t.progression?.phase === "ready" && !t.acceptance?.length) return status("待补充完成条件", "请说明怎样才算完成，主控再继续执行", "amber");
  if (!question && t.progression?.phase === "waiting")
    return status("等待后续反馈", t.progression.nextStep ?? "收到新的来源反馈后继续核对", "blue");
  if (question) {
    const clarification = s.replies.find(r => r.runId === t.runId && r.clarification?.todoId === t.id && ["sent", "sending", "unknown"].includes(r.state));
    return status(clarification?.state === "sent" ? "等待来源回复" : clarification ? "澄清待核对" : t.sourceQuestions?.length ? "等待澄清" : "待补充信息", question ?? t.progression?.nextStep ?? "请补充信息后继续", "amber");
  }
  if (!target) return status("待确认项目", suggested ? `推荐尚未满足自动匹配条件，请确认项目归属` : "主控尚未匹配项目，可手动关联", "amber");
  if (target.target.kind === "cloud" || controller.controller.autoProgress === "off") return status("待派发规则检查", "当前不使用本地智能推进；可检查派发规则或选择直接执行");
  if (target.profile?.available === false) return status("项目已关闭", "在 DSH 中打开关联项目后继续", "amber");
  if (!s.hostAvailable || !target.profile) return status("待检查项目", "主控将检查项目是否打开及执行能力是否可用");
  if (!confirmed && !manual && (!matched || best?.projectId !== target.id)) return status("待确认项目", "项目匹配不足或存在歧义，请确认项目归属", "amber");
  if (active.some(r => r.projectId === target.id)) return status("等待项目空闲", "同项目有运行中或结果待核对的任务，当前事项等待");
  if (active.filter(r => r.todoIds.some(id => s.todos.some(todo => todo.id === id && todo.controllerId === controller.id))).length >= controller.controller.maxWorkers)
    return status("等待执行名额", "主控已达到并发上限，释放后继续");
  if (t.autoAdvance === false) return status("跟进已暂停", "再次交办后继续当前事项", "");
  return status("待主控推进", "主控将调查、澄清并完成本地实现与验证，提交关联 PR 后等待审查", "green");
}
