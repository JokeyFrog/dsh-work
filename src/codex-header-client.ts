import type { ThreadGoalStatus } from "./codex-protocol.generated.js";
import { childIsActive, childStatusNames as statusNames } from "./codex-child-status.js";
import type { HeaderChild } from "./codex-header.js";
import type { TerminalRow } from "./codex-terminals.js";
import { cliStatusStyle } from "./cli-chat-style.js";
import type { CliTodo } from "./cli-todos.js";

type Api = (path: string, body: object) => Promise<any>;
const emptyChildren: HeaderChild[] = [];
const emptyRows: TerminalRow[] = [];
/** Adapt only the two native header seats. Their menus, focus, output viewer and stop confirmation stay native. */
export function codexHeaderAction(React: any, Native: any, id: string, api?: Api) {
  const h = React.createElement;
  if (id === "subagent-catalog") return function CodexCatalog(props: any) {
    const codex: HeaderChild[] = props.useProjection("amrCodexHeader")?.children ?? emptyChildren;
    const children: HeaderChild[] = React.useMemo(() => [
      ...codex.map(c => ({ ...c, id: "codex:" + c.id })),
    ], [codex]);
    const sessions = props.useSessions((s: any) => s);
    const status = props.useSessionStatus((s: any) => s);
    const merged = React.useMemo(() => {
      if (!children?.length) return;
      const parent = sessions.projectionsBySession[props.sessionId];
      const values = parent?.values ?? {};
      const entries = children.map(child => ({
        id: child.id, mode: "external", createdAt: child.createdAt, label: child.name,
        name: statusNames[child.status] ?? child.status,
      }));
      const statuses = new Map(status);
      for (const child of children) statuses.set(child.id, { running: childIsActive(child.status) });
      const snapshot = { ...parent, state: parent?.state ?? "ready", values: { ...values, subagentCatalog: [...(values.subagentCatalog ?? []), ...entries] } };
      return { statuses, sessions: { ...sessions, projectionsBySession: { ...sessions.projectionsBySession, [props.sessionId]: snapshot } } };
    }, [children, sessions, status, props.sessionId]);
    return h(Native, { ...props, useSessions: (select: any) => select(merged?.sessions ?? sessions),
      useSessionStatus: (select: any) => select(merged?.statuses ?? status),
      renderSlot: (slot: string, ...args: any[]) => {
        const original = props.renderSlot(slot, ...args);
        if (!children?.length || slot !== "conversation.session.header.actions.subagent.footer") return original;
        return h(React.Fragment, null, ...children.map(child =>
          h("details", { key: child.id, style: { ...cliStatusStyle, color: "var(--dsw-alias-label-secondary)", padding: "4px 12px" } },
            h("summary", { style: { cursor: "pointer" } }, child.name + " · 执行详情"),
            h("dl", { style: { whiteSpace: "pre-wrap", margin: "8px 0", maxHeight: 300, overflow: "auto" } },
              ...[["状态", statusNames[child.status] ?? child.status], ["任务", child.task], ["最近活动", child.activity], ["结果", child.result]]
                .filter(([, value]) => value).map(([label, value]) => h("div", { key: label }, h("dt", null, label), h("dd", { style: { margin: "2px 0 8px" } }, value)))))),
          original);
      } });
  };
  if (id !== "job-list" || !api) return Native;
  function Jobs(props: any) {
    const revision = props.useProjection("amrCodexHeader")?.terminalRevision;
    const native = props.useJobs((state: any) => state);
    const [rows, setRows] = React.useState(emptyRows);
    const [observedId, setObservedId] = React.useState(undefined as string | undefined);
    const [refresh, setRefresh] = React.useState(0);
    React.useEffect(() => {
      if (!revision) { setRows(emptyRows); return; }
      let mounted = true, timer: ReturnType<typeof setTimeout>;
      const read = async () => {
        try {
          const result = await api!("codex-runtime/terminals", { sessionId: props.sessionId, observedId: observedId?.startsWith("codex:") ? observedId : undefined });
          if (!mounted) return;
          setRows(result.rows);
          if (result.watching) timer = setTimeout(read, 1000);
        } catch (error) {
          if ([401, 403, 404].includes((error as { status?: number }).status ?? 0)) { if (mounted) setRows(emptyRows); return; }
          if (mounted) timer = setTimeout(read, 5000);
        }
      };
      void read();
      return () => { mounted = false; clearTimeout(timer); };
    }, [revision, props.sessionId, refresh, observedId]);
    const merged = React.useMemo(() => {
      const observed = { ...native.observed };
      const jobs = rows.map((row: TerminalRow) => {
        const location = [row.cwd, row.pid != null && "PID " + row.pid,
          row.cpuPercent != null && "CPU " + row.cpuPercent.toFixed(1) + "%",
          row.rssKb != null && "内存 " + (row.rssKb / 1024).toFixed(1) + " MiB"].filter(Boolean).join(" · ");
        observed[row.id] = { jobId: row.id, text: row.text, gapBefore: row.gap, streaming: row.finishedAt === undefined };
        return { id: row.id, owner: props.sessionId, kind: "Codex CLI", label: row.command, startedAt: row.startedAt,
          finishedAt: row.finishedAt, status: row.status, progress: row.finishedAt === undefined ? location : undefined,
          detail: row.exitCode != null ? "退出码 " + row.exitCode : undefined, output: { total: row.outputLength, earliest: 0 } };
      });
      return { ...native, rows: { ...native.rows, [props.sessionId]: [...(native.rows[props.sessionId] ?? []), ...jobs] }, observed };
    }, [rows, native, props.sessionId]);
    const observe = React.useCallback((session: string, key: string) => {
      if (!key.startsWith("codex:")) return props.observe(session, key);
      setObservedId(key);
      return () => setObservedId((previous?: string) => previous === key ? undefined : previous);
    }, [props.observe]);
    const killJob = async (sessionId: string, key: string) => {
      if (!key.startsWith("codex:")) return props.killJob(sessionId, key);
      const result = await api!("codex-runtime/stop-terminal", { sessionId, id: key });
      setRefresh((value: number) => value + 1);
      return result.stopped;
    };
    return h(Native, { ...props, useJobs: (select: any) => select(merged), observe, killJob });
  }
  return (props: any) => h(Jobs, { ...props, key: props.sessionId });
}

