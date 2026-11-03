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
      const showPage = (view, addProject = false, projectId) => { navigation++; publish({view, projectId, addProject:addProject ? navigation : undefined}); ctx.layout.selectPanel("amr-test-work"); };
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
        const {view,account,addProject,mode,projectId} = useMode();
        const activePanel = React.useSyncExternalStore(ctx.layout.panelInfo.subscribe, () => ctx.layout.panelInfo.getSnapshot().activePanelId);
        if (mode !== "amr" || activePanel !== "amr-test-work") return null;
        return h("div",{style:{height:"100%",display:"flex",flexDirection:"column",minHeight:0}},
          h("header",{"aria-hidden":true,style:{height:48,flexShrink:0}}),
          h("iframe",{key:view+":"+(account?.username??"")+":"+(addProject??"")+":"+(projectId??""),src:"amr-test-work/?embedded=1&view="+encodeURIComponent(view)+(projectId ? "&project="+encodeURIComponent(projectId) : "")+(addProject ? "&addProject="+addProject : ""),title:"amr-test-work 智能测试工作台",style:{width:"100%",flex:1,minHeight:0,border:0}}));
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
      function ProjectTree(props) {
        const [query, setQuery] = React.useState("");
        const search = React.useRef(null);
        const shortcuts = props.useWorkspaceShortcuts(x=>x);
        React.useEffect(()=>{if(shortcuts.searchRequest) search.current?.focus();},[shortcuts.searchRequest]);
        const workspaces = props.useWorkspaces(x=>x), sessions = props.useSessions(x=>x);
        const archived = new Set(workspaces.archivedSessionIds ?? []);
        const matches = text => String(text ?? "").toLowerCase().includes(query.trim().toLowerCase());
        const members = id => (workspaces.items.find(w=>w.workspaceId===id)?.sessionIds ?? [])
          .filter(id=>!archived.has(id)).map(id=>sessions.byId[id]).filter(Boolean);
        const title = s => s.title?.trim() || "新会话";
        const renderSessions = (rows, showAll) => rows.filter(s=>showAll || matches(title(s))).map(s=>h("button",{
          key:s.id, className:"amr-project-session", title:title(s),
          "aria-current":s.retainedBy?.mainView ? "page" : undefined,
          onClick:()=>props.open(s.id),
        },s.running ? "◌ " : "",title(s)));
        return h("section",{className:"amr-project-tree","aria-label":"项目工作区"},
          h("style",null,`
            .amr-project-tree{padding:8px;min-height:0;overflow:auto;color:var(--dsw-alias-label-primary,#263246);font:13px system-ui}
            .amr-project-tree *{box-sizing:border-box}.amr-project-tree header{display:flex;align-items:center;justify-content:space-between;color:var(--dsw-alias-label-tertiary,#7d8795);margin:0 0 8px;padding:0 4px}
            .amr-project-tree button{font:inherit;color:inherit;background:transparent;border:0;border-radius:6px;padding:6px 8px;cursor:pointer;text-align:left;max-width:100%}
            .amr-project-tree button:hover,.amr-project-tree summary:hover{background:var(--dsw-alias-interactive-bg-hover,#e9edf3)}
            .amr-project-tree input{width:100%;min-width:0;background:var(--dsw-alias-bg-base,#fff);border:1px solid var(--dsw-alias-border-l4,#dfe5ed);border-radius:6px;padding:6px 8px;color:inherit;font:inherit;margin-bottom:8px}
            .amr-project-tree summary{cursor:pointer;border-radius:6px;padding:8px 4px;overflow-wrap:anywhere}.amr-project-tree summary>span{font-weight:550}
            .amr-project-contents{margin-left:9px;padding-left:9px;border-left:1px solid var(--dsw-alias-border-l4,#dfe5ed)}
            .amr-project-links{display:flex;flex-wrap:wrap;gap:2px}.amr-project-links button{font-size:12px;color:var(--dsw-alias-label-secondary,#667389)}
            .amr-project-role{margin:4px 0}.amr-project-role>summary{font-size:12px}.amr-project-role small{display:block;overflow-wrap:anywhere;padding:4px 8px;color:var(--dsw-alias-label-tertiary,#7d8795);font-size:11px}
            .amr-project-session{display:block;width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.amr-project-session[aria-current=page]{background:var(--dsw-alias-interactive-bg-hover,#e9edf3)}
          `),
          h("header",null,h("span",null,"工作区"),h("button",{onClick:props.requestAddWorkspace,"aria-label":"添加项目",title:"添加项目"},"＋")),
          h("input",{ref:search,type:"search",value:query,onChange:e=>setQuery(e.target.value),placeholder:"搜索项目或对话","aria-label":"搜索项目或对话"}),
          ...props.projects.map(p=>{
            const assistant = members(p.assistant.workspaceId);
            const target = !p.controller && p.target.kind === "local" ? members(p.target.workspaceId) : [];
            const projectMatch = matches(p.name) || matches(p.assistant.name) || (!p.controller && matches(p.target.name));
            if (!projectMatch && ![...assistant,...target].some(s=>matches(title(s)))) return null;
            return h("details",{key:p.id ?? p.assistant.workspaceId,"data-project-id":p.id ?? p.assistant.workspaceId,...(query ? {open:true} : {})},
              h("summary",null,h("span",null,p.name ?? "主控 Agent")),
              h("div",{className:"amr-project-contents"},
                p.controller ? h("button",{onClick:props.openController},"打开主控对话") : h("div",{className:"amr-project-links"},
                  h("button",{onClick:()=>props.showProject(p)},"项目设置"),
                  h("button",{onClick:()=>props.showProject(p,"todos")},"待办事项"),
                  h("button",{onClick:()=>props.showProject(p,"runs")},"执行记录")),
                p.controller ? renderSessions(assistant,projectMatch) : [
                  h("details",{key:"assistant",className:"amr-project-role","data-project-role":"assistant",...(query ? {open:true} : {})},
                    h("summary",null,"项目助理"),
                    h("small",null,p.assistant.name),
                    h("div",{className:"amr-project-links"},h("button",{onClick:()=>props.showProject(p,"project-assistant")},"助理设置"),
                      h("button",{disabled:!workspaces.items.some(w=>w.workspaceId===p.assistant.workspaceId),onClick:()=>props.startSession(p.assistant.workspaceId)},"新建助理对话")),
                    renderSessions(assistant,projectMatch)),
                  h("details",{key:"target",className:"amr-project-role","data-project-role":"target",...(query ? {open:true} : {})},
                    h("summary",null,"执行目标 · ",p.target.name),
                    h("small",null,p.target.kind === "local" ? workspaces.items.find(w=>w.workspaceId===p.target.workspaceId)?.path : "云端 Agent"),
                    p.target.kind === "local" ? h("button",{disabled:!workspaces.items.some(w=>w.workspaceId===p.target.workspaceId),onClick:()=>props.startSession(p.target.workspaceId)},"新建执行对话") : h("button",{onClick:()=>props.showProject(p,"runs")},"查看云端执行记录"),
                    renderSessions(target,projectMatch))]));
          }),
          !props.projects.length && h("p",null,"添加项目后，在项目内查看助理和执行目标。"));
      }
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
          return h(mode === "amr" ? ProjectTree : NativeWorkspaces,{...props, projects,
            showProject:(p,view="project-settings")=>showPage(view,false,p.id),
            openController,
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
