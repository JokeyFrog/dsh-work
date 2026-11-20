// @ts-nocheck -- the native fixture resolves these modules from the installed DSH SDK.
import React from "react";
import { Context } from "@deepseek-ai/cordis";
import { SessionNodeItem } from "@native/workspace/rows/Rows.tsx";
import { SessionInputShell } from "@native/conversation/input/facade.ts";
import { DraftEditor } from "@native/conversation/input/editor/DraftEditor.tsx";
import inputCss from "@native/conversation/skeleton/InputBar.module.css";
import { installSessionReferenceDrag } from "../src/session-reference-drag.js";

const ids = ["source-1", "source-2", "target"];
const byId = Object.fromEntries(ids.map(id => [id, {
  id, title: id === "target" ? "当前对话" : "同名对话", updatedAt: Date.now(), runningSubagentCount: 0,
}]));
const scope = new Context();
const sent = [];
const orders = [];
const noop = () => {};
const triggers = {
  track: noop, serializeReference: async (_source, ref) => ref,
  lexicon: { getSnapshot: () => new Map(), subscribe: () => noop },
};
const shell = new SessionInputShell({
  actx: scope, inputTriggers: () => triggers,
  defaultSink: async text => { sent.push(text); return { kind: "success" }; },
});
scope.on("slash/input-insert-reference", ({ reference, span }) => shell.insertReference(reference, span) || undefined);

function Rows({ actions }) {
  const hovered = React.useRef(null);
  const [dragging, setDragging] = React.useState(false);
  return <div role="tree" style={{ width: 240 }}>{ids.map(id => <SessionNodeItem key={id} node={byId[id]}
    currentId="target" now={Date.now()} onOpen={noop} onRenameRequest={noop} renderSlot={() => null}
    renderFactorySlot={() => null} useSessionAccess={() => true} useContextMenuTarget={() => false}
    useContextMenu={() => ({ getTriggerProps: () => ({}) })} t={key => key}
    drag={{ active: dragging, marker: null, start: () => { hovered.current = null; setDragging(true); },
      hover: () => { hovered.current = id; },
      end: () => { if (hovered.current && hovered.current !== id) actions.setSessionOrder(hovered.current); setDragging(false); },
      drop: () => { actions.setSessionOrder(id); hovered.current = null; },
    }}/>)}</div>;
}

export function SessionReferenceCase() {
  const [editable, setEditable] = React.useState(true);
  const [components, setComponents] = React.useState(null);
  const scroll = React.useRef(null);
  React.useEffect(() => {
    const components = {}, cleanups = [];
    const ctx = {
      sessions: { list: { getSnapshot: () => ({ byId }) }, scope: id => id === "target" ? scope : undefined },
      slots: { inject: (_name, bind) => bind(), register: (_entry, component) => { components.Target = component; } },
      effect: bind => cleanups.push(bind()),
    };
    installSessionReferenceDrag(ctx, React, (_slot, wrap) => { components.Rows = wrap(Rows); });
    setComponents(components);
    window.__referenceCheck = { orders, sent };
    return () => cleanups.forEach(dispose => dispose());
  }, []);
  if (!components) return null;
  return <section style={{ display: "flex", gap: 40 }}>
    <components.Rows actions={{ setSessionOrder: id => orders.push(id) }}/>
    <div>
      <div data-composer-card className={inputCss.card}>
        <components.Target sessionId="target" inputActions={shell.actions}/>
        <DraftEditor editor={shell.editor} scrollRef={scroll} classNames={inputCss} hint={null}
          editable={editable} editorDisabled={!editable} ariaLabel="聊天框" placeholderText="输入消息"/>
      </div>
      <button onClick={() => shell.submit("queue")}>发送</button>
      <button onClick={() => setEditable(value => !value)}>切换只读</button>
    </div>
  </section>;
}
