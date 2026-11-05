import type { Workbench } from "./workbench.js";
import type { Todo, WorkProject } from "./types.js";
import { MergeRejected, submitProjectMerge, verifyProjectMerge } from "./merge-command.js";
import {
  canConfirmAgain,
  currentVerification,
  matchesMergeTarget,
  sameTarget,
  verifiedMerge,
  type MergeApproval,
  type MergeTarget,
  type MergeVerification,
} from "./merge-state.js";

export class ProjectMergeQueue {
  private active = new Map<string, Promise<void>>();
  constructor(
    private w: Workbench,
    private submit = submitProjectMerge,
    private verify = verifyProjectMerge,
  ) {}
  private eligible(t: Todo) {
    const w = this.w,
      controller = w.controller.project;
    return (
      !!w.s.account &&
      !w.controllerSignal.aborted &&
      !w.s.paused &&
      controller?.controller?.enabled &&
      controller.controller.autoProgress !== "off" &&
      t.controllerId === controller.id &&
      t.autoAdvance !== false &&
      !w.isTodoBlocked(t)
    );
  }

  async approve(id: string, requestId: string, target: MergeTarget) {
    const w = this.w;
    await w.serial(async () => {
      w.requireLogin();
      const t = w.s.todos.find((t) => t.id === id),
        owner = w.s.account!.username;
      if (!t) throw Error("待办不存在");
      const previous = t.mergeApprovals?.find((a) => a.id === requestId);
      if (previous) {
        if (previous.owner !== owner || !sameTarget(previous, target)) throw Error("合入确认编号已用于其他请求");
        return;
      }
      const project = w.s.projects.find(
        (p) => p.id === target.projectId && !p.controller && p.target.kind === "local",
      );
      if (
        !project ||
        !this.eligible(t) ||
        t.state !== "tracking" ||
        t.requestTracking?.state !== "open" ||
        !matchesMergeTarget(t, target)
      )
        throw Error("待办或 MR 已变化，请核对当前版本后再同意合入");
      const last = t.mergeApprovals?.at(-1);
      if (last && sameTarget(last, target) && ["queued", "sending", "sent"].includes(last.state)) return;
      if (!canConfirmAgain(t, project)) throw Error("正在核对先前的合入结果，请等待 MR 刷新");
      const approval: MergeApproval = { ...target, id: requestId, owner, approvedAt: Date.now(), state: "queued" };
      (t.mergeApprovals ??= []).push(approval);
      w.event(
        "execute",
        "目标项目收到合入命令",
        `${t.title} · ${target.branch} → ${target.targetBranch} · ${target.commit}`,
        project.id,
      );
      await w.store.save();
    });
    void this.tick().catch((e) => w.event("execute", "目标项目队列暂不可用", String(e)));
  }

  async retryVerification(id: string, commit: string) {
    const w = this.w;
    await w.serial(async () => {
      w.requireLogin();
      const t = w.s.todos.find((t) => t.id === id),
        v = t?.mergeVerification;
      if (
        !t ||
        !this.eligible(t) ||
        t.state !== "tracking" ||
        t.requestTracking?.state !== "merged" ||
        t.requestTracking.mergeCommit !== commit ||
        v?.state !== "failed" ||
        v.commit !== commit
      )
        throw Error("验证状态已变化，请刷新");
      v.state = "queued";
      v.attempts = 0;
      delete v.retryAt;
      await w.store.save();
    });
    void this.tick().catch((e) => w.event("execute", "目标项目队列暂不可用", String(e)));
  }

  // Long-running local tests are independent of message intake and the supervision timer.
  async tick() {
    const w = this.w;
    for (const t of w.s.todos) {
      const mr = t.requestTracking,
        project = w.s.projects.find((p) => p.id === t.projectId && !p.controller);
      if (
        !mr ||
        t.state !== "tracking" ||
        !this.eligible(t) ||
        project?.target.kind !== "local" ||
        this.active.has(project.id) ||
        w.s.runs.some((r) => r.projectId === project.id && ["queued", "running", "unknown"].includes(r.state))
      )
        continue;
      const approval = t.mergeApprovals?.at(-1),
        v = currentVerification(t);
      const needsCheck =
        mr.state === "merged" &&
        !!mr.mergeCommit &&
        (!v || (v.state === "queued" && (v.retryAt ?? 0) <= Date.now()));
      if (
        !(mr.state === "open" && approval?.state === "queued" && (approval.retryAt ?? 0) <= Date.now()) &&
        !needsCheck
      )
        continue;
      const job = this.process(t, project, needsCheck)
        .catch((e) => w.event("execute", "项目合入跟进待恢复", String(e), project.id))
        .finally(() => {
          this.active.delete(project.id);
        });
      this.active.set(project.id, job);
    }
    await Promise.all(this.active.values());
  }

