import { WorkPool } from "./work-pool.js";
import { sshEndpoint } from "./controller-credentials.js";
import { awaitsAssessmentDecision, incompleteDelivery } from "./todo-tracking.js";
import { createHash, randomUUID } from "node:crypto";
import { open, realpath, writeFile } from "node:fs/promises";
import { join, relative, isAbsolute } from "node:path";
import { z } from "zod";
import type { Workbench } from "./workbench.js";
import type { Todo, Run, WorkProject } from "./types.js";
import { projectUnderstandingSchema } from "./controller-schema.js";
import { queueSourceClarification } from "./source-clarification.js";
import { matchesRule } from "./controller.js";
import { contextComplexity } from "./context-budget.js";
import { attentionNotice, progressNotice } from "./controller-output.js";
import { workerHandoff } from "./worker-handoff.js";

export const MATCH_THRESHOLD = .9;
export const MATCH_MARGIN = .15;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const todoInputKey = (t: Todo) => hash([t.title, t.detail, t.action, t.messageIds, t.acceptance, ...(t.gamePath ? [t.gamePath] : []), ...(t.answers?.length ? [t.answers] : []), ...(t.questionResolutions?.length ? [t.questionResolutions] : [])]);

const describing = new WeakSet<NonNullable<import("./types.js").WorkProject["profile"]>>();

// Read only bounded project descriptions, never credentials or arbitrary files.
export async function refreshProjectProfiles(w: Workbench, summarize = false, described?: () => void) {
  const state = w.s, signal = w.controllerSignal;
  const opened = await w.localProjects();
  if (w.s !== state) return;
  const projects = w.s.projects.filter(p => !p.controller);
  await new WorkPool<WorkProject>().run(2, () => projects.shift(), async p => {
    if (p.target.kind !== "local") return;
    const target = p.target;
    const available = opened.some(x => x.id === target.workspaceId && x.path === target.path);
    if (!available) { if (p.profile) p.profile.available = false; return; }
    const sources: string[] = [], excerpts: string[] = [];
    for (const name of ["README.md", "GLOSSARY.md", "package.json"]) {
      let file;
      try {
        const root = await realpath(p.target.path), path = await realpath(join(root, name));
        const rel = relative(root, path);
        if (rel.startsWith("..") || isAbsolute(rel)) continue;
        file = await open(path, "r");
        if (!(await file.stat()).isFile()) continue;
        const buffer = Buffer.alloc(6000);
        const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
        let content = buffer.subarray(0, bytesRead).toString("utf8");
        if (name === "package.json") {
          const json = JSON.parse(content);
          content = JSON.stringify({ name: json.name, description: json.description });
        }
        sources.push(name); excerpts.push(`${name}:\n${content}`);
      } catch { /* An unreadable description is not a verified project fact. */ }
      finally { await file?.close(); }
    }
    if (w.s !== state || signal.aborted || !state.projects.includes(p)) return;
    const summary = `${p.name}\n目录：${p.target.path}\n${excerpts.join("\n").slice(0, 6000)}`;
    const fingerprint = hash([p.target, summary]);
    if (p.profile?.fingerprint !== fingerprint || !p.profile.available) {
      p.profile = { summary, sources, fingerprint, available: true, updatedAt: Date.now() };
      // A changed catalog can resolve previously ambiguous matches.
      for (const t of w.s.todos.filter(t => t.controllerId && t.state === "pending")) { delete t.routingCheckedAt; delete t.projectMatches; }
    }
    if (summarize && w.host.describeProject && p.profile && !p.profile.understanding &&
      !describing.has(p.profile) && Date.now() - (p.profile.attemptedAt ?? 0) > 300000 && sources.length) {
      const profile = p.profile;
      describing.add(profile);
      profile.attemptedAt = Date.now();
      try {
        const understanding = projectUnderstandingSchema.parse(await w.host.describeProject(p.assistant, summary, signal));
        if (signal.aborted || w.s !== state || p.profile !== profile || !profile.available || !w.s.projects.includes(p)) return;
        profile.understanding = understanding; delete profile.error;
        described?.();
      } catch (e) { profile.error = "项目职责提炼未完成，暂用有来源的项目说明；稍后重试"; } finally { describing.delete(profile); }
    }
  }, () => !signal.aborted && w.s === state);
  if (signal.aborted || w.s !== state) return;
  const ids = new Set(w.s.projects.map(p => p.id));
  for (const p of w.s.projects) if (p.controller) {
    const before = p.controller.memories.length;
    p.controller.memories = p.controller.memories.filter(m => !m.scope || m.scope === "user" || ids.has(m.scope));
    if (before !== p.controller.memories.length) {
      p.memory = JSON.stringify({ preferences: p.controller.preferences, memories: p.controller.memories }, null, 2);
      await writeFile(join(p.assistant.path, "MEMORY.md"), p.memory, {mode:0o600});
    }
    p.controller.rules = p.controller.rules.filter(r => ids.has(r.targetProjectId));
  }
  for (const t of w.s.todos) {
    if (t.recommendedProjectId && !ids.has(t.recommendedProjectId)) delete t.recommendedProjectId;
    t.projectMatches = t.projectMatches?.filter(m => ids.has(m.projectId));
    if (t.catalogReview) t.catalogReview.matches = t.catalogReview.matches.filter(m => ids.has(m.projectId));
  }
  await w.store.save();
}

