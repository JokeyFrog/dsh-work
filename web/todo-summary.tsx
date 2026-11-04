import type { ReactNode } from "react";
import type { Message, Todo } from "../src/types.js";
import { DAY, todoSourceTime } from "./todo-time.js";

const date = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

export function TodoSummary({ todo, messages, children }: { todo: Todo; messages: Message[]; children?: ReactNode }) {
  const sourceTime = todoSourceTime(todo, messages);
  const old = sourceTime !== undefined && Date.now() - sourceTime > 7 * DAY;
  return <summary className="todo-summary">
    <span className="todo-caption">
      <strong>{todo.title}</strong>
    </span>
    {children && <span className="todo-row-meta">{children}</span>}
    {sourceTime === undefined ? <span className="todo-time">来源时间未知</span> :
      <time className={"todo-time" + (old ? " todo-time-old" : "")} dateTime={new Date(sourceTime).toISOString()} title="关联对话消息中最早的时间">事项时间 {date.format(sourceTime)}{old && " · 超过一周"}</time>}
  </summary>;
}
