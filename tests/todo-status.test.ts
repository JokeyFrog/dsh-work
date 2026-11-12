import test from "node:test";
import assert from "node:assert/strict";
import { todoStatus, ownerAction } from "../web/todo-status.js";
import { highMatch } from "../src/controller-progression.js";
import { emptyState } from "../src/store.js";
import { workProgress } from "../src/work-progress.js";
import type { Todo, WorkProject } from "../src/types.js";
import type { Snapshot } from "../web/ui.js";

function fixture() {
  const project: WorkProject = { id: "worker", name: "设备回归", target: { kind: "local", name: "设备回归", workspaceId: "workspace", path: "/fixture" },
    assistant: { name: "助理", provider: "fixture", model: "fixture", path: "/fixture", workspaceId: "workspace" },
    policies: [], botMessages: [], memory: "", createdAt: 1,
    profile: { available: true, summary: "设备接入", sources: [], fingerprint: "fixture", updatedAt: 1 } };
  const controller: WorkProject = { ...project, id: "controller", controller: { enabled: true, since: 0, intervalSeconds: 60, maxWorkers: 1, preferences: "", phase: "idle", rules: [], memories: [] } };
  const t: Todo = { id: "todo", title: "核对设备", detail: "设备测试", projectId: "worker", controllerId: "controller", action: "test", chatId: "group", senderId: "sender", senderName: "来源", target: project.target, messageIds: ["message"], state: "pending", createdAt: 1 };
  const state = emptyState();
  const s: Snapshot = { ...state, projects: [project, controller], todos: [t], controllerActivities: [], workProgress: workProgress(state), hostAvailable: true, cloudConnected: false, botAuthenticated: true, mode: "fixture", arch: "test", downloads: [] };
  return { t, s, project, controller };
}

test("todo row distinguishes current blockers from handoff and an already running worker", () => {
  const { t, s, controller, project } = fixture();
  assert.equal(todoStatus(t, s).label, "待主控推进");
  t.autoAdvance = true; t.followupAction = t.action;
  assert.equal(todoStatus(t, s).label, "待主控推进");
  t.followupAction = "investigate";
  assert.equal(todoStatus(t, s).label, "需确认新步骤");
  t.followupAction = t.action;
  t.questions = ["设备型号？"];
  assert.equal(todoStatus(t, s).label, "待补充信息");
  t.questions = [];
  project.profile!.available = false;
  assert.equal(todoStatus(t, s).label, "项目已关闭");
  project.profile!.available = true;
  s.runs = [{ id: "other", todoIds: [], projectId: project.id, state: "unknown", target: project.target, createdAt: 1, requestId: "other" }];
  assert.equal(todoStatus(t, s).label, "等待项目空闲");
  s.runs[0]!.projectId = "elsewhere"; s.runs[0]!.todoIds = [t.id];
  assert.equal(todoStatus(t, s).label, "等待执行名额");
  s.runs = [];
  s.blockedChatIds = [t.chatId];
  assert.equal(todoStatus(t, s).label, "来源群已屏蔽");
  s.blockedChatIds = []; s.paused = true;
  assert.equal(todoStatus(t, s).label, "工作台已暂停");
  t.state = "running"; t.autoAdvance = false;
  assert.equal(todoStatus(t, s).label, "执行中");
  assert.match(todoStatus(t, s).reason, /已启动任务继续运行/);
  t.state = "pending"; s.paused = false; controller.controller!.enabled = false;
  assert.equal(todoStatus(t, s).label, "主控已停用");
  s.projects = [project];
  assert.equal(todoStatus(t, s).label, "主控未配置");
});

test("recommendations never appear as associated projects; readiness uses the server's match boundaries", () => {
  for (const [score, runnerUp, ids] of [[.9, .75, ["message"]], [.899, .6, ["message"]], [.96, .82, ["message"]], [.99, .2, ["missing"]], [.95, .2, []]] as const) {
    const { t, s } = fixture();
    t.projectId = "controller";
    t.projectMatches = [{ projectId: "worker", score, reason: "设备职责", messageIds: [...ids] }, { projectId: "second", score: runnerUp, reason: "其他", messageIds: ["message"] }];
    const status = todoStatus(t, s);
    assert.equal(status.ownership, "推荐：设备回归");
    assert.equal(status.label, highMatch(t) ? "待主控推进" : "待确认项目");
  }
});