export async function availableProjects(w: Workbench) {
  const opened = await w.localProjects();
  return w.s.projects.filter(p => !p.controller && p.target.kind === "local" &&
    opened.some(x => p.target.kind === "local" && x.id === p.target.workspaceId && x.path === p.target.path))
    .map(p => ({ id: p.id, name: p.name, description: p.profile?.understanding ? JSON.stringify(p.profile.understanding) : p.profile?.summary ?? p.name,
      sshLogin: sshEndpoint(p.sshLogin), sources: p.profile?.sources ?? [], chatIds: w.s.bindings.filter(b => b.projectId === p.id).map(b => b.chatId) }));
}

export function highMatch(t: Todo) {
  const ranked = [...(t.projectMatches ?? [])].sort((a, b) => b.score - a.score);
  const best = ranked[0];
  return best && best.score >= MATCH_THRESHOLD && best.score - (ranked[1]?.score ?? 0) >= MATCH_MARGIN - 1e-9 &&
    best.messageIds.length && best.messageIds.every(id => t.messageIds.includes(id)) ? best : undefined;
}

export const reportSchema = z.object({
  sourceClarification: z.object({context:z.string().trim().min(1).max(200),purpose:z.string().trim().min(1).max(200)}).strict().optional(),
  questionItems:z.array(z.object({id:z.string().min(1).max(100),text:z.string().min(1).max(500),sourceText:z.string().min(1).max(700).optional()}).strict()).max(8).optional(),
  status: z.enum(["ready", "needs_info", "completed"]),
  summary: z.string().trim().min(1).max(6000),
  questions: z.array(z.string().trim().min(1).max(500)).max(8),
  sourceQuestions: z.array(z.string().trim().min(1).max(500)).max(8).optional(),
  nextStep: z.string().trim().min(1).max(1000),
  evidence: z.array(z.string().trim().min(1).max(1000)).max(20),
  checks: z.array(z.object({ criterion: z.string().min(1), passed: z.boolean(), evidence: z.string().min(1) }).strict()).max(12),
}).strict();