  private async process(t: Todo, p: WorkProject, verify: boolean) {
    if (p.target.kind !== "local") return;
    const w = this.w,
      state = w.s,
      owner = state.account!.username,
      signal = w.controllerSignal,
      mr = t.requestTracking!,
      path = p.target.path;
    const target: MergeTarget = {
      projectId: p.id,
      url: mr.url,
      branch: mr.branch,
      targetBranch: mr.targetBranch,
      commit: mr.commit,
    };
    const attached = () =>
      w.s === state &&
      state.account?.username === owner &&
      state.todos.includes(t) &&
      state.projects.includes(p) &&
      p.target.kind === "local" &&
      p.target.path === path &&
      !signal.aborted;
    const current = () =>
      attached() && this.eligible(t) && t.state === "tracking" && matchesMergeTarget(t, target);
    if (!verify) {
      const a = t.mergeApprovals!.at(-1)!;
      try {
        a.attempts = (a.attempts ?? 0) + 1;
        delete a.retryAt;
        if (!current() || a.owner !== owner || !matchesMergeTarget(t, a))
          throw new MergeRejected("获批的 MR 版本已变化，请重新审查");
        await w.validateTarget(p.target);
        const outcome = await this.submit(
          path,
          a,
          async () => {
            if (!current() || a !== t.mergeApprovals?.at(-1) || t.requestTracking?.state !== "open")
              throw new MergeRejected("合入命令已失效");
            a.state = "sending";
            await w.store.save();
            if (!current()) throw new MergeRejected("合入前项目或跟进状态已变化");
          },
          signal,
        );
        a.state = "sent";
        a.detail = outcome === "merged" ? "平台已合入，正在核对合入提交" : "已提交合入命令，等待托管平台回执";
      } catch (e) {
        if (a.state === "queued" && !(e instanceof MergeRejected) && (a.attempts ?? 0) < 3) {
          a.retryAt = Date.now() + (a.attempts === 1 ? 30_000 : 120_000);
          a.detail = "合入命令尚待发送，正在重试目标项目连接";
        } else {
          a.state = a.state === "sending" && !(e instanceof MergeRejected) ? "uncertain" : "rejected";
          a.detail =
            e instanceof MergeRejected
              ? e.message
              : a.state === "uncertain"
                ? "合入响应中断，正在只读核对结果"
                : "无法核对目标项目或 MR，请检查项目连接及权限";
        }
      }
      if (attached()) {
        if (p.activity) p.activity.checkedAt = 0;
        w.event("execute", "项目合入命令已处理", a.detail, p.id);
        await w.store.save();
      }
      return;
    }

    const commit = mr.mergeCommit!;
    const v: MergeVerification = {
      projectId: p.id,
      url: mr.url,
      targetBranch: mr.targetBranch,
      commit,
      startedAt: Date.now(),
      attempts: (currentVerification(t)?.attempts ?? 0) + 1,
      state: "running",
      checks: [],
    };
    t.mergeVerification = v;
    await w.store.save();
    const valid = () =>
      current() &&
      t.mergeVerification === v &&
      t.requestTracking?.state === "merged" &&
      t.requestTracking.mergeCommit === commit;
    try {
      if (!valid()) throw Error("验证输入已变化");
      await w.validateTarget(p.target);
      await this.verify(path, target, commit, w.store.root, signal, async (label, passed) => {
        if (!valid()) throw Error("验证输入已变化");
        v.checks.push({ label, passed });
        await w.store.save();
      });
      if (!valid() || !v.checks.length || v.checks.some((c) => !c.passed)) throw Error("缺少合入后的验证凭据");
      v.state = "passed";
      v.finishedAt = Date.now();
      if (verifiedMerge(t)) {
        t.state = "done";
        if (t.progression) t.progression.nextStep = "已合入并通过目标项目的本地验证";
        w.event("execute", "合入版本验证通过", t.title + " · " + commit, p.id);
      }
    } catch (e) {
      v.state = valid() ? "failed" : "queued";
      v.finishedAt = Date.now();
      v.detail =
        e instanceof Error && e.message.startsWith("验证未通过：")
          ? e.message
          : "无法验证合入版本，请核对目标分支、项目依赖及本地验证入口";
      if (v.state === "failed" && !v.checks.some((c) => !c.passed) && v.attempts < 3) {
        v.state = "queued";
        v.retryAt = Date.now() + (v.attempts === 1 ? 30_000 : 120_000);
        v.detail = "暂时无法核对合入版本，将自动重试";
      }
      if (attached() && v.state === "failed")
        w.event("execute", "合入版本验证未通过", t.title + " · " + v.detail, p.id);
    }
    if (attached()) await w.store.save();
  }
}
