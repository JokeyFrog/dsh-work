import type { ThreadStatus } from "./codex-protocol.generated.js";

export const childStatusNames: Record<string, string> = {
  idle: "空闲", offline: "已断开", pendingInit: "准备中", running: "进行中", inProgress: "进行中",
  waiting: "等待模型服务", waitingOnApproval: "等待审批", waitingOnUserInput: "等待用户回答",
  completed: "已完成", failed: "失败", errored: "失败", interrupted: "已中断", shutdown: "已关闭",
  notFound: "未找到", stopping: "正在停止", killed: "已停止",
};
export function childIsActive(status: string) {
  return ["pendingInit", "running", "inProgress", "waiting", "waitingOnApproval", "waitingOnUserInput"].includes(status);
}
function threadChildStatus(previous: string, status: ThreadStatus | undefined): string {
  switch (status?.type) {
    case "active":
      if (status.activeFlags?.includes("waitingOnApproval")) return "waitingOnApproval";
      if (status.activeFlags?.includes("waitingOnUserInput")) return "waitingOnUserInput";
      return previous === "waiting" ? previous : "running";
    case "idle": return childIsActive(previous) ? "idle" : previous;
    case "systemError": return "errored";
    case "notLoaded": return childIsActive(previous) ? "offline" : previous;
    default: return previous;
  }
}

/** Resolve the same native lifecycle event for the transcript and the session header. */
export function childEventStatus(previous: string, event: {method: string; params?: any}): string {
  const p = event.params ?? {};
  switch (event.method) {
    case "thread/started": return threadChildStatus(previous, p.thread?.status);
    case "thread/status/changed": return threadChildStatus(previous, p.status);
    case "thread/closed": return "shutdown";
    case "amr/child-offline": return childIsActive(previous) ? "offline" : previous;
    case "turn/started": return "running";
    case "turn/completed": return p.turn?.status ?? "completed";
    case "amr/retry503": return p.waiting ? "waiting" : "running";
    case "error": return p.willRetry ? previous : "errored";
    default: return previous;
  }
}