export function readProgressionReport(raw: string, investigationCriteria?: readonly string[]) {
  const marker=raw.lastIndexOf("AMR_RESULT\n");
  if(marker<0)throw Error("执行结束但没有结构化验收结果，请查看执行对话");
  const value=JSON.parse(raw.slice(marker+11).trim());
  // At this external boundary, preserve every evidence item while accepting a list of citations.
  if(Array.isArray(value?.checks))for(const check of value.checks) {
    if(Array.isArray(check?.evidence) && check.evidence.length && check.evidence.every((e:unknown)=>typeof e==="string" && e.trim()))
      check.evidence=check.evidence.join("\n");
  }
  const report=reportSchema.parse(value);
  if(report.sourceQuestions)report.sourceQuestions=report.sourceQuestions.map(q=>
    report.questions.includes(q) ? q : report.questionItems?.find(item=>item.sourceText===q && report.questions.includes(item.text))?.text ?? q);
  if(report.status==="ready" && report.questions.length)report.status="needs_info";
  if (report.status === "needs_info" && !report.questions.length) {
    // An explicit empty list is a read-only investigation before criteria were
    // agreed. Undefined is an execution or an unscoped report, never a waiver.
    const pendingEvidence = report.evidence.length && investigationCriteria &&
      (investigationCriteria.length === 0 ? report.checks.length === 0 :
        report.checks.some(check => !check.passed) && report.checks.every(check => investigationCriteria.includes(check.criterion)));
    if (!pendingEvidence) throw Error("缺少具体澄清问题");
  }
  if(report.status!=="needs_info" && report.questions.length)throw Error("仍有未解决的问题");
  if(report.sourceQuestions?.some(q=>!report.questions.includes(q)) || report.sourceQuestions?.length && report.status!=="needs_info")
    throw Error("来源澄清必须是未解决问题的子集");
  // An omitted or empty optional mapping uses the stable IDs generated from question text.
  if (report.questions.length && !report.questionItems?.length) delete report.questionItems;
  const items=report.questionItems;
  // Only sourceQuestions selects recipients' questions. A suggested phrasing
  // on an owner-only question must neither queue a message nor discard the report.
  for (const item of items ?? []) if (!report.sourceQuestions?.includes(item.text)) delete item.sourceText;
  if(items && (new Set(items.map(q=>q.id)).size!==items.length || new Set(items.map(q=>q.text)).size!==items.length || items.length!==report.questions.length ||
    items.some(q=>!report.questions.includes(q.text)) ||
    report.sourceQuestions?.some(text=>!items.some(q=>q.text===text && q.sourceText))))throw Error("问题标识或来源引用无效");
  return report;
}

export function projectInputKey(contentKey: string, project: import("./types.js").WorkProject) {
  return hash([contentKey, project.id, project.profile?.fingerprint]);
}

