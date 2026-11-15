const prefix = "amr-codex-question:";

/** The SDK carries IDs losslessly but has no secret/closed-choice presentation fields. */
export function codexQuestionId(question: { id: string; isSecret?: boolean; isOther?: boolean }) {
  return prefix + encodeURIComponent(JSON.stringify([question.id, question.isSecret === true, question.isOther !== false]));
}

export function codexQuestionPolicy(id: unknown): { id: string; secret: boolean; other: boolean } | undefined {
  if (typeof id !== "string" || !id.startsWith(prefix)) return;
  try {
    const value = JSON.parse(decodeURIComponent(id.slice(prefix.length)));
    if (Array.isArray(value) && value.length === 3 && typeof value[0] === "string" && typeof value[1] === "boolean" && typeof value[2] === "boolean")
      return { id: value[0], secret: value[1], other: value[2] };
  } catch {}
}

/** Local component state only: secret answers never touch the SDK's persistent draft store. */
export function codexQuestionComposer(React: any, primitives: any, Native: any) {
  const h = React.createElement;
  function Questions({ pending }: any) {
    const snapshot = React.useSyncExternalStore(pending.subscribe, pending.getSnapshot);
    const [answers, setAnswers] = React.useState({} as Record<string, { selected: string[]; custom?: string }>);
    const [busy, setBusy] = React.useState(false), [error, setError] = React.useState("");
    React.useEffect(() => { if (snapshot.closed) setAnswers({}); }, [snapshot.closed]);
    if (snapshot.closed) return null;
    const locked = busy || snapshot.channel === "none";
    const edit = (id: string, answer: any) => { pending.engage(); setAnswers((previous: any) => ({ ...previous, [id]: answer })); };
    const submit = async (event: any) => {
      event.preventDefault(); setBusy(true); setError("");
      try {
        await pending.answer({ answers: pending.questions.map((q: any) => ({ id: q.id, ...answers[q.id] })) });
        setAnswers({});
      } catch { setError("提交失败，请重新填写后重试"); setAnswers({}); }
      finally { setBusy(false); }
    };
    const complete = pending.questions.every((q: any) => answers[q.id]?.selected.length || answers[q.id]?.custom);
    return h("form", { onSubmit: submit, className: "amr-codex-questions", autoComplete: "off", style: { padding: 16, display: "grid", gap: 16, maxHeight: "60vh", overflowY: "auto", color: "var(--dsw-alias-label-primary)", background: "var(--dsw-alias-background-primary)" } },
      ...pending.questions.map((q: any) => {
        const policy = codexQuestionPolicy(q.id), answer = answers[q.id] ?? { selected: [] };
        const custom = !q.options?.length || policy?.other !== false;
        return h("fieldset", { key: q.id, disabled: locked, style: { border: 0, padding: 0, margin: 0, minWidth: 0 } },
          h("legend", { style: { fontWeight: 600, marginBottom: 8 } }, q.question),
          q.detail && h("p", { style: { whiteSpace: "pre-wrap", overflowWrap: "anywhere" } }, q.detail),
          ...(q.options ?? []).map((o: any) => h("label", { key: o.label, style: { display: "flex", gap: 8, padding: "6px 0", alignItems: "baseline" } },
            h("input", { type: "radio", name: q.id, checked: answer.selected.includes(o.label), onChange: () => edit(q.id, { selected: [o.label] }) }),
            h("span", null, o.label, o.description && h("small", { style: { display: "block", opacity: .75 } }, o.description)))),
          custom && h("label", { style: { display: "grid", gap: 6 } }, q.options?.length ? "其他回答" : policy?.secret ? "秘密回答" : "回答",
            h(policy?.secret ? "input" : "textarea", { ...(policy?.secret ? { type: "password", autoComplete: "new-password" } : { rows: 2 }),
              value: answer.custom ?? "", onChange: (event: any) => edit(q.id, { selected: [], custom: event.target.value }),
              spellCheck: false, autoCapitalize: "off", style: { font: "inherit", color: "inherit", background: "transparent", border: "1px solid var(--dsw-alias-border-primary, #888)", borderRadius: 8, padding: "8px 10px", width: "100%", boxSizing: "border-box" } })));
      }),
      h("div", { style: { display: "flex", gap: 8, justifyContent: "flex-end", alignItems: "center" } },
        error && h("span", { role: "alert" }, error),
        h(primitives.Button, { type: "button", variant: "outline", disabled: busy, onClick: async () => { setAnswers({}); try { await pending.dismiss(); } catch { setError("问题已结束"); } } }, "取消"),
        h(primitives.Button, { type: "submit", variant: "primary", disabled: locked || !complete }, busy ? "正在提交…" : "提交")));
  }
  return function CodexQuestions(props: any) {
    const pending = props.matched;
    return pending?.questions?.some((q: any) => codexQuestionPolicy(q.id))
      ? h(Questions, { key: pending.key, pending }) : h(Native, props);
  };
}
