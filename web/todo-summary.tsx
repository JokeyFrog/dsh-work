import { DAY } from "./todo-time.js";
import type { todoStatus } from "./todo-status.js";

const date = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

export function TodoSummary({ title, status, showReason, showDelegation, source, sourceTime }: {
  title: string;
  status: ReturnType<typeof todoStatus>;
  showReason: boolean;
  showDelegation: boolean;
  source: string;
  sourceTime: number | undefined;
}) {
  const old = sourceTime !== undefined && Date.now() - sourceTime > 7 * DAY;
  return <summary className="todo-summary">
    <span className="todo-caption"><strong>{title}</strong></span>
    <span className="todo-condition">
      <span className={"todo-readiness " + status.tone} title={status.reason}>{status.label}</span>
      {showReason && <span>{status.reason}</span>}
    </span>
    <span className="todo-row-meta">
      <span>{status.ownership}</span>
      {showDelegation && <span>{status.delegation}</span>}
      <span>{source}</span>
      {sourceTime === undefined ? <span>来源时间未知</span> :
        <time className={old ? "todo-time todo-time-old" : "todo-time"} dateTime={new Date(sourceTime).toISOString()} title="关联对话消息中最早的时间">
          事项时间 {date.format(sourceTime)}{old && " · 超过一周"}
        </time>}
    </span>
  </summary>;
}