export async function advanceTodo(w: Workbench, t: Todo): Promise<boolean> {
  if (t.feedbackOnly || t.pullRequest || awaitsAssessmentDecision(t,w.s.runs)) return true;
  const state = w.s, account = state.account, signal = w.controllerSignal;
  const p = w.controller.project, c = p?.controller;
  if (t.autoAdvance === false || !c || !c.enabled || c.autoProgress === "off" || w.s.paused) return false;
  const confirmed = t.confirmedProject?.id === t.projectId ? t.confirmedProject : undefined;
  const codeRule=t.autoAdvance===true && ["change","test"].includes(t.action) ? c.rules.find(r=>r.allowTools && matchesRule(r,t,w.s.messages)) : undefined;
  const match = confirmed ? { projectId: confirmed.id, score: 1, reason: "用户已确认项目关联", messageIds: t.messageIds } : highMatch(t) ?? (codeRule ? {projectId:codeRule.targetProjectId,score:1,reason:"已配置的精确派发规则",messageIds:t.requestMessageIds??t.messageIds} : undefined);
  if (!match) return false;
  if (t.projectId !== p!.id && t.projectId !== match.projectId && t.projectId !== t.progression?.autoProjectId) return false;
  const target = w.s.projects.find(p => p.id === match.projectId && !p.controller);
  if (!target || !(await availableProjects(w)).some(p => p.id === target.id)) return true;
  if (t.implementation && (!target.activity?.checkedRequestIds?.includes(t.id) || target.activity.unavailable.includes("pullRequests"))) return true;
  const contentKey = todoInputKey(t);
  const previous = incompleteDelivery(t,w.s.runs);
  const canResume = () => {
    const activity = target.activity;
    return previous && !previous.resumedFromRunId && incompleteDelivery(t,w.s.runs) === previous &&
      previous.progression?.contentKey === todoInputKey(t) && !t.progression?.evidencePending &&
      !t.needsClarification && !t.questions?.length && t.projectId === target.id &&
      (previous.reportRepair?.state === "failed" || !(previous.reportRepair?.result ?? previous.result)?.includes("AMR_RESULT\n")) &&
      activity?.absentRequestIds?.includes(t.id) && !activity.unavailable.includes("pullRequests") &&
      !activity.requests?.[t.id] && activity.checkedAt >= previous.createdAt && Date.now() - activity.checkedAt < 60000;
  };
  if (t.state === "failed" && !canResume()) return true;
  if(t.progression?.waitKey===contentKey)return true;
  const inputKey = projectInputKey(contentKey,target);
  const sameInput = t.progression?.inputKey === inputKey;
  if (!previous && sameInput && t.progression?.phase !== "ready") return true;
  const execute = !!previous || (sameInput && t.progression?.phase === "ready");
  const phase = execute ? "execute" : "investigate";
  const delegated = t.autoAdvance === undefined && (!t.requestAction || t.requestAction===t.action) || t.followupAction === t.action;
  const rule = c.rules.find(r => r.targetProjectId === target.id && r.allowTools && matchesRule(r, t, w.s.messages));
  if (phase === "execute" && !t.acceptance?.length) {
    t.needsClarification = true; t.questions = ["这项工作的具体完成条件是什么？"];
    t.progression!.phase = "waiting"; t.progression!.nextStep = "补充完成条件后继续";
    return true;
  }
  if (phase === "execute" && (t.needsClarification || (!delegated && !(t.autoAdvance === true && rule)))) {
    t.progression!.nextStep = t.needsClarification ? "回答剩余问题后继续" : "调查完成；请确认下一步并交给主控跟进";
    return true;
  }
  const active = w.s.runs.filter(r => ["queued", "running", "unknown"].includes(r.state));
  if (active.some(r => r.projectId === target.id) || w.workerWaits.occupied(p.id) >= c.maxWorkers) return true;
  await w.validateTarget(target.target);
  const executionKey = JSON.stringify([target.assistant, target.harness, target.target]);
  if (!await w.workerModels.ready(w.host,state,target,target.harness ?? "dsh",[t.id],signal)) return true;
  // Reserve capacity atomically; preparation and host I/O never hold this queue.
  const run = await w.serial(async () => {
    if (signal.aborted || w.s !== state || state.account !== account || w.controller.project !== p || w.s.paused || !c.enabled || c.autoProgress === "off" ||
      t.feedbackOnly || t.pullRequest || t.autoAdvance === false || (previous ? !canResume() : t.state !== "pending") || w.isTodoBlocked(t) || todoInputKey(t) !== contentKey ||
      !w.s.projects.includes(target) || (t.projectId !== p!.id && t.projectId !== target.id && t.projectId !== t.progression?.autoProjectId)) return;
    if (executionKey !== JSON.stringify([target.assistant, target.harness, target.target])) return;
    if (w.workerWaits.occupied(p!.id) >= c.maxWorkers) return;
    if (w.s.runs.some(r => ["queued", "running", "unknown"].includes(r.state) && r.projectId === target.id)) return;
    if (phase === "execute" && t.autoAdvance === true && t.followupAction !== t.action && !(rule && c.rules.includes(rule) && matchesRule(rule, t, w.s.messages))) return;
    const run: Run = { id: randomUUID(), todoIds: [t.id], target: structuredClone(target.target), projectId: target.id,
      harness: target.harness ?? "dsh",
      state: "queued", createdAt: Date.now(), requestId: randomUUID(),
      progression: { phase, inputKey, contentKey, score: match.score, reason: match.reason },
      ...(previous ? { resumedFromRunId:previous.id } : {}),
      ...(rule ? { dispatch: { controllerId: p!.id, rule: structuredClone(rule) } } : {}) };
    t.projectId = target.id; t.target = structuredClone(target.target); t.recommendedProjectId = target.id;
    t.state = "running"; t.runId = run.id;
    t.progression = { ...t.progression, phase: phase === "investigate" ? "investigating" : "executing", inputKey, autoProjectId: target.id };
    w.s.runs.unshift(run);
    await w.store.save();
    return run;
  });
  if (!run) return true;
  const current = () => {
    signal.throwIfAborted();
    if (w.s !== state || state.account !== account || w.controller.project !== p || w.s.paused || !c.enabled || c.autoProgress === "off" ||
      w.isTodoBlocked(t) || t.autoAdvance === false || todoInputKey(t) !== contentKey || !state.projects.includes(target) || t.runId !== run.id)
      throw Error("事项或账号状态已变化，调查启动已取消");
  };
    try {
      current();
      const handoff = await workerHandoff(w, t, target, phase, run.harness);

      if(phase==="execute" && ["change","test"].includes(t.action)) {
        run.delivery = previous?.delivery
          ? await w.delivery.resume(w.store.root,run.target,t,previous.id,previous.delivery)
          : await w.delivery.prepare(w.store.root,run.target,t,run.id);
        await w.store.save();
      }
      if (todoInputKey(t) !== contentKey || w.controller.project !== p || !c.enabled || ["off"].includes(c.autoProgress ?? "") ||
        !w.s.projects.includes(target)) throw new Error("事项或项目状态已变化，调查输入准备已取消");
      const prompt = handoff.prompt + (previous ? "\n\n接续同一任务分支。请核对已有改动、补齐实现与测试，并依据本次实测交回验收结果。" : "") + `\n\n## 交付要求\n事项类型：${t.action}。给出结论、对应证据和下一步；只列出最新回答后仍存在的具体缺口。` +
        "\n结果交回主控。未经确认不得上传体验版、提审或对外发布。";
      current();
      t.progression!.evidencePending=false;
      run.sessionId = await w.host.start(run.target, target.assistant, prompt + (run.delivery ? "\n\n## 代码交付\n当前目录是独立任务工作副本，任务分支："+run.delivery.branch+"。在此完成需求和本地验证。依赖缺失时准备本地依赖。禁止修改其他目录、切换分支、Git 提交/推送/合并或使用 gh/glab；提交、验证复核及合并请求创建由工作台执行。绝不直接修改或合入 develop/main/master。完成报告逐项列出实现与测试证据。" : ""), run.requestId, async id => {
        await w.serial(async () => {
          run.sessionId = id;
          if (w.s === state && state.account === account) await w.store.save();
          current();
        });
      }, false, phase === "investigate" || !run.delivery, contextComplexity(t.title + "\n" + t.detail, [t]), handoff.images,
        run.delivery?{path:run.delivery.path,branch:run.delivery.branch,evidenceFiles:handoff.evidenceFiles}:undefined, "amr-result", run.harness);
      run.state = "running";
    } catch (e) {
      run.state = run.sessionId ? "unknown" : "failed"; run.error = e instanceof Error ? e.message : "启动失败";
      t.state = "failed"; t.progression!.phase = "review";
    t.progression!.errorKind=run.state==="unknown"?"uncertain":"execution";
    }
    if (run.state === "unknown") w.queueControllerNotice(`attention:${run.id}:start`,
      attentionNotice({summary: `“${t.title}”的启动情况待核对。`, counterpart: t.senderName || t.senderId || "待确认",
        need: "确认调查或执行是否已启动。", reason: "启动请求已发出，尚未取得确定回执。",
        recommendation: ["先打开工作台的执行对话核对启动记录，避免重复派发。"], action: "请确认对话中是否已有本次启动记录。" }));
    w.recordControllerProgress(`run:${run.id}:start`, progressNotice(t.title,
      run.state === "running" ? phase === "investigate" ? "正在只读调查" : "正在执行与验证" : "启动未完成",
      `项目：${target.name}`, run.error));
    if (w.s === state && state.account === account) await w.serial(async () => { await w.store.save(); });
  return true;
}

