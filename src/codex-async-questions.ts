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
    const [confirmAppend, setConfirmAppend] = React.useState(false);
    const filled = React.useRef(undefined as {input: any; text: string} | undefined);
    const edit = (index: number, value: string) => {
      setAnswers((previous: Record<number, string>) => ({ ...previous, [index]: value }));
      setNotice("");
      setConfirmAppend(false);
    };
    const append = (force = false) => {
      if (!writable || !open() || ctx.get("sessions")?.binding(sessionId) !== binding || archived() ||
          !matches(binding.session.projections.faceOf("amrCliTodos").getSnapshot()?.thread)) {
        setNotice("此问题所属会话已变更。"); return;
      }
      const text = "回复 Codex\n" + questions.map((q, i) => q.title + "：" + answers[i].trim()).join("\n");
      const input = conversation.input.for(binding.ctx);
      const state = input.state.getSnapshot();
      if (state.phase !== "plain") { setNotice("请等待当前输入操作结束。"); return; }
      const draft = "\n" + state.draft + "\n";
      const previous = filled.current?.input === input ? filled.current?.text : undefined;
      if (!draft.includes("\n" + text + "\n")) {
        const old = previous && "\n" + previous + "\n";
        const start = old ? draft.indexOf(old) : -1;
        let prompt = text, replace = false;
        if (old && state.draft && !force) {
          // Replacing the whole plain-text draft must never flatten native references or quotes.
          const snapshot = input.draftSnapshot;
          if (start < 0 || start !== draft.lastIndexOf(old) || snapshot?.text !== state.draft ||
              snapshot.references.length || snapshot.quotes?.length || snapshot.command) {
            setNotice("草稿已编辑或含有引用，请核对原回答。");
            setConfirmAppend(true);
            return;
          }
          prompt = state.draft.slice(0, start) + text + state.draft.slice(start + previous.length);
          replace = true;
        }
        if (conversation.input.requestDraftInitialization(binding, { prompt, whenDraftExists: replace ? "replace" : "append" }) !== "applied") {
          setNotice("当前输入框暂时无法接收回答。"); return;
        }
        filled.current = {input, text};
      }
      setConfirmAppend(false);
      input.focus();
      setNotice("回答已在输入框中，可编辑后发送。");
    };
    return h("div", { style: { display: "grid", minWidth: 0, gap: 12, marginBlock: 12, overflowWrap: "anywhere" } },
      ...questions.map((q, i) => h("fieldset", { key: i, style: { border: 0, margin: 0, padding: 0, minWidth: 0 } },
        h("legend", { style: { marginBottom: 6, padding: 0, fontWeight: 500, maxWidth: "100%" } }, q.title),
        writable ? h("div", { style: { display: "grid", gap: 8, maxWidth: 480, gridTemplateColumns: "minmax(0, 1fr)" } },
          q.options?.length ? h("div", { style: { display: "flex", gap: 6, flexWrap: "wrap" } },
            ...q.options.map((option, j) => h(Button, { key: j, type: "button", size: "sm",
              variant: answers[i] === option ? "primary" : "outline",
              style: { maxWidth: "100%", height: "auto", minHeight: 30, whiteSpace: "normal", overflowWrap: "anywhere" },
              "aria-pressed": answers[i] === option, onClick: () => edit(i, option) }, option))) : null,
          h(Input, { "aria-label": q.title, value: answers[i] ?? "", placeholder: q.options?.length ? "选择上方选项或输入回答" : "输入回答", onChange: (e: any) => edit(i, e.target.value) }))
        : q.options?.length ? h("ul", null, ...q.options.map((option, j) => h("li", { key: j }, option))) : null)),
      writable && h("div", null, h(Button, { type: "button", variant: "primary", size: "sm", disabled: questions.some((_, i) => !answers[i]?.trim()), onClick: () => append() }, "填入当前对话"),
        confirmAppend && h(Button, {type:"button", size:"sm", onClick:() => append(true)}, "保留原文并追加")),
      notice && h("span", { role: "status" }, notice));
  };
}
