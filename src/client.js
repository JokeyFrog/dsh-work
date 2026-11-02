window.__ModuleLoader__.load({
  id: "dsh-amr-test-work",
  factory: (require) => {
    const React = require("react");
    const h = React.createElement;
    function apply(ctx) {
      function Tabs({ inline = false } = {}) {
        const state = React.useSyncExternalStore(
          ctx.layout.panelInfo.subscribe,
          ctx.layout.panelInfo.getSnapshot,
        );
        const active = state.activePanelId === "amr-test-work";
        return h(
          "div",
          {
            role: "tablist",
            "aria-label": "工作模式",
            "data-amr-inline-tabs": inline ? "true" : undefined,
            style: {
              position: inline ? "relative" : "fixed",
              right: inline ? undefined : 16,
              top: inline ? undefined : 8,
              zIndex: 70,
              display: "flex",
              gap: 2,
              padding: 3,
              background: "#eef1f6",
              border: "1px solid #dbe1e9",
              borderRadius: 9,
              WebkitAppRegion: "no-drag",
            },
          },
          ...["dsh", "amr-test-work"].map((x, i) =>
            h(
              "button",
              {
                key: x,
                role: "tab",
                "aria-selected": i === 1 ? active : !active,
                onClick: () =>
                  ctx.layout.selectPanel(i === 1 ? "amr-test-work" : null),
                style: {
                  padding: "4px 12px",
                  font: "600 12px system-ui",
                  border: 0,
                  borderRadius: 6,
                  color: (i === 1 ? active : !active) ? "#2458c6" : "#616b7a",
                  background: (i === 1 ? active : !active)
                    ? "white"
                    : "transparent",
                  cursor: "pointer",
                },
              },
              x,
            ),
          ),
        );
      }
      function Panel() {
        return h(
          "div",
          {
            style: {
              height: "100%",
              display: "flex",
              flexDirection: "column",
              minHeight: 0,
            },
          },
          h(
            "header",
            {
              style: {
                minHeight: 42,
                flexShrink: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "flex-end",
                padding: "0 16px",
                borderBottom: "1px solid #e1e5ec",
                background: "#f7f9fc",
              },
            },
            h(Tabs, { inline: true }),
          ),
          h("iframe", {
            src: "amr-test-work/",
            "aria-label": "amr-test-work 智能测试工作台",
            style: {
              width: "100%",
              flex: 1,
              minHeight: 0,
              border: 0,
              display: "block",
            },
            title: "amr-test-work 智能测试工作台",
          }),
        );
      }
      function SessionTabs() {
        const state = React.useSyncExternalStore(
          ctx.layout.panelInfo.subscribe,
          ctx.layout.panelInfo.getSnapshot,
        );
        return state.activePanelId === "amr-test-work"
          ? null
          : h(Tabs, { inline: true });
      }
      function FallbackTabs() {
        const state = React.useSyncExternalStore(
          ctx.layout.panelInfo.subscribe,
          ctx.layout.panelInfo.getSnapshot,
        );
        const [inline, setInline] = React.useState(false);
        React.useEffect(() => {
          const check = () =>
            setInline(
              !!document.querySelector('[data-amr-inline-tabs="true"]'),
            );
          const observer = new MutationObserver(check);
          observer.observe(document.body, { childList: true, subtree: true });
          check();
          return () => observer.disconnect();
        }, []);
        return state.activePanelId === "amr-test-work" || inline
          ? null
          : h(Tabs);
      }
      ctx.slots.inject("conversation.session.header.utilities", () =>
        ctx.slots.register(
          {
            name: "conversation.session.header.utilities",
            id: "amr-test-work-mode",
          },
          SessionTabs,
        ),
      );
      ctx.slots.inject("main", () =>
        ctx.slots.register({ name: "main", key: "amr-test-work" }, Panel),
      );
      ctx.slots.inject("shell.overlay", () =>
        ctx.slots.register(
          { name: "shell.overlay", id: "amr-test-work-switch" },
          FallbackTabs,
        ),
      );
      ctx.inject(["uiWorkspace"], (workspaceCtx) =>
        workspaceCtx.effect(() => {
          const open = (event) => {
            if (
              event.origin !== location.origin ||
              event.data?.type !== "amr-test-work/open-session"
            )
              return;
            const frames = [
              ...document.querySelectorAll(
                'iframe[title="amr-test-work 智能测试工作台"]',
              ),
            ];
            if (!frames.some((f) => f.contentWindow === event.source)) return;
            if (typeof event.data.sessionId === "string")
              workspaceCtx.uiWorkspace.openSession(event.data.sessionId);
          };
          window.addEventListener("message", open);
          return () => window.removeEventListener("message", open);
        }),
      );
      // First entry is the isolated sign-in screen; original conversations remain in their own slot.
      queueMicrotask(() => {
        if (
          ctx.slots
            .entries("main")
            .some((e) => e.options.key === "amr-test-work")
        )
          ctx.layout.selectPanel("amr-test-work");
      });
    }
    return { apply, inject: ["slots", "layout"] };
  },
});