test("unknown availability and stale automatic association cannot claim readiness", () => {
  const { t, s, project } = fixture();
  delete project.profile;
  assert.equal(todoStatus(t, s).label, "待检查项目");
  project.profile = { available: true, summary: "", sources: [], fingerprint: "", updatedAt: 1 };
  t.progression = { phase: "ready", inputKey: "old", autoProjectId: project.id };
  assert.equal(todoStatus(t, s).label, "待补充完成条件");
  t.acceptance = ["设备测试通过"];
  assert.equal(todoStatus(t, s).label, "待确认项目");
  t.confirmedProject = { id: project.id, action: t.action };
  assert.equal(todoStatus(t, s).label, "待主控推进");
  t.state = "failed";
  assert.equal(todoStatus(t, s).label, "需核对结果");
});

test("owner action requires an explicit review decision or a verified open MR", () => {
  const {t,s} = fixture();
  t.questions = ["是否支持五位仓位？"];
  assert.equal(todoStatus(t,s).needsOwnerAction,false);
  t.sourceQuestions = [...t.questions];
  assert.equal(todoStatus(t,s).needsOwnerAction,false);
  t.sourceQuestions = []; t.questions = []; t.autoAdvance = true; t.followupAction = "change";
  assert.equal(todoStatus(t,s).needsOwnerAction,false);
  t.followupAction = t.action; t.state = "failed";
  assert.equal(todoStatus(t,s).needsOwnerAction,false);
  t.review = {summary:"已核对",nextStep:"请本人决定",needsAttention:true,checkedAt:10,nextCheckAt:20,eventId:"decision",
    ownerAttention:{summary:"验收待确认",counterpart:"同事",reason:"本人决定验收环境",action:"请确认验收环境"}};
  assert.equal(todoStatus(t,s).needsOwnerAction,true);
  t.state = "running";
  assert.equal(todoStatus(t,s).needsOwnerAction,false);
  t.state = "tracking";
  t.pullRequest = {url:"https://example.test/mr/1",branch:"codex/work-test",commit:"a".repeat(40),targetBranch:"develop"};
  assert.equal(todoStatus(t,s).needsOwnerAction,false, "未核实状态的旧 MR 不是当前本人决策");
  t.requestTracking = {...t.pullRequest,state:"open",deployments:[]};
  assert.equal(todoStatus(t,s).needsOwnerAction,true);
  for (const state of ["done","closed","dismissed"] as const) {
    t.state = state;
    assert.equal(todoStatus(t,s).needsOwnerAction,false);
  }
});

test("merged default preserves explicit review decisions and excludes passive retest feedback", () => {
  const {t,s} = fixture();
  t.progression = {phase:"waiting",inputKey:"fixture",nextStep:"等待来源复测"};
  assert.equal(todoStatus(t,s).needsOwnerAction,false);
  t.review = {summary:"已核对",nextStep:"等本人决定",needsAttention:true,checkedAt:10,nextCheckAt:20,eventId:"event",
    ownerAttention:{summary:"验收环境待确认。",counterpart:"张工",reason:"两个环境版本不同。",action:"请确认验收环境。"}};
  assert.equal(todoStatus(t,s).needsOwnerAction,true);
  t.answers = [{id:"answer",at:11,text:"使用测试环境",questions:[]}];
  assert.equal(todoStatus(t,s).needsOwnerAction,false);
  t.answers = []; t.feedbackOnly = true;
  t.questions = ["请确认环境？"];
  assert.equal(todoStatus(t,s).needsOwnerAction,false);
});


test("unreviewed clarification and routing backlog do not become owner actions", () => {
  const {t,s,controller} = fixture();
  t.questions = ["请补充设备信息"];
  t.needsClarification = true;
  assert.equal(ownerAction(t), undefined);
  assert.equal(todoStatus(t,s).needsOwnerAction, false, "缺少上下文不等于需要本人回答");
  t.questions = []; t.needsClarification = false; t.projectId = controller.id;
  assert.equal(todoStatus(t,s).needsOwnerAction, false, "主控尚未确认项目不能自动转交本人");
  t.review = {summary:"已复核",nextStep:"需要本人确认",needsAttention:true,checkedAt:10,nextCheckAt:20,eventId:"owner",
    ownerAttention:{summary:"需确认验收环境",counterpart:"同事",reason:"只有本人能决定",action:"请选择验收环境"}};
  assert.equal(todoStatus(t,s).needsOwnerAction, true);
  t.answers = [{id:"answer",at:11,text:"测试环境",questions:[]}];
  assert.equal(todoStatus(t,s).needsOwnerAction, false, "已回答后从本人动作中移除");
});

