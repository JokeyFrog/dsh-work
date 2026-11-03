import type { ReactNode } from "react";
import type { Todo } from "../src/types.js";

const states = { pending: "待确认", running: "执行中", done: "已完成", failed: "需处理", dismissed: "已忽略" };
const created = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

export function TodoSummary({ todo, children }: { todo: Todo; children?: ReactNode }) {
  return <summary className="todo-summary">
    <span className="todo-caption">
      <strong>{todo.title}</strong>
      <span className={"badge " + (todo.state === "pending" ? "amber" : todo.state === "done" ? "green" : "")}>{states[todo.state]}</span>
      {children && <span className="muted">{children}</span>}
    </span>
    <time dateTime={new Date(todo.createdAt).toISOString()}>创建于 {created.format(todo.createdAt)}</time>
  </summary>;
}
