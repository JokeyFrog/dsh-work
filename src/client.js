window.__ModuleLoader__.load({
  id: "dsh-amr-test-work",
  factory: (require) => {
    const React = require("react"), h = React.createElement;
    function install(ctx) {
      const listeners = new Set();
      let state = { mode: "dsh", view: "controller", projects: [], account: undefined }, previous;
      let navigation = 0;
      const publish = patch => { state = {...state, ...patch}; for (const fn of listeners) fn(); };
      const useMode = () => React.useSyncExternalStore(fn => {listeners.add(fn);return () => listeners.delete(fn);}, () => state);
      const api = async (path, data) => {
        const r = await fetch("amr-test-work/api/" + path, {method:data===undefined?"GET":"POST",headers:{"x-hikwork-client":"1","Content-Type":"application/json"},body:data===undefined?undefined:JSON.stringify(data)});
        const result = await r.json();
        if (!r.ok) throw new Error(result.error ?? "无法连接工作台");
        return result;
      };
      const showPage = (view, addProject = false) => { navigation++; publish({view, addProject:addProject ? navigation : undefined}); ctx.layout.selectPanel("amr-test-work"); };
      const refresh = async () => {
        const s = await api("navigation");
        publish({projects:s.projects, account:s.account, newTodos:s.newTodos ?? 0});
        return s;
      };
      const openController = async (attempt = 0, request = ++navigation) => {
        try {
          const s = await refresh(), p = s.projects.find(p => p.controller);
          if (state.mode !== "amr" || navigation !== request) return;
          if (s.botAuthenticated && p?.chatSessionId) {
            publish({view:"controller"});
            ctx.uiWorkspace.openSession(p.chatSessionId);
          } else showPage("controller");
        } catch {
          if (state.mode !== "amr" || navigation !== request) return;
          // On cold boot the session list can arrive after the plugin. Retry
          // briefly, but never replace a page the user selected meanwhile.
          if (attempt < 4) setTimeout(()=>{if(navigation===request)void openController(attempt+1,request);},1000);
          else showPage("controller");
        }
      };
      function switchMode(mode) {
        if (state.mode === mode) return;
        if (mode === "amr") {
          previous = {panel:ctx.layout.panelInfo.getSnapshot().activePanelId, ...ctx.uiWorkspace.selection.getSnapshot()};
          publish({mode});
          showPage("controller");
          void refresh().catch(()=>{});
        } else {
          navigation++;
          publish({mode});
          const saved = previous;
          if (saved?.sessionId) {
            ctx.uiWorkspace.replaceMain(saved.subagentAddress ?? saved.sessionId, new AbortController().signal, "preserve");
            ctx.layout.selectPanel(saved.panel ?? null);
          } else {ctx.uiWorkspace.clearMain();ctx.layout.selectPanel(saved?.panel ?? null);}
        }
      }
      function Tabs() {
        const mode = useMode().mode;
        return h("div", {role:"tablist", "aria-label":"工作模式",style:{display:"flex",gap:2,padding:4,background:"var(--dsw-alias-bg-base, #eef1f6)",borderRadius:12,WebkitAppRegion:"no-drag"}},
          ...[["dsh","DSH"],["amr","Work"]].map(([id,label]) => h("button", {key:id,role:"tab","aria-selected":mode===id,onClick:()=>switchMode(id),style:{border:0,borderRadius:9,padding:"6px 20px",cursor:"pointer",font:"600 12px system-ui",color:mode===id?"var(--dsw-alias-text-primary, #242424)":"#767676",boxShadow:mode===id?"0 1px 4px #00000012":"none",background:mode===id?"var(--dsw-alias-bg-base, white)":"transparent"}},label)));
      }
      function Panel() {
        const {view,account,addProject,mode} = useMode();
        const activePanel = React.useSyncExternalStore(ctx.layout.panelInfo.subscribe, () => ctx.layout.panelInfo.getSnapshot().activePanelId);
        if (mode !== "amr" || activePanel !== "amr-test-work") return null;
        return h("div",{style:{height:"100%",display:"flex",flexDirection:"column",minHeight:0}},
          h("header",{"aria-hidden":true,style:{height:48,flexShrink:0}}),
          h("iframe",{key:view+":"+(account?.username??"")+":"+(addProject??""),src:"amr-test-work/?embedded=1&view="+encodeURIComponent(view)+(addProject ? "&addProject="+addProject : ""),title:"amr-test-work 智能测试工作台",style:{width:"100%",flex:1,minHeight:0,border:0}}));
      }
      function Overlay() {
        return h("div",{style:{position:"fixed",top:6,left:"50%",transform:"translateX(-50%)",zIndex:70,display:"flex",WebkitAppRegion:"no-drag"}},h(Tabs));
      }
      ctx.slots.inject("main", () => ctx.slots.register({name:"main",key:"amr-test-work"},Panel));
      ctx.slots.inject("shell.overlay", () => ctx.slots.register({name:"shell.overlay",id:"amr-test-work-switch"},Overlay));
      // DSH 0.2.1-rc.5 has a single owner for sidebar child slots. Decorate the
      // existing entry so its native children, injected hooks and lifetime survive.
      const decorate = (slot, wrap) => ctx.slots.inject(slot, () => {
        let entry, original, decorated;
        const activate = () => {
          if (entry) return;
          entry = ctx.slots.entries(slot)[0];
          if (entry) { original = entry.component; decorated = wrap(original); entry.component = decorated; }
        };
        const unsubscribe = ctx.slots.subscribe(slot, activate);
        activate();
        return () => {unsubscribe(); if (entry?.component === decorated) entry.component = original;};
      });
      decorate("sidebar", NativeSidebar => {
        function Sidebar(props) {
          const {mode,view,account,logoutError,loggingOut,newTodos} = useMode();
          const panels = props.usePanels(x=>x), pins=props.useEntryPins(x=>x), actions=props.useEntryActions(x=>x), panel=props.usePanelInfo(x=>x);
          const entries = [["controller","主控 Agent"],["messages","消息"],["todos","待办事项"],["runs","执行记录"],["projects","项目管理"],["calendar","日历与会议"],["documents","云文档"],["bots","HikBot"],["settings","设置"]].map(([id,label])=>({id,label}));
          return h(NativeSidebar,{...props,
            usePanels: selector=>selector(mode==="amr"?entries:panels),
            useEntryPins: selector=>selector(mode==="amr"?[]:pins),
            useEntryActions: selector=>selector(mode==="amr"?false:actions),
            usePanelInfo: selector=>selector(mode==="amr"?{activePanelId:view}:panel),
            startSession: mode==="amr"?()=>void openController():props.startSession,
            selectPanel: mode==="amr"?showPage:props.selectPanel,
            renderSlot: (name, options, selection)=>mode==="amr" && name==="sidebar.panellist"
              ? (selection?.only === "todos" && newTodos > 0
                ? h("span",{className:"amr-todo-marker",style:{display:"contents"}},
                    h("style",null,`button:has(.amr-todo-marker){position:relative;${props.collapsed ? "" : "padding-right:48px!important"}}`),
                    props.collapsed && h("span",{style:{fontSize:11}},"待办"),
                    h("span",{className:"amr-todo-badge","aria-label":newTodos+" 项新增待办",style:{position:"absolute",right:props.collapsed?-6:8,top:props.collapsed?-6:"50%",transform:props.collapsed?undefined:"translateY(-50%)",background:"#de493e",color:"white",borderRadius:12,minWidth:20,padding:"0 5px",fontSize:11,lineHeight:"20px",textAlign:"center"}},newTodos))
                : props.collapsed ? h("span",{style:{fontSize:11}},entries.find(e=>e.id===selection?.only)?.label.slice(0,2)) : null)
              : mode==="amr" && name==="sidebar.settings" ? h("div",{style:{display:"flex",alignItems:"center",gap:8,padding:8}},
              h("button",{onClick:()=>showPage("settings"),title:account?.username ?? "登录 OA",style:{border:0,background:"transparent",color:"inherit",flex:1,textAlign:"left",overflow:"hidden",textOverflow:"ellipsis"}},account?.username ?? "登录 OA"),
              account && h("button",{disabled:loggingOut,onClick:async()=>{publish({loggingOut:true,logoutError:undefined});try{await api("logout",{});await refresh();showPage("settings");}catch(e){publish({logoutError:e.message});}finally{publish({loggingOut:false});}},title:"退出当前 OA 登录",style:{border:0,background:"transparent",color:"inherit"}},"退出登录"),logoutError && h("span",{role:"alert"},logoutError)) : props.renderSlot(name,options,selection),
            t: (key,...args)=>mode==="amr"&&["session.new","session.new.label"].includes(key)?"打开主控对话":props.t(key,...args),
          });
        }
        return Sidebar;
      });
      decorate("sidebar.workspaces", NativeWorkspaces => {
        function Workspaces(props) {
          const {mode,projects} = useMode(), snapshot = props.useWorkspaces(x=>x), sessions = props.useSessions(x=>x);
          const shortcuts = props.useWorkspaceShortcuts(x=>x);
          React.useEffect(() => {
            if (mode === "amr" && shortcuts.addRequested) {props.closeAddWorkspace();showPage("projects", true);}
          }, [mode, shortcuts.addRequested]);
          const ids = new Set(projects.flatMap(p=>[p.assistant.workspaceId,p.target.kind === "local" ? p.target.workspaceId : undefined]));
          const controller = projects.find(p=>p.controller);
          const filtered = React.useMemo(()=>({...snapshot,items:snapshot.items.filter(p=>ids.has(p.workspaceId))}),[snapshot,projects]);
          const filteredSessions = React.useMemo(()=>{
            const members = new Set(filtered.items.flatMap(p=>p.sessionIds));
            return {...sessions,ids:sessions.ids.filter(id=>members.has(id)),byId:Object.fromEntries(Object.entries(sessions.byId).filter(([id])=>members.has(id)))};
          },[filtered,sessions]);
          return h(NativeWorkspaces,{...props,
            useWorkspaces:select=>select(mode === "amr" ? filtered : snapshot),
            useSessions:select=>select(mode === "amr" ? filteredSessions : sessions),
            useWorkspaceShortcuts: select=>select(mode === "amr" ? {...shortcuts,addRequested:false} : shortcuts),
            requestAddWorkspace: mode === "amr" ? () => {props.closeAddWorkspace();showPage("projects", true);} : props.requestAddWorkspace,
            actions: mode === "amr" ? {...props.actions,retainAccountKeys:()=>{}} : props.actions,
            startSession: (id,...args)=>mode === "amr" && id===controller?.assistant.workspaceId ? void openController() : props.startSession(id,...args),
            t: (key,...args)=>mode === "amr" && key === "workspace.add" ? "添加项目" : mode === "amr" && key === "actions.newSession.aria" && args[0]?.name === controller?.name ? "打开主控对话" : props.t(key,...args),
          });
        }
        return Workspaces;
      });
      ctx.effect(() => {
        const open = event => {
          if (event.origin !== location.origin || !["amr-test-work/open-session", "amr-test-work/todos-seen"].includes(event.data?.type)) return;
          if (![...document.querySelectorAll('iframe[title="amr-test-work 智能测试工作台"]')].some(f=>f.contentWindow===event.source)) return;
          if (event.data.type === "amr-test-work/todos-seen") {void refresh().catch(()=>{});return;}
          if (typeof event.data.sessionId === "string") {navigation++; publish({view:"controller"});ctx.uiWorkspace.openSession(event.data.sessionId);void refresh().catch(()=>{}); }
        };
        window.addEventListener("message",open);
        return ()=>window.removeEventListener("message",open);
      });
      ctx.effect(() => {
        const timer = setInterval(()=>{if(state.mode === "amr")void refresh().catch(()=>{});},3000);
        return ()=>{navigation++;publish({mode:"dsh"});clearInterval(timer);};
      });
      queueMicrotask(()=>switchMode("amr"));
    }
    return {apply:install, inject:["slots","layout","uiWorkspace"]};
  },
});