test("tracking cards distinguish merge queue, live session and verification even when followup is paused", () => {
  const { t, s } = fixture();
  const mr = { url: "https://fixture.test/mr/1", branch: "feature", targetBranch: "develop", commit: "a".repeat(40), state: "open" as const, deployments: [] };
  t.state = "tracking"; t.pullRequest = mr; t.requestTracking = mr;
  t.mergeApprovals = [{ ...mr, projectId: t.projectId!, id: "approval", owner: "fixture", approvedAt: 1, state: "queued" }];
  assert.equal(todoStatus(t, s).label, "合入排队中");
  const approval = t.mergeApprovals[0]!;
  approval.state = "sending";
  assert.equal(todoStatus(t, s).label, "启动合入对话中");
  approval.state = "sent"; approval.sessionId = "session"; approval.sessionState = "running";
  t.autoAdvance = false;
  assert.equal(todoStatus(t, s).label, "合入执行中");
  assert.match(todoStatus(t, s).reason, /后续跟进已暂停/);
  approval.commit = "old-version";
  assert.equal(todoStatus(t, s).needsOwnerAction, false);
  assert.equal(todoStatus(t, s).label, "合入执行中");
  approval.sessionState = "done"; approval.state = "uncertain";
  assert.equal(todoStatus(t, s).label, "跟进已暂停");
  t.autoAdvance = true; approval.commit = mr.commit;
  assert.equal(todoStatus(t, s).label, "合入结果待核对");
  t.requestTracking = { ...mr, state: "merged", mergeCommit: "b".repeat(40) };
  t.mergeVerification = { projectId: t.projectId!, url: mr.url, targetBranch: mr.targetBranch, commit: "b".repeat(40), startedAt: 1, attempts: 1, checks: [], state: "running" };
  t.autoAdvance = false;
  assert.equal(todoStatus(t, s).label, "合入验证中");
  t.autoAdvance = true; t.mergeVerification.state = "failed";
  assert.equal(todoStatus(t, s).label, "合入验证未通过");
  assert.equal(todoStatus(t, s).needsOwnerAction, false, "合入异常不绕过 develop 的明确本人动作判据");
});

test("code delivery waits for review and actual merge validation before presenting completion", () => {
  const { t, s } = fixture();
  const request = { url: "https://fixture.test/team/project/-/merge_requests/1", branch: "codex/work-test", targetBranch: "develop", commit: "a".repeat(40) };
  t.state = "tracking"; t.pullRequest = request;
  assert.equal(todoStatus(t, s).label, "MR 状态待核对");
  assert.equal(todoStatus(t, s).needsOwnerAction, false);
  t.requestTracking = { ...request, state: "open", deployments: [] };
  assert.equal(todoStatus(t, s).label, "待审查");
  assert.match(todoStatus(t, s).reason, /MR.*develop/);
  assert.equal(todoStatus(t, s).needsOwnerAction, true);
  t.requestTracking.state = "merged";
  assert.equal(todoStatus(t, s).label, "待核对合入提交");
  t.requestTracking.mergeCommit = "b".repeat(40);
  assert.equal(todoStatus(t, s).label, "待合入验证");
  t.mergeVerification = { projectId: t.projectId!, url: request.url, targetBranch: "develop", commit: "b".repeat(40), startedAt: 1, attempts: 1, checks: [], state: "queued" };
  assert.equal(todoStatus(t, s).label, "待合入验证");
  t.mergeVerification.state = "running";
  assert.equal(todoStatus(t, s).label, "合入验证中");
  t.mergeVerification.state = "passed"; t.state = "done";
  assert.equal(todoStatus(t, s).label, "合入验证待核对", "空验证记录不能展示事项完成");
  t.mergeVerification.checks = [{ label: "pnpm test", passed: true }];
  assert.equal(todoStatus(t, s).label, "合入验证通过");
  t.mergeVerification.commit = "old";
  assert.equal(todoStatus(t, s).label, "待合入验证", "旧版本的验证不能证明当前合入版本通过");
});
