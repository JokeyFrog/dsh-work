import type { AsyncUserInputQuestion } from "./codex-protocol.generated.js";

/** An async agentMessage has no reverse RPC. DSH owns draft persistence, attachments and sending. */
export function codexAsyncQuestions(React: any, ctx: any, { Button, Input }: any) {
  const h = React.createElement;
  return function AsyncQuestions({ questions, threadId, sessionId, useProjection, useAccess, child }: {
    questions: AsyncUserInputQuestion[]; threadId?: string; sessionId?: string; useProjection?: any; useAccess?: any; child?: boolean;
  }) {
    const thread = useProjection?.("amrCliTodos")?.thread;
    const canPrompt = useAccess?.("session/prompt");
    const binding = sessionId && ctx.get("sessions")?.binding(sessionId);
    const conversation = ctx.get("conversation");
    const workspaces = ctx.get("workspaces");
    const archived = () => workspaces?.list.getSnapshot().archivedSessionIds.includes(sessionId);
    const matches = (target: any) => Boolean(target?.manual && target.sessionId === sessionId && target.id === threadId);
    const open = () => {
      const session = binding?.session.getSnapshot();
      return session?.openState === "open" && !session.removed && session.subagent === null;
    };
    const writable = canPrompt === true && !child && binding && open() && matches(thread) && !archived() && conversation?.input;
    const [answers, setAnswers] = React.useState({} as Record<number, string>);
    const [notice, setNotice] = React.useState("");
    const edit = (index: number, value: string) => {
      setAnswers((previous: Record<number, string>) => ({ ...previous, [index]: value }));
      setNotice("");
    };
    const append = () => {
      if (!writable || !open() || ctx.get("sessions")?.binding(sessionId) !== binding || archived() ||
          !matches(binding.session.projections.faceOf("amrCliTodos").getSnapshot()?.thread)) {
        setNotice("此问题所属会话已变更。"); return;
      }
      const text = "回复 Codex\n" + questions.map((q, i) => q.title + "：" + answers[i].trim()).join("\n");
      const input = conversation.input.for(binding.ctx);
      const state = input.state.getSnapshot();
      if (state.phase !== "plain") { setNotice("请等待当前输入操作结束。"); return; }
      if (!("\n" + state.draft + "\n").includes("\n" + text + "\n") &&
          conversation.input.requestDraftInitialization(binding, { prompt: text, whenDraftExists: "append" }) !== "applied") {
        setNotice("当前输入框暂时无法接收回答。"); return;
      }
      input.focus();
      setNotice("回答已在输入框中，可编辑后发送。");
    };
    return h("div", { style: { display: "grid", gap: 8, marginBlock: 8, overflowWrap: "anywhere" } },
      ...questions.map((q, i) => h("fieldset", { key: i, style: { border: 0, margin: 0, padding: 0, minWidth: 0 } },
        h("legend", { style: { marginBottom: 4 } }, q.title),
        writable ? h("div", { style: { display: "grid", gap: 6, maxWidth: 480 } },
          q.options?.length ? h("div", { style: { display: "flex", gap: 6, flexWrap: "wrap" } },
            ...q.options.map((option, j) => h(Button, { key: j, type: "button", variant: "outline",
              "aria-pressed": answers[i] === option, onClick: () => edit(i, option) }, option))) : null,
          h(Input, { "aria-label": q.title, value: answers[i] ?? "", placeholder: "输入回答", onChange: (e: any) => edit(i, e.target.value) }))
        : q.options?.length ? h("ul", null, ...q.options.map((option, j) => h("li", { key: j }, option))) : null)),
      writable && h("div", null, h(Button, { type: "button", variant: "outline", disabled: questions.some((_, i) => !answers[i]?.trim()), onClick: append }, "填入当前对话")),
      notice && h("span", { role: "status" }, notice));
  };
}