export function finishProgression(w: Workbench, run: Run) {
  const t = w.s.todos.find(t => t.runId === run.id);
  if (!t || !run.progression || !t.progression) return;
  try {
    if (run.state !== "done") throw new Error(run.error ?? "执行状态不确定，请查看执行对话");
    if (run.progression.contentKey && run.progression.contentKey !== todoInputKey(t) || t.progression.evidencePending) {
      t.state="pending";t.progression.phase="review";t.progression.nextStep="调查期间收到补充，复核新证据后继续";return;
    }
    if (run.reportRepair?.state === "failed" && run.harness === "codex") throw Error(run.reportRepair.error ?? "验收提取失败");
    const report = readProgressionReport(run.reportRepair?.result ?? run.result ?? "",
      run.progression.phase === "investigate" && !run.delivery ? t.acceptance ?? [] : undefined);
    if (report.status === "completed" && (!t.acceptance?.length || !report.evidence.length ||
      !t.acceptance.every(a => report.checks.some(c => c.criterion === a && c.passed && c.evidence.trim())) ||
      report.checks.some(c => !c.passed) || (run.progression.phase === "investigate" && ["change", "test"].includes(t.action))))
      throw new Error("执行结束但验收证据不完整");
    if (report.status === "ready" && (run.progression.phase === "execute" || !report.evidence.length)) throw new Error("需要补充调查或验收证据");
    const questions=report.questionItems ?? report.questions.map(text=>({id:hash([t.id,text]).slice(0,16),text,sourceText:report.sourceQuestions?.includes(text)?text:undefined}));
    t.questionItems=questions;
    t.sourceQuestions = questions.filter(q=>q.sourceText).map(q=>q.text);
    t.sourceClarification = report.sourceClarification;
    t.questions = report.questions; t.needsClarification = report.status === "needs_info" && report.questions.length > 0;
    t.progression = { ...t.progression, phase: report.status === "completed" ? "verified" : report.status === "ready" ? "ready" : "waiting",
      summary: report.summary, evidence: report.evidence, nextStep: report.nextStep };
    t.progression.errorKind=undefined;t.progression.evidencePending=false;
    t.state = report.status === "completed" && !run.delivery ? "done" : "pending";
    if (awaitsAssessmentDecision(t,w.s.runs)) {
      t.state = "pending";
      t.progression.nextStep = "评估已验证，主控正在核对用户同意的实施范围";
    }
    if(run.delivery && report.status==="completed")t.progression.nextStep="代码已完成，正在复核验证并创建合并请求";
  } catch (e) {
    t.state = "failed"; t.progression.phase = "review";
    t.progression.errorKind=run.state==="done"?"report":run.state==="unknown"?"uncertain":"execution";
    t.progression.nextStep = e instanceof Error ? e.message : "结果需要核对";
    if (run.state === "done" && run.delivery?.state === "prepared") {
      t.progression.nextStep += run.resumedFromRunId
        ? "。接续对话仍缺验收结果，请在原任务分支核对剩余实现与测试并提交关联 MR。"
        : "。主控将核对关联 MR，符合原交办范围时复用工作副本接续实现。";
      if (run.resumedFromRunId) w.queueControllerNotice(`attention:${run.id}:report`,
        attentionNotice({summary:`“${t.title}”的接续对话仍缺验收结果。`,counterpart:t.senderName || t.senderId,
          need:"取得可核对的实现和本地测试结果。",reason:"接续会话已结束，平台尚未获得完整验收报告。",
          recommendation:[`打开任务分支 ${run.delivery.branch}，检查保留的改动和测试结果。`],
          action:"请核对剩余验收项并在该分支完成关联 MR。"}));
    }
  }
  if (run.state === "unknown") w.queueControllerNotice(`attention:${run.id}:unknown`,
    attentionNotice({summary: `“${t.title}”的执行结果待核对。`, counterpart: t.senderName || t.senderId || "待确认",
      need: "确认本轮任务的完成状态。", reason: "本轮执行未取得确定结果。",
      recommendation: ["核对工作台执行对话中的最后一条回执和验收结果，再决定是否补跑。"], action: "请确认本轮是否已完成，或还缺哪项结果。" }));
  if (t.state === "pending") queueSourceClarification(w, t, run);
  const status = { verified: "已验证", ready: "调查完成", waiting: "等待补充信息", review: "结果待核对" };
  w.recordControllerProgress(`run:${run.id}:progression`, progressNotice(t.title,
    status[t.progression.phase as keyof typeof status] ?? "本轮已结束", t.progression.summary,
    t.progression.nextStep ?? "查看执行记录", t.questions));
}
