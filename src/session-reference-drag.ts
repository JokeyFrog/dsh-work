import type * as ReactApi from "react";

interface ComposerTarget {
  sessionId: string;
  inputActions: { captureInsertion(): { start: number; end: number; draftRev: number } };
}

// Browser equivalent of DSH formatSessionReferenceMention (the host codec uses Node Buffer).
export function sessionMention(id: string, title: string) {
  const bytes = new TextEncoder().encode(JSON.stringify(id));
  const payload = btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(""))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  return `@[${title.replace(/[\\\]]/gu, "\\$&")}](dsh-session:${payload})`;
}

export function installSessionReferenceDrag(ctx: any, React: typeof ReactApi, decorate: (name: string, wrap: any) => void) {
  const targets = new WeakMap<Element, ComposerTarget>();
  let source: { id: string; label: string } | undefined;
  let overCard: Element | null = null;
  let droppedOnCard = false;
  const type = "application/x-amr-dsh-session";

  ctx.slots.inject("conversation.input.overlay", () => ctx.slots.register({
    name: "conversation.input.overlay", id: "amr-session-reference",
  }, function ReferenceTarget({ sessionId, inputActions }: ComposerTarget) {
    const marker = React.useRef<HTMLSpanElement>(null);
    React.useLayoutEffect(() => {
      const card = marker.current?.closest("[data-composer-card]");
      if (!card) return;
      targets.set(card, { sessionId, inputActions });
      return () => { targets.delete(card); };
    }, [sessionId, inputActions]);
    return React.createElement("span", { ref: marker, hidden: true });
  }));

  // DSH can commit the last hovered row on dragend, even after leaving the list.
  decorate("sidebar.workspaces", (Native: any) => function WorkspaceRows(props: any) {
    const actions = React.useMemo(() => ({
      ...props.actions,
      setSessionOrder: (...args: any[]) => {
        if (!overCard && !droppedOnCard) return props.actions.setSessionOrder(...args);
      },
    }), [props.actions]);
    return React.createElement(Native, { ...props, actions });
  });

  ctx.effect(() => {
    const clearHover = () => {
      overCard?.removeAttribute("data-amr-reference-over");
      overCard = null;
    };
    const reset = () => { clearHover(); source = undefined; droppedOnCard = false; };
    const start = (event: DragEvent) => {
      reset();
      const transfer = event.dataTransfer;
      if (!transfer || !(event.target instanceof HTMLElement)) return;
      const id = transfer.getData("text/plain");
      if (!id || event.target.dataset.rowKey !== "session:" + id) return;
      const session = ctx.sessions.list.getSnapshot().byId[id];
      if (!session || session.blank) return;
      source = { id, label: session.title?.trim() || session.displayTitle || id };
      transfer.setData(type, id);
      transfer.effectAllowed = "copyMove";
    };
    const accept = (event: DragEvent) => {
      const transfer = event.dataTransfer;
      if (!source || !transfer?.types.includes(type)) return;
      const card = event.target instanceof Element ? event.target.closest("[data-composer-card]") : null;
      if (card !== overCard) clearHover();
      if (!card) return;
      overCard = card;
      const target = targets.get(card);
      const editor = card.querySelector<HTMLElement>("[data-composer-input]");
      const allowed = target && target.sessionId !== source.id && editor?.isContentEditable;
      event.preventDefault();
      event.stopPropagation();
      transfer.dropEffect = allowed ? "copy" : "none";
      card.toggleAttribute("data-amr-reference-over", Boolean(allowed));
      if (event.type !== "drop") return;
      droppedOnCard = true;
      clearHover();
      if (!allowed || transfer.getData(type) !== source.id) return;
      const scope = ctx.sessions.scope(target.sessionId);
      const span = target.inputActions.captureInsertion();
      const ref = sessionMention(source.id, source.label);
      const inserted = scope?.bail(scope, "slash/input-insert-reference", {
        reference: { source: "reference", appearance: "session", label: source.label, ref, clipboardText: ref },
        span: { ...span, start: span.end },
      });
      if (inserted) editor.focus({ preventScroll: true });
    };
    // Let the sidebar initialize its own drag data first. Intercept only our drops before the editor.
    document.addEventListener("dragstart", start);
    document.addEventListener("dragover", accept, true);
    document.addEventListener("drop", accept, true);
    document.addEventListener("dragend", reset);
    return () => {
      reset();
      document.removeEventListener("dragstart", start);
      document.removeEventListener("dragover", accept, true);
      document.removeEventListener("drop", accept, true);
      document.removeEventListener("dragend", reset);
    };
  });
}
