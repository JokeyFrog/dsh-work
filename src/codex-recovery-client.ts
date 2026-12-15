import type { Recovery } from "./codex-recovery.js";
import { cliStatusStyle } from "./cli-chat-style.js";
import { sessionMention } from "./session-reference-drag.js";

export function recoveryDraft(state: Recovery) {
  const receipts = (rows: Recovery["completed"]) => rows.map(row => "- " + row.text + "（回执 " + row.id + "）");
  return [
    ...(state.goal ? ["原任务目标", state.goal] : []),
    ...(state.latestRequest && state.latestRequest !== state.goal ? ["最近要求", state.latestRequest] : []),
    ...(state.completed.length ? ["已有结果", ...receipts(state.completed)] : []),
    ...(state.pending.length ? ["待核对的操作", ...receipts(state.pending)] : []),
    ...(state.openSteps.length ? ["未完成事项", ...state.openSteps.map(step => "- " + step)] : []),
    "从中断处继续：" + state.failure + "。先核对已执行的操作，只完成剩余步骤。",
  ].join("\n");
}

type RecoveryTailProps = {
  turn: { turn: number; end?: { data: { reason: { kind: string } } } };
  sessionId: string;
  useProjection: (key: string) => Recovery | null;
  useAccess: (action: string) => boolean;
};

export function installCodexRecovery(
  ctx: any, React: any, { Button, InlineEditor, Modal }: any,
  api: (route: string, data: object) => Promise<any>,
) {
  const h = React.createElement;

  function RecoveryTail({ turn, ...props }: RecoveryTailProps) {
    const reason = turn.end?.data.reason.kind;
    return reason && reason !== "completed" ? h(RecoveryAction, { ...props, turn: turn.turn }) : null;
  }

  function RecoveryAction({ turn, sessionId, useProjection, useAccess }: Omit<RecoveryTailProps, "turn"> & { turn: number }) {
    const state = useProjection("amrCodexRecovery");
    const canPrompt = useAccess("session/prompt");
    const [draft, edit] = React.useState(null as string | null);
    const [error, setError] = React.useState("");
    const [busy, setBusy] = React.useState(false);
    const opener = React.useRef(null as HTMLButtonElement | null);
    const target = React.useRef(undefined as string | undefined);
    const pending = React.useRef(false);
    React.useEffect(() => {
      if (draft !== null) return;
      opener.current?.focus();
      opener.current = null;
    }, [draft]);
    const sessions = ctx.get("sessions");
    const navigation = ctx.get("uiWorkspace");
    const input = ctx.get("conversation")?.input;
    if (!canPrompt || !state?.manual || state.turn !== turn || !state.failure || !sessions || !navigation || !input) return null;

    const close = () => {
      if (!pending.current) edit(null);
    };
    const create = async () => {
      if (pending.current || !draft?.trim()) return;
      pending.current = true;
      setBusy(true);
      setError("");
      try {
        const workspaces = ctx.get("workspaces")?.list.getSnapshot().items;
        const workspace = workspaces?.find((item: any) => item.sessionIds.includes(sessionId));
        const cwd = sessions.list.getSnapshot().byId[sessionId]?.cwd;
        const id = target.current ??= await sessions.create(workspace ? { workspaceId: workspace.workspaceId } : { cwd });
        const prompt = draft + "\n原对话（仅定位） " + sessionMention(sessionId, "原对话");
        await sessions.using(id, { source: "amrRecoveryDraft" }, async (reference: any) => {
          await api("sessions/harness/select", { sessionId: id, harness: "codex" });
          if (input.requestDraftInitialization(reference.binding, { prompt, whenDraftExists: "keep" }) !== "applied") {
            setError("新对话暂时无法接收摘要，请核对新对话的草稿后重试。");
            return;
          }
          navigation.openSession(id);
          target.current = undefined;
          opener.current = null;
          edit(null);
        });
      } catch {
        setError("暂时无法打开新对话，请重试。");
      } finally {
        pending.current = false;
        setBusy(false);
      }
    };

    return h("div", { style: { display: "flex" } },
      h(Button, {
        type: "button", variant: "ghost", size: "sm", "aria-haspopup": "dialog",
        onClick: (event: { currentTarget: HTMLButtonElement }) => {
          opener.current = event.currentTarget;
          setError("");
          edit(recoveryDraft(state));
        },
      }, "预览续聊摘要"),
      draft !== null && h(Modal, {
        open: true, title: "续聊摘要", closeLabel: "关闭", onClose: close,
        footer: h(React.Fragment, null,
          h(Button, { type: "button", variant: "outline", disabled: busy, onClick: close }, "取消"),
          h(Button, { type: "button", variant: "primary", disabled: busy || !draft.trim(), onClick: create }, "用摘要新建对话")),
      },
      h(InlineEditor, {
        label: "续聊摘要", value: draft, onChange: (text: string) => { if (!pending.current) edit(text); },
        onSave: create, onCancel: close,
      }),
      error && h("div", { role: "alert", style: { ...cliStatusStyle, color: "var(--dsw-alias-state-error-primary)" } }, error)));
  }

  const slot = "conversation.chat.turnTail";
  ctx.slots.inject(slot, () => ctx.slots.register({ name: slot, id: "amr-codex-recovery" }, RecoveryTail));
}
