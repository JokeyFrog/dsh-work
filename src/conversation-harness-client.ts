import { externalHarness, harnessNames, harnessProtocols } from "./harness-options.js";
import type { ConversationHarness, ConversationModelMenu, ModelProviderFilter, Harness } from "./types.js";

type Api = {
  (path: "sessions/harness/models", input: Record<string, unknown>): Promise<{ menu: ConversationModelMenu | null }>;
  (path: string, input: Record<string, unknown>): Promise<{ selection: ConversationHarness | null; paths?: string[] }>;
};
type Decorate = (slot: string, wrap: (Native: any) => any) => void;

// ModelSelect reads this view with useSyncExternalStore. Keep native catalog metadata
// (badges, effort levels and provider labels) and leave the shared DSH directory intact.
function compatibleDirectory(directory: any, filters: ModelProviderFilter[] | undefined, error?: string) {
  const providers = new Map(filters?.map(filter => [filter.provider, {
    name: filter.name, includeByDefault: filter.includeByDefault, exceptions: new Set(filter.exceptions),
  }]));
  const compatible = (provider: string, model: string) => {
    const rule = providers.get(provider);
    return rule !== undefined && rule.includeByDefault !== rule.exceptions.has(model);
  };
  let previous: any, view: any;
  return {
    subscribe: (listener: () => void) => directory.subscribe(listener),
    getSnapshot() {
      const state = directory.getSnapshot();
      if (previous !== state) {
        previous = state;
        const current = state.current;
        view = { ...state,
          groups: state.groups.flatMap((group: any) => {
            const provider = providers.get(group.id);
            if (!provider) return [];
            const models = group.models.filter((model: any) => compatible(group.id, model.id));
            return models.length ? [{ ...group, name: provider.name || group.name, models }] : [];
          }),
          current: current && compatible(current.provider, current.model) ? current : null,
          status: error ? "error" : filters === undefined ? "loading" : state.status,
          error: error ?? state.error,
        };
      }
      return view;
    },
  };
}