const goalLabels = { active: "进行中", paused: "已暂停", blocked: "受阻", usageLimited: "已达用量上限", budgetLimited: "已达预算上限", complete: "已完成" } satisfies Record<ThreadGoalStatus, string>;

export function cliTodoDock(React: any, Native: any) {
  return function TodoDock(props: any) {
    const external = props.useProjection("amrCliTodos");
    const goal = external?.goal;
    const closedPlan: CliTodo[] | null = external?.closedPlan;
    const nativeDock = React.createElement(Native, { ...props, key: "todos", useProjection: (key: string, ...args: any[]) => {
      const native = props.useProjection(key);
      const value = key === "todos" && external != null ? external.todos : native;
      return args[0] ? args[0](value) : value;
    } });
    return React.createElement(React.Fragment, null,
      goal && React.createElement("details", { style: { ...cliStatusStyle, padding: "4px 12px" } },
        React.createElement("summary", { style: { cursor: "pointer" } }, "线程目标 · " + goalLabels[goal.status as ThreadGoalStatus] + " · " + goal.objective),
        React.createElement("div", null, "已用 " + goal.tokensUsed + (goal.tokenBudget == null ? "" : " / " + goal.tokenBudget) + " tokens · 用时 " + goal.timeUsedSeconds + " 秒")),
      closedPlan && React.createElement("details", { style: { ...cliStatusStyle, padding: "4px 12px" } },
        React.createElement("summary", { style: { cursor: "pointer" } }, "本轮已结束 · " +
          closedPlan.filter(t => t.status === "completed").length + "/" + closedPlan.length + " 项已确认完成"),
        React.createElement("ul", { style: { marginBlock: 4, paddingInlineStart: 20 } }, ...closedPlan.map(t =>
          React.createElement("li", { key: t.id }, t.content + " · " +
            ({ completed: "已完成", in_progress: "上次报告为进行中", pending: "上次报告为待处理" }[t.status]))))),
      nativeDock);
  };
}
