import type { ConversationHarness, Harness } from "./types.js";

type Api = (path: string, input: Record<string, unknown>) => Promise<{ selection: ConversationHarness | null }>;

/** The host owns admission and persistence; the native composer keeps its draft and actions. */
export function installConversationHarness(ctx: any, React: any, api: Api, useAccess = () => true) {
  const h = React.createElement;
  function Picker({ sessionId, useSession }: any) {
    const running = useSession((session: any) => session.running);
    const [selection, setSelection] = React.useState(undefined as ConversationHarness | null | undefined);
    const [error, setError] = React.useState("");
    const [saving, setSaving] = React.useState(false);
    const current = React.useRef({ alive: true, revision: 0, saving: false });
    const load = async () => {
      const state = current.current;
      if (state.saving) return;
      const revision = ++state.revision;
      try {
        const result = await api("sessions/harness", { sessionId });
        if (state.alive && revision === state.revision) { setSelection(result.selection); setError(""); }
      } catch (error) {
        if (state.alive && revision === state.revision) setError((error as Error).message);
      }
    };
    React.useEffect(() => {
      current.current.alive = true;
      const timer = setInterval(() => void load(), 5000);
      return () => { current.current.alive = false; current.current.revision++; clearInterval(timer); };
    }, []);
    React.useEffect(() => { void load(); }, [running]);
    const change = async (harness: Harness) => {
      const state = current.current;
      if (!selection || state.saving || running || selection.running || selection.source === "task") return;
      state.saving = true; state.revision++; setSaving(true); setError("");
      try {
        const result = await api("sessions/harness/select", { sessionId, harness });
        if (state.alive) setSelection(result.selection);
      } catch (error) { if (state.alive) setError((error as Error).message); }
      finally { state.saving = false; if (state.alive) setSaving(false); }
    };
    if (selection === null) return null;
    const disabled = saving || running || selection?.running || selection?.source === "task";
    const hint = selection?.source === "task" ? selection.reason : running || selection?.running
      ? "对话正在运行，结束当前回合后可切换 CLI" : selection?.reason ?? "仅切换当前对话的 CLI，下次输入生效";
    return h("div", { className: "amr-conversation-cli", "data-conversation-cli": selection?.harness ?? "loading", "aria-busy": saving },
      h("style", null, `.amr-conversation-cli{position:relative;display:inline-flex;align-items:center;gap:5px;flex-shrink:0;color:var(--dsw-alias-label-secondary,#61666b);font:14px/20px var(--dsw-font-family,system-ui)}.amr-conversation-cli select{font:inherit;color:var(--dsw-alias-label-primary,#0f1115);background:var(--dsw-alias-bg-layer-1,Canvas);border:1px solid transparent;border-radius:var(--dsw-radius-sm,8px);padding:4px 3px;max-width:132px;cursor:pointer}.amr-conversation-cli select:disabled{cursor:default;opacity:.65}body .amr-conversation-cli[data-conversation-cli] select:focus-visible,body .amr-conversation-cli[data-conversation-cli] button:focus-visible{outline:1px solid var(--dsw-alias-label-secondary,#61666b);outline-offset:2px}.amr-conversation-cli button{font:inherit;color:inherit;background:none;border:0;cursor:pointer}.amr-conversation-cli small{font-size:12px;white-space:nowrap}.amr-conversation-cli-error{position:absolute;bottom:calc(100% + 8px);left:0;z-index:5;box-sizing:border-box;width:280px;max-width:calc(100vw - 48px);padding:10px 12px;background:var(--dsw-alias-bg-layer-3,Canvas);border:1px solid var(--dsw-alias-border-l3,#0003);border-radius:8px;color:var(--dsw-alias-state-error-primary,#b42318);font-size:12px;line-height:18px;overflow-wrap:anywhere}`),
      selection ? h(React.Fragment, null,
        h("span", { "aria-hidden": true }, "CLI"),
        h("select", { "aria-label": "对话 CLI", title: hint, value: selection.harness, disabled, onChange: (event: any) => void change(event.target.value) },
          h("option", { value: "dsh" }, "DSH"),
          h("option", { value: "codex", disabled: !selection.available.includes("codex") }, "Codex CLI")),
        saving ? h("small", { role: "status" }, "保存中…") : running || selection.running ? h("small", null, "运行中") : null,
      ) : error ? h("button", { type: "button", onClick: () => void load(), "aria-label": "重新读取对话 CLI" }, "CLI · 重新读取")
        : h("small", { role: "status" }, "CLI · 读取中…"),
      error ? h("div", { className: "amr-conversation-cli-error", role: "alert" }, error) : null,
    );
  }
  function Control(props: any) {
    return useAccess() && props.sessionId ? h(Picker, { ...props, key: props.sessionId }) : null;
  }
  ctx.slots.inject("conversation.input.left", () => ctx.slots.register({ name: "conversation.input.left", id: "amr-conversation-cli" }, Control));
}
