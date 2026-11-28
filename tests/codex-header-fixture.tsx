// @ts-nocheck -- header actions come from the installed desktop SDK.
import React from "react";
import { JobListAction } from "@native/jobs/JobListAction.tsx";
import { SubagentCatalogAction } from "@native/subagent/SubagentHeaderLineage.tsx";
import { zh as jobs } from "@native/jobs/locales.ts";
import { zh as agents } from "@native/subagent/locales.ts";
import { TodoDock } from "@native/conversation/skeleton/TodoPanel.tsx";
import { zh as conversation } from "@native/conversation/locales.ts";
import { cliTodosProjection } from "../src/cli-todos.js";
import { codexHeaderProjection } from "../src/codex-header.js";

const dictionaries = { ...agents, ...jobs, ...conversation };
const t = (key, args = {}) => (dictionaries[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => args[k] ?? "");
const sessionId = "header-fixture";
const session = { subagent: null };
const statuses = new Map();
const native = { projectionsBySession: { [sessionId]: { state: "ready", values: { subagentCatalog: [
  { id: "dsh-child", mode: "external", label: "原生子任务", createdAt: 1 },
] } } }, byId: {} };
const nativeJobs = { rows: { [sessionId]: [{ id: "native-1", kind: "bash", label: "原生后台任务", startedAt: 1, finishedAt: 2,
  status: "completed", output: { total: 0, earliest: 0 } }] }, observed: {} };
const hook = value => select => select(value);
const nothing = () => {};
export function headerFixture(wrap, todoWrap) {
  const Todo = todoWrap(TodoDock, "todo");
  const Catalog = wrap(SubagentCatalogAction, "subagent-catalog");
  const Jobs = wrap(JobListAction, "job-list");
  return function Header() {
    const [header, setHeader] = React.useState(codexHeaderProjection.init);
    const [plan, setPlan] = React.useState(cliTodosProjection.init);
    React.useEffect(() => {
      const apply = (type, data) => setPlan(s => cliTodosProjection.apply(s, { type, data }));
      const accept = (event, child = false) => setHeader(s => codexHeaderProjection.apply(s, { time: Date.now(),
        type: "plugin:amr-codex/" + (child ? "subagent" : "item"), data: child ? { event } : { events: [event] } }));
      window.headerFixture = {
        select(harness) { apply("plugin:amr-codex/selection", { harness }); },
        start() {
        apply("plugin:amr-codex/start", {turn:1});
        apply("plugin:amr-codex/thread", {threadId:"parent",sessionId,manual:true});
        apply("plugin:amr-codex/item", {events:[{method:"thread/goal/updated",params:{threadId:"parent",goal:{
          objective:"确认原生接入",status:"paused",tokensUsed:32,tokenBudget:200,timeUsedSeconds:6,
        }}}]});
        apply("plugin:amr-codex/item", { turn:1, events: [{method: "turn/plan/updated", params: {plan: [{step: "核对构建", status: "inProgress"}]}}] });
        accept({ method: "item/completed", params: { item: { type: "collabAgentToolCall", tool: "spawnAgent",
          receiverThreadIds: ["child"], prompt: "核对回归结果", agentsStates: { child: { status: "running" } } } } });
        accept({ method: "thread/started", params: { thread: { id: "child", agentNickname: "分析员" } } }, true);
        accept({method:"thread/status/changed",params:{threadId:"child",status:{type:"active",activeFlags:["waitingOnUserInput"]}}},true);
        accept({ method: "item/started", params: { item: { source: "unifiedExecStartup", processId: "42" } } });
      }, closeTurn(turn) { apply("turn/end", {turn, reason:{kind:"completed"}}); },
      end() {
        accept({ method: "item/completed", params: { threadId: "child", item: { type: "agentMessage", text: "回归已通过" } } }, true);
        accept({ method: "turn/completed", params: { threadId: "child", turn: { status: "completed" } } }, true);
      } };
      return () => { delete window.headerFixture; };
    }, []);
    const projections = { amrCodexHeader: header, amrCliTodos: cliTodosProjection.wire.view(plan),
      todos: [{content: "宿主任务", status: "pending"}] };
    const props = { sessionId, useProjection: (key, select) => select ? select(projections[key]) : projections[key],
      useSession: hook(session), useSessions: hook(native), useSessionStatus: hook(statuses), useFooterAvailable: hook(false),
      prepareCatalog: async () => {}, refreshProjection: nothing, openChild: nothing, openChildAside: nothing,
      renderSlot: () => null, useJobs: hook(nativeJobs), watchRows: () => nothing, observe: () => nothing, killJob: async () => false, t };
    return <header style={{ display: "flex", gap: 16 }}><Catalog {...props}/><Jobs {...props}/><Todo {...props}/></header>;
  };
}
