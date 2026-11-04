import type { Snapshot } from "./ui.js";

const number = new Intl.NumberFormat("zh-CN");
const time = new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

export function WorkOverview({ s }: { s: Snapshot }) {
  const p = s.workProgress;
  const controller = s.projects.find(project => project.controller)?.controller;
  const syncState = s.paused ? "同步已暂停" : s.syncStatus === "error" ? "同步异常" : s.syncStatus === "syncing" ? "正在同步" : "同步就绪";
  const retrying = controller?.enabled && !s.paused;
  const triageState = p.processingMessages ? "正在整理" : controller?.phase === "running" ? "整理收尾" : s.paused ? "整理已暂停" : controller?.phase === "error" ? retrying ? "等待自动重试" : "整理未完成" : controller && !controller.enabled ? "自动整理已关闭" : p.waitingMessages ? "等待下一批" : "暂无积压";
  const metrics = [
    ["已同步消息", p.totalMessages, "当前本地保留的消息总数，包含历史补扫；并非账号全部历史。"],
    ["本轮新增", p.syncAdded, "本轮同步新入库的消息；空轮次归零，失败时保留已入库数量。"],
    ["正在整理", p.processingMessages, "当前实际提交给助理处理的消息。"],
    ["等待整理", p.waitingMessages, "符合当前整理范围、尚未处理的消息；不含正在整理的批次。"],
    ["待确认任务", p.pendingTodos, "等待确认、关联项目或派发的待办。"],
    ["执行中任务", p.runningTodos, "已派发、尚未完成的待办任务。"],
  ] as const;
  const popoverNotes: { [stageTitle: string]: string[] } = {};
  if (s.syncStatus === "error") {
    popoverNotes["消息同步"] = [s.lastError || "同步异常，请检查网络或登录状态。"];
  }
  if (controller?.phase === "running") {
    popoverNotes["助理整理"] = [
      `本轮整理中${controller.lastStartedAt ? ` · 已用 ${Math.max(0, Math.floor((Date.now() - controller.lastStartedAt) / 60000))} 分钟` : ""}；单次请求最多等待 20 分钟，处理中不会重复触发。`,
    ];
  } else if (controller?.error || controller?.noticeError) {
    const list: string[] = [];
    if (controller?.error) {
      list.push(`本轮整理未完成：${controller.error}。${retrying ? `将按 ${controller.intervalSeconds} 秒间隔自动重试。` : "恢复自动整理后继续。"}`);
    }
    if (controller?.noticeError) {
      list.push("整理结果已保存，进展通知未送达；可在待办事项中查看。");
    }
    popoverNotes["助理整理"] = list;
  }
  const stages = [
    { title: "消息同步", detail: syncState, active: !s.paused && s.syncStatus === "syncing", error: s.syncStatus === "error", popoverText: popoverNotes["消息同步"]?.join("\n") },
    { title: "助理整理", detail: triageState, active: p.processingMessages > 0, error: controller?.phase === "error", popoverText: popoverNotes["助理整理"]?.join("\n") },
    { title: "用户确认", detail: `${number.format(p.pendingTodos)} 项待确认`, active: false },
    { title: "项目执行", detail: `${number.format(p.runningTodos)} 项执行中`, active: p.runningTodos > 0 },
    { title: "反馈会话", detail: `${number.format(p.draftReplies)} 条待发送`, active: false },
  ];
  return <section className="work-overview" aria-label="当前工作概览">
    <div className="work-overview-heading">
      <h2>工作概览</h2>
      <div className="work-overview-status" role="status">
        <span className={"badge " + (s.syncStatus === "error" ? "amber" : "")}>{syncState}</span>
        <span>{s.lastSync ? `最近同步 ${time.format(s.lastSync)}` : "尚未完成同步"}</span>
        {p.failedTodos > 0 && <span className="work-attention">{p.failedTodos} 项任务需处理</span>}
      </div>
    </div>
    <dl className="work-metrics">
      {metrics.map(([label, value, hint]) => <div key={label} title={hint}>
        <dt>{label}</dt><dd>{value === undefined ? "—" : number.format(value)}</dd>
      </div>)}
    </dl>
    <ol className="work-stages" aria-label="消息处理流程">
      {stages.map(stage => <li key={stage.title} className={"work-stage" + (stage.active ? " active" : "") + (stage.error ? " has-error" : "")}>
        <div className="pixel-agent-wrapper" tabIndex={stage.popoverText ? 0 : undefined} aria-label={stage.popoverText ? `${stage.title}提示` : undefined}>
          <span className="pixel-agent" aria-hidden="true"><i /><i /><span /></span>
          {stage.popoverText && <div className="pixel-agent-popover" role="tooltip">
            <span className="popover-arrow" aria-hidden="true" />
            <div className="popover-content">{stage.popoverText}</div>
          </div>}
        </div>
        <span><b>{stage.title}</b><small>{stage.detail}</small></span>
      </li>)}
    </ol>
    {s.coverage?.includes("未确认") && <p className="work-overview-note">{s.coverage}</p>}
  </section>;
}