/** Native preset-row controls; execution and persistence remain owned by the host. */
export function installConversationHarness(ctx: any, React: any, primitives: any, api: Api, useAccess = () => true, decorate?: Decorate) {
  const h = React.createElement;
  const { Menu, Toast, IconChevronDownOutlineRegular } = primitives;
  const CliIcon = () => h("svg", { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.25, strokeLinecap: "round", strokeLinejoin: "round", className: "amr-conversation-cli-icon", "aria-hidden": true },
    h("rect", { x: 1.5, y: 2.5, width: 13, height: 11, rx: 2 }),
    h("path", { d: "M4.5 6 6.5 8l-2 2m4 0h3" }));
  function Picker({ sessionId, useSession, useProjection }: any) {
    const running = useSession((session: any) => session?.running ?? false);
    const revision = useProjection?.("amrHarnessSelection")?.revision;
    const [selection, setSelection] = React.useState(undefined as ConversationHarness | null | undefined);
    const [error, setError] = React.useState("");
    const [saving, setSaving] = React.useState(false);
    const [open, setOpen] = React.useState(false);
    const anchor = React.useRef(null);
    const current = React.useRef({ alive: true, revision: 0, saving: false });
    const load = async () => {
      const state = current.current;
      if (state.saving) return;
      const revision = ++state.revision;
      try {
        const result = await api("sessions/harness", { sessionId, ...(open && !running ? {} : { forHarness: "selection" }) });
        if (state.alive && revision === state.revision) { setSelection(result.selection); setError(""); }
      } catch (error) {
        if (state.alive && revision === state.revision) setError((error as Error).message);
      }
    };
    React.useEffect(() => {
      current.current.alive = true;
      const refresh = () => { if (document.visibilityState !== "hidden") void load(); };
      const switched = (event: Event) => { if ((event as CustomEvent).detail === sessionId) refresh(); };
      window.addEventListener("focus", refresh);
      window.addEventListener("online", refresh);
      window.addEventListener("amr-harness-selection", switched);
      document.addEventListener("visibilitychange", refresh);
      document.addEventListener("amr-test-work/model-catalog-updated", refresh);
      return () => {
        current.current.alive = false; current.current.revision++;
        window.removeEventListener("focus", refresh);
        window.removeEventListener("online", refresh);
        window.removeEventListener("amr-harness-selection", switched);
        document.removeEventListener("visibilitychange", refresh);
        document.removeEventListener("amr-test-work/model-catalog-updated", refresh);
      };
    }, [sessionId, open, running]);
    React.useEffect(() => { void load(); }, [running, revision, sessionId, open]);
    const disabled = Boolean(saving || running || selection?.running || selection?.source === "task");
    React.useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
    const change = async (harness: Harness) => {
      const state = current.current;
      setOpen(false);
      if (!selection || state.saving || running || selection.running || selection.source === "task" || harness === selection.harness) return;
      if (harness !== "dsh" && !selection.available.includes(harness) && !selection.requiresModel?.includes(harness)) return;
      state.saving = true; state.revision++; setSaving(true); setError("");
      try {
        const result = await api("sessions/harness/select", { sessionId, harness });
        if (state.alive) setSelection(result.selection);
        window.dispatchEvent(new CustomEvent("amr-harness-selection", { detail: sessionId }));
      } catch (error) { if (state.alive) setError((error as Error).message); }
      finally { state.saving = false; if (state.alive) setSaving(false); }
    };
    if (selection === null) return null;
    const hint = selection?.source === "task" ? selection.reason : running || selection?.running
      ? "对话正在运行，结束当前回合后可切换 CLI" : selection?.reason ?? "仅切换当前对话的 CLI，下次输入生效";
    const label = harnessNames[(selection as ConversationHarness | null)?.harness ?? "dsh"];
    const trigger = h("button", { ref: anchor, type: "button", className: "amr-conversation-cli-trigger", "aria-label": selection ? "对话 CLI，当前 " + label : "重新读取对话 CLI", title: hint, disabled: selection ? disabled : !error, "aria-haspopup": selection ? "menu" : undefined, "aria-expanded": selection ? open : undefined, onClick: () => selection ? setOpen((value: boolean) => !value) : void load() },
      h(CliIcon),
      h("span", { className: "amr-conversation-cli-label" }, selection ? label : error ? "重新读取" : "读取中…"),
      selection ? h(IconChevronDownOutlineRegular, { size: 14, className: "amr-conversation-cli-chevron", "aria-hidden": true }) : null);
    const items = ([
      ["dsh", "DSH", "使用 DSH 原生执行"],
      ["codex", "Codex CLI", "使用本机 Codex CLI 执行"],
    ] as const).map(([id, name, description]) => {
      const needsModel = selection?.requiresModel?.includes(id);
      const modelHint = id === "codex" && selection?.hasCodexThread
        ? "在右下角选择模型。更改上下文容量将重连并结束旧后台终端" : "切换后在右下角选择兼容模型";
      return {
        id, disabled: id !== "dsh" && !selection?.available.includes(id) && !needsModel,
        label: h("span", { className: "amr-conversation-cli-option" },
          h("span", { className: "amr-conversation-cli-option-name" }, name),
          h("span", { className: "amr-conversation-cli-option-description" }, needsModel ? modelHint : id !== "dsh" && !selection?.available.length ? "正在检测本机 CLI…" : description)),
      };
    });
    return h("div", { className: "amr-conversation-cli", "data-conversation-cli": selection?.harness ?? "loading", "aria-busy": saving },
      h("style", null, `.amr-conversation-cli{display:inline-flex;align-items:center;gap:4px;min-width:0;max-width:100%;font-family:var(--dsw-font-family,system-ui)}.amr-conversation-cli-anchor{min-width:54px;max-width:100%}.amr-conversation-cli-trigger{display:inline-flex;align-items:center;gap:4px;min-width:0;max-width:min(100%,240px);min-height:28px;padding:0 8px;border:none;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-primary);font:500 13px/20px var(--dsw-font-family,system-ui);white-space:nowrap;cursor:pointer}.amr-conversation-cli-trigger[aria-expanded=true]{background:var(--dsw-alias-interactive-bg-hover)}@media(hover:hover){.amr-conversation-cli-trigger:not(:disabled):hover{background:var(--dsw-alias-interactive-bg-hover)}}.amr-conversation-cli-trigger:disabled{cursor:default;color:var(--dsw-alias-label-quaternary)}body .amr-conversation-cli[data-conversation-cli] button:focus-visible{outline:1px solid var(--dsw-alias-label-secondary,#61666b);outline-offset:2px}.amr-conversation-cli-icon,.amr-conversation-cli-chevron{flex:none}.amr-conversation-cli-chevron{color:var(--dsw-alias-label-caption)}.amr-conversation-cli-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.amr-conversation-cli small{font-size:12px;white-space:nowrap;color:var(--dsw-alias-label-caption)}.amr-conversation-cli-option{display:flex;flex-direction:column;gap:2px;max-width:280px}.amr-conversation-cli-option-name{font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary)}.amr-conversation-cli-option-description{font-size:12px;line-height:16px;color:var(--dsw-alias-label-caption);white-space:normal}`),
      selection ? h(Menu, { open: open && !disabled, onClose: () => setOpen(false), items, selectedId: selection.harness, onSelect: (id: Harness) => void change(id), align: "start", portal: true, className: "amr-conversation-cli-anchor", anchor: trigger }) : trigger,
      saving ? h("small", { role: "status" }, "保存中…") : running || selection?.running ? h("small", null, "运行中") : null,
      error ? h(Toast, { text: error, holdMs: 8000, anchor: anchor.current, onDone: () => setError("") }) : null,
    );
  }
  function Control(props: any) {
    return useAccess() && props.sessionId ? h(Picker, { ...props, key: props.sessionId }) : null;
  }
  decorate?.("conversation.input.model", Native => {
    function ModelSeat(props: any) {
      const projected = (props.useProjection?.("amrHarnessSelection")?.harness ?? null) as Harness | null;
      const [refresh, reload] = React.useReducer((n: number) => n + 1, 0);
      const [result, setResult] = React.useState(undefined as {
        projected: Harness | null; menu?: ConversationModelMenu | null; error?: string;
      } | undefined);
      React.useEffect(() => {
        if (projected === "dsh") return;
        let active = true;
        api("sessions/harness/models", { sessionId: props.sessionId }).then(({ menu }) => {
          if (active) setResult({ projected, menu });
        }).catch((error: Error) => {
          if (active) setResult({ projected, error: error.message });
        });
        return () => { active = false; };
      }, [props.sessionId, projected, refresh]);
      React.useEffect(() => {
        document.addEventListener("amr-test-work/model-catalog-updated", reload);
        return () => document.removeEventListener("amr-test-work/model-catalog-updated", reload);
      }, []);
      const response = result?.projected === projected ? result : undefined;
      const menu = response?.menu;
      const target = menu?.harness ?? projected;
      const filters = menu?.providers;
      const directory = React.useMemo(() => compatibleDirectory(props.directory, filters, response?.error),
        [props.directory, filters, response?.error]);
      const load = () => { props.load(); reload(); };
      if (target === "dsh" || menu === null || (menu && !filters)) return h(Native, props);
      if (!externalHarness(target)) return h(Native, { ...props, directory, load });
      return h(Native, { ...props, directory, load,
        t: (key: string, values: unknown) => key === "empty.models"
          ? "请在 DSH 中配置 " + harnessProtocols[target] + " 模型" : props.t(key, values),
      });
    }
    return function ConversationModel(props: any) {
      return useAccess() && props.sessionId && props.available
        ? h(ModelSeat, { ...props, key: props.sessionId }) : h(Native, props);
    };
  });
  function AttachmentPaths({ sessionId, files, revision }: any) {
    const [paths, setPaths] = React.useState([] as string[]);
    React.useEffect(() => {
      let current = true;
      const refresh = async () => {
        try {
          const result = await api("sessions/harness/files", { sessionId, files: JSON.parse(files) });
          if (current) setPaths(result.paths ?? []);
        } catch { if (current) setPaths([]); }
      };
      void refresh();
      return () => { current = false; };
    }, [sessionId, files, revision]);
    return paths.length ? h("div", { "aria-label": "提交给 CLI 的文件路径", style: { overflowWrap: "anywhere" } },
      h("small", null, "提交给 CLI 的文件路径"), ...paths.map((path: string, i: number) => h("div", {key:i}, h("code", null, path)))) : null;
  }
  decorate?.("conversation.composer.bar", Native => function FileReferences(props: any) {
    const access = useAccess();
    const revision = props.useProjection?.("amrHarnessSelection")?.revision;
    return h(Native, { ...props, renderSlot: (name: string, owner: any, selection: any) => {
      const original = props.renderSlot(name, owner, selection);
      if (!access || name !== "conversation.input.attachments" || !props.sessionId) return original;
      const files = owner.attachments.filter((a: any) => a.kind === "file").map((a: any) => owner.uploads[a.id]?.file).filter(Boolean);
      return files.length ? h(React.Fragment, null, original, h(AttachmentPaths, {
        key: props.sessionId + JSON.stringify(files), sessionId: props.sessionId, files: JSON.stringify(files), revision })) : original;
    } });
  });
  // Preset and CLI share one row, without the right-aligned hero options seat.
  decorate?.("conversation.hero.agentPreset", Native => function PresetAndCli(props: any) {
    const blank = props.useSession((session: any) => session?.blank ?? true);
    return h(React.Fragment, null, h(Native, props), blank ? h(Control, props) : null);
  });
  ctx.slots.inject("conversation.session.header.actions", () => ctx.slots.register({ name: "conversation.session.header.actions", id: "amr-conversation-cli", order: -9 }, function HeaderCli(props: any) {
    const blank = props.useSession((session: any) => session.blank);
    return blank ? null : h(Control, props);
  }));
}
