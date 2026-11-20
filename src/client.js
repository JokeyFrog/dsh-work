window.__ModuleLoader__.load({
  id: "dsh-amr-test-work",
  factory: (require) => {
    const React = require("react"), h = React.createElement;
    const {HoverCard, HoverCardGroup, Menu, MenuItemButton, Tooltip, MarkdownText, IconFolderOpenRegular, IconFolderCloseRegular,
      IconTriangleRightFillRegular, IconNewChatOutlineRegular, IconEllipsisOutlineRegular, IconQueueOutlineRegular,
      IconChecklistOutlineRegular, IconAgentPresetOutlineRegular, IconClockOutlineRegular, IconAlarmClockOutlineRegular,
      IconDeliverDocRegular, IconSettingsOutlineRegular, Button} = require("@deepseek-ai/dsh-client-ui-primitives");
    const navigationGlyph = (props, children) => h("svg",{...props,width:props.size ?? 16,height:props.size ?? 16,viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",strokeWidth:1.6,strokeLinecap:"round",strokeLinejoin:"round","aria-hidden":true},...children);
    const MemoryIcon = props => navigationGlyph(props,[h("path",{key:"spine",d:"M12 7v14"}),h("path",{key:"pages",d:"M3 18h5a4 4 0 0 1 4 3 4 4 0 0 1 4-3h5V3h-5a4 4 0 0 0-4 3 4 4 0 0 0-4-3H3z"})]);
    const BotIcon = props => navigationGlyph(props,[h("rect",{key:"head",x:4,y:7,width:16,height:13,rx:3}),h("path",{key:"antenna",d:"M12 3v4M9 3h3M1 13h3m16 0h3M9 17h6"}),h("circle",{key:"left-eye",cx:9,cy:12,r:1}),h("circle",{key:"right-eye",cx:15,cy:12,r:1})]);
    const CastIcon = props => navigationGlyph(props,[h("rect",{key:"screen",x:3,y:3,width:18,height:13,rx:2}),h("path",{key:"cast",d:"M7 21h10M12 16v5M9 9l3-3 3 3M12 6v7"})]);
    const UpdateIcon = props => navigationGlyph(props,[h("path",{key:"download",d:"M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"})]);
    const LogoutIcon = props => navigationGlyph(props,[h("path",{key:"door",d:"M9 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4"}),h("path",{key:"exit",d:"M9 12h12m-4-4 4 4-4 4"})]);
    const menuIcons = {memory:MemoryIcon, messages:IconQueueOutlineRegular, todos:IconChecklistOutlineRegular, controller:IconAgentPresetOutlineRegular,
      runs:IconClockOutlineRegular, calendar:IconAlarmClockOutlineRegular, documents:IconDeliverDocRegular,
      bots:BotIcon, cast:CastIcon, settings:IconSettingsOutlineRegular};
    const workPanels = [["messages","消息"],["todos","待办事项"],["memory","记忆中心"],["controller","主控配置"],["runs","执行记录"],["calendar","日历与会议"],["documents","云文档"],["bots","HikBot"],["cast","会议室投屏"],["settings","设置"]];
    function install(ctx) {
      const listeners = new Set();
      let state = { mode: "dsh", view: "todos", projects: [], account: undefined }, previous;
      let navigation = 0;
      let transcriptCache, controllerInput, historyScroll;
      const publish = patch => { state = {...state, ...patch}; for (const fn of listeners) fn(); };
      const useMode = () => React.useSyncExternalStore(fn => {listeners.add(fn);return () => listeners.delete(fn);}, () => state);
      // DSH 0.2.2 renders panel glyphs through its own sidebar.panel.icon
      // factory. Register the actual child entries instead of relying on the
      // SidebarRoot renderSlot prop, which that factory never receives.
      for (const [id,label] of workPanels) ctx.slots.inject("sidebar.panellist", () =>
        ctx.slots.register({name:"sidebar.panellist",id,label}, function WorkNavigationIcon({size=16}) {
          const {newTodos,mode}=useMode();
          if(mode!=="amr") return null;
          const icon=h(menuIcons[id],{size,"aria-hidden":true,"data-amr-navigation-icon":id,style:{width:size,height:size,flexShrink:0}});
          if(id!=="todos" || !newTodos) return icon;
          return h("span",{className:"amr-todo-marker",style:{display:"contents"}},
            h("style",null,`button:has(.amr-todo-marker){position:relative;${size>16?"":"padding-right:48px!important"}}`),icon,
            h("span",{className:"amr-todo-badge","aria-label":newTodos+" 项新增待办",style:{position:"absolute",right:size>16?-6:8,top:size>16?-6:"50%",transform:size>16?undefined:"translateY(-50%)",background:"var(--dsw-alias-state-error-primary,#de493e)",color:"#fff",borderRadius:12,minWidth:20,padding:"0 5px",fontSize:12,lineHeight:"20px",textAlign:"center"}},newTodos));
        }));
      const api = async (path, data) => {
        const readOnly = data === undefined || path === "controller/transcript" || path === "sessions/harness" || path === "sessions/harness/files";
        const body = data === undefined ? undefined : JSON.stringify(data);
        for (let attempt = 0; ; attempt++) {
          try {
            const r = await fetch("amr-test-work/api/" + path, {method:data===undefined?"GET":"POST",headers:{"x-hikwork-client":"1","Content-Type":"application/json"},body});
            const result = await r.json();
            if (!r.ok) throw Object.assign(new Error(result.error ?? "工作台请求失败"), {
              status:r.status, code:result.code, missingPackage:result.missingPackage,
            });
            return result;
          } catch (error) {
            if (!(error instanceof TypeError)) throw error;
            if (!readOnly || attempt > 0) throw new Error(readOnly
              ? "与本地工作台的连接中断，请检查 DSH 是否正在运行。"
              : "与本地工作台的连接中断，操作结果尚未确认。请刷新核对后再试。");
            await new Promise(resolve => setTimeout(resolve,350));
          }
        }
      };
      const saveOriginal = async (route, fallback) => {
        const url = new URL("amr-test-work/api/" + route, location.href).href;
        const response = await fetch(url, {method:"GET",headers:{"x-hikwork-client":"1"},signal:AbortSignal.timeout(180000)});
        if (!response.ok) { const result=await response.json().catch(()=>({})); throw Error(result.error ?? "文件下载失败，请重试。"); }
        const encoded = response.headers.get("Content-Disposition")?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
        let name = fallback;
        try { if (encoded) name=decodeURIComponent(encoded); } catch {}
        if (ctx.fileActions) return ctx.fileActions.save({url,name,read:()=>response.blob()},"download");
        const blobUrl=URL.createObjectURL(await response.blob()), anchor=document.createElement("a");
        anchor.href=blobUrl; anchor.download=name; document.body.append(anchor); anchor.click(); anchor.remove();
        setTimeout(()=>URL.revokeObjectURL(blobUrl),60000);
        return {status:"requested"};
      };
      let castBusy = false, castRequest = 0;
      const browserCast = !window.dshDesktop?.fileActions;
      const closeCast = () => {
        if (["starting","installing"].includes(state.cast?.phase)) return;
        castRequest++; castBusy = false; publish({cast:undefined});
      };
      const castAvailability = status => ({status, phase:status.supported && status.downloadAvailable ? "ready" : "unavailable"});
      const runCast = async (action = "check") => {
        if (castBusy) return;
        castBusy = true;
        const request = ++castRequest;
        let status = state.cast?.status;
        if (browserCast) {
          publish({cast:{browser:true,status,phase:action==="check" ? "checking" : "installing"}});
          try {
            if(action==="check") {
              status=await api("cast/portable-status");
              if(request===castRequest)publish({cast:{browser:true,status,phase:status.available ? "ready" : "unavailable"}});
            } else {
              await saveOriginal("cast/portable-download",status?.fileName ?? "AmrMeetingCast.exe");
              if(request===castRequest)publish({cast:{browser:true,status,phase:"downloaded"}});
            }
          } catch(error) {if(request===castRequest)publish({cast:{browser:true,status,phase:"error",action,error:error.message}});}
          finally {if(request===castRequest)castBusy=false;}
          return;
        }
        publish({cast:{status,phase:action === "check" ? "checking" : action === "download" ? "installing" : "starting"}});
        try {
          if (action === "check") {
            status = await api("cast/status");
            if (request !== castRequest) return;
            if (!status.supported || !status.installed) { publish({cast:castAvailability(status)}); return; }
            action = "start";
            publish({cast:{status,phase:"starting"}});
          }
          // download-online owns installation AND launch; never issue a second start.
          await api(action === "download" ? "cast/download-online" : "cast/start", {});
          if (request === castRequest) publish({cast:undefined});
        } catch (error) {
          if (request !== castRequest) return;
          if (action === "start" && (error.missingPackage || error.code === "MISSING_PACKAGE")) {
            try {
              status = await api("cast/status");
              if (request === castRequest) publish({cast:castAvailability(status)});
            } catch (failure) {
              if (request === castRequest) publish({cast:{phase:"error",action:"check",error:failure.message}});
            }
          } else publish({cast:{status,phase:"error",action,error:error.message}});
        } finally {
          if (request === castRequest) castBusy = false;
        }
      };
      const openProject = () => {navigation++;publish({projectOpen:true,projectHeight:520});};
      const showPage = (view, projectId, todoFilter) => {
        if (view === "cast") {
          if (!state.cast) void runCast();
          return;
        }
        navigation++; publish({view, projectId, todoFilter, todoOpening:view === "todos" ? navigation : undefined}); ctx.layout.selectPanel("amr-test-work");
      };
      const refresh = async () => {
        const s = await api("navigation");
        const nextController = s.projects.find(p=>p.controller);
        if (state.account?.username !== s.account?.username) { transcriptCache = undefined; historyScroll = undefined; publish({continuousSession:undefined}); }
        const selected = ctx.uiWorkspace.selection.getSnapshot().sessionId;
        if (state.mode === "amr" && state.continuousSession === selected && nextController?.chatSessionId && selected !== nextController.chatSessionId && !controllerInput?.busy) {
          publish({continuousSession:nextController.chatSessionId});
          ctx.uiWorkspace.replaceMain(nextController.chatSessionId, new AbortController().signal, "preserve");
        }
        publish({projects:s.projects, account:s.account, newTodos:s.newTodos ?? 0, update:s.update});
        return s;
      };
      const openController = async (attempt = 0, request = ++navigation) => {
        try {
          const s = await refresh(), p = s.projects.find(p => p.controller);
          if (state.mode !== "amr" || navigation !== request) return;
          if (s.botAuthenticated && p?.chatSessionId) {
            publish({view:"controller",continuousSession:p.chatSessionId});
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
          showPage("todos");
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
        return h("div", {className:"amr-mode-tabs","data-mode":mode,role:"tablist", "aria-label":"工作模式",style:{display:"grid",gridTemplateColumns:"repeat(2,minmax(0,1fr))",width:132,alignItems:"center",gap:2,padding:2,background:"var(--dsw-alias-bg-module-platform, #f5f6f7)",border:0,borderRadius:"var(--dsw-radius-md,12px)",WebkitAppRegion:"no-drag"}},
          ...[["dsh","DSH"],["amr","Work"]].map(([id,label]) => h("button", {key:id,role:"tab","aria-selected":mode===id,onClick:()=>switchMode(id),style:{border:".5px solid "+(mode===id?"var(--dsw-alias-border-l3,#0000001f)":"transparent"),borderRadius:"var(--dsw-radius-sm,8px)",height:28,padding:"0 12px",cursor:"pointer",font:"400 14px/20px var(--dsw-font-family, system-ui)",fontWeight:mode===id?600:400,color:mode===id?"var(--dsw-alias-label-primary, #0f1115)":"var(--dsw-alias-label-tertiary, #86909c)",background:mode===id?"var(--dsw-alias-bg-layer-3, #ffffff)":"transparent"}},label)));
      }
      function Panel() {
        const {view,account,mode,projectId,todoFilter,todoOpening} = useMode();
        const activePanel = React.useSyncExternalStore(ctx.layout.panelInfo.subscribe, () => ctx.layout.panelInfo.getSnapshot().activePanelId);
        const frameKey=view+":"+(account?.username??"")+":"+(projectId??"")+":"+(todoOpening??"");
        const [ready,setReady]=React.useState(""),[attempt,setAttempt]=React.useState(0);
        const loaded=ready===frameKey+":"+attempt;
        if (mode !== "amr" || activePanel !== "amr-test-work") return null;
        return h("div",{style:{height:"100%",display:"flex",flexDirection:"column",minHeight:0,position:"relative"}},
          h("header",{"aria-hidden":true,style:{height:48,flexShrink:0}}),
          h("iframe",{key:frameKey+":"+attempt,onLoad:()=>setReady(frameKey+":"+attempt),src:"amr-test-work/?embedded=1&view="+encodeURIComponent(view)+(projectId ? "&project="+encodeURIComponent(projectId) : "")+(todoFilter ? "&todoFilter="+todoFilter : ""),title:"amr-test-work 智能测试工作台",style:{width:"100%",flex:1,minHeight:0,visibility:loaded?"visible":"hidden",border:0}}),
          !loaded && h("div",{role:"status",style:{position:"absolute",inset:"48px 0 0",display:"grid",placeContent:"center",gap:12,textAlign:"center",color:"var(--dsw-alias-label-primary,#333)"}},
            h("span",null,"正在加载工作台…"),h("button",{onClick:()=>setAttempt(value=>value+1)},"重新加载")));
      }
      function CastDialog() {
        const {cast} = useMode(), dialog = React.useRef(null), primary = React.useRef(null);
        const open = !!cast;
        React.useEffect(() => {
          if (!open) return;
          const previousFocus = document.activeElement, node = dialog.current;
          node.showModal();
          return () => {
            node.close();
            const target = previousFocus?.isConnected && previousFocus !== document.body ? previousFocus
              : document.querySelector('[aria-label="工作模式"] [aria-selected="true"]');
            target?.focus();
          };
        }, [open]);
        React.useEffect(() => { if (open) (primary.current ?? dialog.current)?.focus(); }, [open,cast?.phase]);
        if (!cast) return null;
        const busy = ["checking","starting","installing"].includes(cast.phase);
        const locked = ["starting","installing"].includes(cast.phase);
        const action = ["ready","downloaded"].includes(cast.phase) ? "download" : cast.phase === "error" ? cast.action : undefined;
        const unavailable = cast.status?.message ?? "暂未提供当前系统的投屏组件，当前无法在线下载。";
        const description = cast.browser
          ? cast.phase==="checking" ? "正在检查投屏程序…"
            : cast.phase==="installing" ? "正在准备下载投屏程序…"
            : cast.phase==="downloaded" ? "已交给浏览器下载。请在需要投屏的 Windows 电脑打开下载的程序。"
            : cast.phase==="unavailable" ? "投屏程序尚未发布，请稍后重试。"
            : cast.phase==="error" ? "下载未完成，请检查下方错误后重试。"
            : "下载后在需要投屏的 Windows 电脑打开程序，无需安装 DSH。适用于 Windows 10/11（x86/x64）。"
          : cast.phase === "checking" ? "正在检查本机投屏组件…"
          : cast.phase === "starting" ? "正在启动投屏…"
          : cast.phase === "installing" ? "正在从公司 GitLab 下载并安装，完成后将自动启动投屏，请稍候。"
          : cast.phase === "unavailable" ? unavailable
          : cast.phase === "error" ? "操作未完成，请检查下方错误后重试。"
          : "本机尚未安装投屏组件。点击下方按钮，从公司 GitLab 下载并安装后自动启动投屏。";
        return h("dialog",{ref:dialog,tabIndex:-1,role:"dialog","aria-modal":true,"aria-labelledby":"amr-cast-title","aria-describedby":"amr-cast-description","aria-busy":busy,className:"amr-cast-dialog",onCancel:event=>{event.preventDefault();closeCast();}},
          h("style",null,`
            .amr-cast-dialog{box-sizing:border-box;width:min(440px,calc(100vw - 32px));max-height:calc(100dvh - 32px);overflow:auto;margin:auto;padding:24px;border:1px solid var(--dsw-alias-border-l3,#0000001f);border-radius:var(--dsw-radius-lg,16px);background:var(--dsw-alias-bg-layer-1,Canvas);color:var(--dsw-alias-label-primary,CanvasText);font:14px/22px var(--dsw-font-family,system-ui);box-shadow:0 16px 64px #0003;-webkit-app-region:no-drag}
            .amr-cast-dialog::backdrop{background:#0006}.amr-cast-dialog h2{font:600 20px/28px var(--dsw-font-family,system-ui);margin:0 0 12px}.amr-cast-dialog p{margin:0;color:var(--dsw-alias-label-secondary,#61666b);overflow-wrap:anywhere}
            .amr-cast-dialog [role=alert]{margin-top:12px;color:var(--dsw-alias-state-error-primary,#b42318)}.amr-cast-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;margin-top:24px}
            .amr-cast-actions button{min-height:36px;padding:6px 14px;border:1px solid var(--dsw-alias-border-l3,#0000001f);border-radius:var(--dsw-radius-md,12px);font:inherit;cursor:pointer;background:var(--dsw-alias-bg-layer-1,Canvas);color:inherit}.amr-cast-actions button[data-primary]{background:var(--dsw-alias-label-primary,CanvasText);color:var(--dsw-alias-bg-layer-1,Canvas);border-color:transparent}
            .amr-cast-actions button:hover:not(:disabled){filter:brightness(.94)}.amr-cast-actions button:disabled{opacity:.5;cursor:wait}
          `),
          h("h2",{id:"amr-cast-title"},"会议室投屏"),
          h("p",{id:"amr-cast-description",role:busy ? "status" : undefined,"aria-live":"polite"},description),
          cast.error && h("p",{role:"alert"},cast.error),
          h("div",{className:"amr-cast-actions"},
            h("button",{type:"button",disabled:locked,onClick:closeCast},["unavailable","downloaded"].includes(cast.phase) ? "关闭" : "取消"),
            action && h("button",{ref:primary,type:"button","data-primary":true,disabled:busy,onClick:()=>void runCast(action)},cast.browser
              ? action==="check" ? "重试" : cast.phase==="downloaded" ? "再次下载" : "下载 Windows 投屏程序"
              : action === "download" ? cast.phase === "error" ? "重试下载并投屏" : "下载并投屏" : action === "start" ? "重试投屏" : "重试")));
      }
      function ProjectDialog() {
        const {projectOpen,projectHeight} = useMode(), dialog=React.useRef(null);
        React.useEffect(()=>{
          if(!projectOpen)return;
          const previousFocus=document.activeElement, node=dialog.current;
          node.showModal();
          return ()=>{node.close();if(previousFocus?.isConnected)previousFocus.focus({preventScroll:true});};
        },[projectOpen]);
        if(!projectOpen)return null;
        return h("dialog",{ref:dialog,className:"amr-project-dialog",style:{height:"min("+projectHeight+"px,calc(100dvh - 48px))"},"aria-label":"新建项目",onCancel:event=>{event.preventDefault();publish({projectOpen:false});}},
          h("iframe",{src:"amr-test-work/?embedded=1&createProject=1",title:"新建项目配置"}));
      }
      const installUpdate = async () => {
        if(!state.update?.currentVersion)return;
        if (["downloading","installing"].includes(state.update.phase)) { publish({updateOpen:true}); return; }
        publish({updateOpen:true,update:{...state.update,phase:"checking",error:undefined}});
        try { publish({update:await api("updates/install",{})}); }
        catch (error) { publish({update:{...state.update,phase:"error",error:error.message}}); }
      };
      function UpdateButton() {
        const {update}=useMode();
        if(!update?.currentVersion)return null;
        const busy=["downloading","installing"].includes(update.phase);
        const label=update.phase==="ready" ? "待重启" : update.phase==="checking" ? "检查中" : busy ? "更新中" : update.phase==="error" ? "重试更新"
          : update.latestVersion ? "更新至 v"+update.latestVersion : "v"+update.currentVersion;
        const action=update.phase==="ready" ? "已准备 v"+update.latestVersion+"，重启后生效，点击检查并更新到最新版" : update.latestVersion ? "更新工作台至 "+update.latestVersion
          : "工作台当前版本 "+update.currentVersion+"，检查并更新到最新版";
        return h(Button,{variant:"outline",className:"amr-update-button","data-available":!!update.latestVersion,
          title:action,"aria-label":action,disabled:busy,onClick:()=>void installUpdate()},
          update.latestVersion && h(UpdateIcon,{size:14}),h("span",null,label));
      }
      function UpdateDialog() {
        const {updateOpen,update} = useMode(), dialog=React.useRef(null);
        React.useEffect(()=>{
          if(!updateOpen)return;
          const previous=document.activeElement, node=dialog.current;
          node.showModal();
          return ()=>{node.close();if(previous?.isConnected)previous.focus();};
        },[updateOpen]);
        if(!updateOpen || !update)return null;
        const checking=update.phase==="checking", busy=checking || ["downloading","installing"].includes(update.phase);
        const ready=update.phase==="ready", idle=update.phase==="idle";
        const total=update.totalBytes, downloaded=update.downloadedBytes??0;
        const percent=total>0 ? Math.min(100,Math.floor(downloaded/total*100)) : undefined;
        const status=idle ? "检查完成" : ready ? "更新完成" : update.phase==="error" ? "更新未完成" : "正在更新";
        return h("dialog",{ref:dialog,tabIndex:-1,className:"amr-update-dialog","aria-labelledby":"amr-update-title","aria-describedby":"amr-update-description",onCancel:event=>{event.preventDefault();publish({updateOpen:false});}},
          h("div",{className:"amr-update-heading"},
            h("span",{className:"amr-update-symbol","data-ready":ready},ready ? navigationGlyph({size:22},[h("path",{key:"check",d:"m5 12 4 4L19 6"})]) : h(UpdateIcon,{size:22})),
            h("div",null,h("h2",{id:"amr-update-title"},"工作台更新"),h("span",{className:"amr-update-caption"},status))),
          h("div",{className:"amr-update-version"},h("span",null,"v"+update.currentVersion),!checking && update.latestVersion && h(React.Fragment,null,h("span",{"aria-hidden":true},"→"),h("strong",null,"v"+update.latestVersion))),
          h("p",{id:"amr-update-description",role:"status","aria-live":"polite"},ready
            ? "已更新至 "+update.latestVersion+"，重启 DSH 后生效。"
            : checking ? "正在检查最新版本…" : idle ? "当前已是最新稳定版。"
            : update.phase==="downloading" ? "正在下载 "+update.latestVersion+"…"
            : update.phase==="installing" ? "正在校验并安装 "+update.latestVersion+"…"
            : update.latestVersion ? "新版本 "+update.latestVersion : "请重试更新。"),
          busy && !checking && h("div",{className:"amr-update-progress"},
            h("progress",{"aria-label":update.phase==="installing" ? "正在校验并安装" : "更新包下载进度",value:update.phase==="downloading" && total>0 ? downloaded : undefined,max:total>0 ? total : 1}),
            h("span",{className:"amr-update-caption"},update.phase==="installing" ? "正在准备新版本" : percent===undefined ? "正在下载更新包" : "已下载 "+percent+"%")),
          update.error && h("p",{role:"alert"},update.error),
          h("div",{className:"amr-update-actions"},
            h(Button,{variant:"outline",onClick:()=>publish({updateOpen:false})},ready || idle ? "知道了" : busy ? "后台更新" : "关闭"),
            update.phase==="error" && h(Button,{variant:"primary","data-primary":true,onClick:()=>void installUpdate()},"重试更新")));
      }
      function Overlay() {
        return h("div",{style:{position:"fixed",top:8,left:"50%",transform:"translateX(-50%)",zIndex:70,display:"flex",WebkitAppRegion:"no-drag"}},h(Tabs),h(CastDialog),h(UpdateDialog),h(ProjectDialog),h("style",null,`
            [data-composer-card][data-amr-reference-over]{outline:2px dashed var(--dsw-alias-label-secondary,#61666b);outline-offset:2px}
            .amr-project-dialog{box-sizing:border-box;width:min(640px,calc(100vw - 48px));height:min(760px,calc(100dvh - 48px));padding:0;overflow:hidden;margin:auto;border:1px solid var(--dsw-alias-border-l3,#0000001f);border-radius:var(--dsw-radius-lg,16px);background:var(--dsw-alias-bg-layer-1,Canvas);box-shadow:0 16px 64px #0003;-webkit-app-region:no-drag}.amr-project-dialog::backdrop{background:#0006}.amr-project-dialog iframe{display:block;width:100%;height:100%;border:0}
            .amr-update-dialog{box-sizing:border-box;width:min(440px,calc(100vw - 32px));max-height:calc(100dvh - 32px);overflow:auto;padding:24px;margin:auto;border:1px solid var(--dsw-alias-border-l3,#0000001f);border-radius:var(--dsw-radius-lg,16px);background:var(--dsw-alias-bg-layer-1,Canvas);color:var(--dsw-alias-label-primary,CanvasText);font:14px/22px var(--dsw-font-family,system-ui);box-shadow:0 16px 64px #0003;-webkit-app-region:no-drag}
            .amr-update-dialog::backdrop{background:#0006}.amr-update-heading{display:flex;align-items:center;gap:12px;margin-bottom:20px}.amr-update-symbol{display:grid;place-items:center;width:44px;height:44px;flex-shrink:0;border:1px solid var(--dsw-alias-border-l3,#0000001f);border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-layer-2,#f5f6f7);color:var(--dsw-alias-label-secondary,#61666b)}.amr-update-symbol[data-ready=true]{color:var(--dsw-alias-state-success-primary,#18864b)}.amr-update-dialog h2{font:600 18px/26px var(--dsw-font-family,system-ui);margin:0}.amr-update-caption{display:block;font-size:12px;line-height:20px;color:var(--dsw-alias-label-tertiary,#7d8795)}.amr-update-version{display:flex;align-items:center;gap:12px;margin-bottom:16px;padding:12px 14px;background:var(--dsw-alias-bg-layer-2,#f5f6f7);border-radius:var(--dsw-radius-sm,8px);font-variant-numeric:tabular-nums}.amr-update-version>span{color:var(--dsw-alias-label-secondary,#61666b)}.amr-update-dialog p{margin:0;overflow-wrap:anywhere}.amr-update-dialog [role=alert]{margin-top:12px;color:var(--dsw-alias-state-error-primary,#b42318)}.amr-update-progress{margin-top:16px}.amr-update-progress progress{display:block;appearance:none;width:100%;height:6px;margin:0 0 8px;border:0;border-radius:3px;overflow:hidden;accent-color:var(--dsw-alias-label-primary,CanvasText)}.amr-update-progress progress::-webkit-progress-bar{background:var(--dsw-alias-bg-layer-3,#e5e7eb);border-radius:3px}.amr-update-progress progress::-webkit-progress-value{background:var(--dsw-alias-label-primary,#263246);border-radius:3px}.amr-update-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:24px;padding-top:20px;border-top:1px solid var(--dsw-alias-border-l3,#0000001f)}
            .amr-update-actions button{box-sizing:border-box;min-height:36px;padding:6px 14px;border:1px solid var(--dsw-alias-border-l3,#0000001f)!important;border-radius:var(--dsw-radius-md,12px);font:inherit;cursor:pointer;background:var(--dsw-alias-bg-layer-1,Canvas)!important;color:var(--dsw-alias-label-primary,CanvasText)!important}.amr-update-actions button[data-primary]{background:var(--dsw-alias-label-primary,CanvasText)!important;color:var(--dsw-alias-bg-layer-1,Canvas)!important}.amr-update-actions button:hover{filter:brightness(.95)}.amr-update-actions button:focus-visible,.amr-update-button:focus-visible{outline:0;box-shadow:none;text-decoration:underline}
            .amr-update-button{box-sizing:border-box;flex-shrink:0;display:inline-flex;align-items:center;gap:4px!important;height:28px!important;min-height:28px!important;padding:3px 7px!important;border:1px solid var(--dsw-alias-border-l3,#0000001f)!important;border-radius:var(--dsw-radius-sm,8px)!important;font:12px/20px var(--dsw-font-family,system-ui)!important;color:var(--dsw-alias-label-secondary,#61666b)!important;background:transparent!important}.amr-update-button[data-available=true]{color:var(--dsw-alias-state-info-primary,#4d7cfe)!important;border-color:color-mix(in srgb,currentColor 28%,transparent)!important;background:color-mix(in srgb,currentColor 6%,transparent)!important}.amr-update-button:disabled{opacity:.6;cursor:wait}
            .amr-account-actions{display:flex;align-items:center;gap:6px;padding:8px}
            .amr-account-name{flex:1;min-width:0;height:28px;padding:4px 6px;border:0;border-radius:var(--dsw-radius-sm,8px);font:13px/20px var(--dsw-font-family,system-ui);background:transparent;color:var(--dsw-alias-label-primary,CanvasText);white-space:nowrap;text-align:left;overflow:hidden;text-overflow:ellipsis;cursor:pointer}
            .amr-account-actions>.amr-logout-button{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;width:28px!important;min-width:28px!important;height:28px!important;min-height:28px!important;padding:0!important;border:1px solid var(--dsw-alias-border-l3,#0000001f)!important;border-radius:var(--dsw-radius-sm,8px)!important;box-shadow:none;background:transparent!important;color:var(--dsw-alias-label-secondary,#61666b)!important}
            .amr-account-actions>.amr-logout-button:is(:hover,:focus-visible):not(:disabled){background:var(--dsw-alias-interactive-bg-hover,#e9edf3)!important}.amr-account-actions>.amr-logout-button:disabled{opacity:.5;cursor:wait}
            .amr-account-actions>.amr-logout-button:focus-visible{outline:2px solid var(--dsw-alias-label-secondary,#61666b);outline-offset:2px}
            body:has(.amr-mode-tabs[data-mode="amr"]) :focus,
            :is(.amr-mode-tabs,.amr-project-tree,.amr-account-actions,.amr-controller-history,.amr-cast-dialog):focus,
            :is(.amr-mode-tabs,.amr-project-tree,.amr-account-actions,.amr-controller-history,.amr-cast-dialog) :focus{outline:none;box-shadow:none}
            body:has(.amr-mode-tabs[data-mode="amr"]) :is(button,summary):focus-visible,
            :is(.amr-mode-tabs,.amr-project-tree,.amr-account-actions,.amr-controller-history,.amr-cast-dialog) :is(button,summary):focus-visible{text-decoration:underline;text-underline-offset:3px}
            .amr-project-tree input:focus-visible{border-color:var(--dsw-alias-label-secondary,#61666b)}
          `));
      }
      ctx.slots.inject("main", () => ctx.slots.register({name:"main",key:"amr-test-work"},Panel));
      ctx.slots.inject("shell.overlay", () => ctx.slots.register({name:"shell.overlay",id:"amr-test-work-switch"},Overlay));
      // DSH 0.2.1-rc.5 has a single owner for sidebar child slots. Decorate the
      // existing entry so its native children, injected hooks and lifetime survive.
      const decorate = (slot, wrap, all = false) => ctx.slots.inject(slot, () => {
        if (all) {
          const bindings = new Map();
          const activate = () => {
            const entries = ctx.slots.entries(slot);
            for (const [entry, value] of bindings) if (!entries.includes(entry)) {
              if (entry.component === value.decorated) entry.component = value.original;
              bindings.delete(entry); value.release?.();
            }
            for (const entry of entries) if (!bindings.has(entry)) {
              const value = { original: entry.component, decorated: wrap(entry.component) };
              bindings.set(entry, value); entry.component = value.decorated;
              value.release = ctx.slots.provideRoot({});
            }
          };
          const unsubscribe = ctx.slots.subscribe(slot, activate);
          activate();
          return () => {
            unsubscribe();
            for (const [entry, value] of bindings) {
              if (entry.component === value.decorated) entry.component = value.original;
              value.release?.();
            }
            bindings.clear();
          };
        }
        let entry, original, decorated, releaseBinding;
        const restore = () => {
          if (entry && entry.component === decorated) entry.component = original;
          entry = undefined;
          // Removing the binding also publishes the restored component to outlets.
          releaseBinding?.();
          releaseBinding = undefined;
        };
        const activate = () => {
          const next = ctx.slots.entries(slot)[0];
          if (entry === next) return;
          restore();
          entry = next;
          if (entry) {
            original = entry.component;
            decorated = wrap(original);
            entry.component = decorated;
            // DSH 0.2.1-rc.5 has no component-update notification. Its public
            // root binding lifecycle refreshes cached outlets, even when the
            // native sidebar mounted first. No extra props or child owners.
            releaseBinding = ctx.slots.provideRoot({});
          }
        };
        const unsubscribe = ctx.slots.subscribe(slot, activate);
        activate();
        return () => {unsubscribe(); restore();};
      });

      /* AMR_CODEX_CHAT_INSTALL */

      // The host consumes the original blocks. Project only the native answer and its copy action.
      function displayReportBlocks(blocks, running) {
        const text = blocks.filter(b => b.kind === "text").map(b => b.text).join("\n");
        const marker = /^AMR_RESULT[ \t]*(?:\r?\n[ \t]*|(?=\{)|$)/gm;
        const footer = [...text.matchAll(marker)].at(-1);
        const lastLine = text.slice(text.lastIndexOf("\n") + 1);
        const partial = running && lastLine && "AMR_RESULT".startsWith(lastLine);
        if (!footer && !partial) return blocks;
        const boundary = footer?.index ?? (text.length - lastLine.length);
        const payload = footer ? text.slice(boundary + footer[0].length).trim() : "";
        if (payload && !payload.startsWith("{")) return blocks;
        const prefix = text.slice(0, boundary);
        // A protocol example inside a Markdown fence is part of the human answer.
        let fence;
        for (const line of prefix.split("\n")) {
          const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
          if (!delimiter) continue;
          if (!fence) fence = delimiter[1];
          else if (delimiter[1].startsWith(fence) && !delimiter[2].trim()) fence = undefined;
        }
        if (fence) return blocks;
        let replacement = "";
        if (!prefix.trim() && !running) {
          try {
            const report = JSON.parse(payload);
            replacement = [report.summary, ...(Array.isArray(report.questions) ? report.questions : []), report.nextStep]
              .filter(value => typeof value === "string" && value.trim()).join("\n\n");
          } catch { /* The controller diagnoses incomplete receipts. */ }
          replacement ||= "请在待办事项中核对本轮结果。";
        }
        let offset = 0;
        return blocks.flatMap(block => {
          if (block.kind !== "text") return [block];
          const start = offset;
          offset += block.text.length + 1;
          if (start > boundary) return [];
          const visible = block.text.slice(0, boundary - start) + (offset > boundary ? replacement : "");
          return visible ? [{...block, text:visible}] : [];
        });
      }
      decorate("conversation.chat.flow", NativeFlow => function WorkerChatFlow(props) {
        const {projects} = useMode();
        // Each dispatch starts a fresh session. The private instruction also identifies a new
        // dispatch before navigation refreshes. Saved session IDs cover paged and older histories.
        const instructed = props.useChat(snapshot => snapshot.locations.getTurn(1).some(key =>
          snapshot.nodes.get(key)?.data?.source?.kind === "amr-worker-report"));
        if (!instructed && !projects.some(p => p.reportSessionIds?.includes(props.sessionId))) return h(NativeFlow,props);
        return h(NativeFlow,{...props,renderSlot:(name,owner,selection) => {
          const node = owner?.node, data = node?.data;
          if (name === "conversation.chat.node" && data?.turn === 1) {
            const tail = node.kind === "turn-tail";
            const content = tail ? data.closing : node.kind === "assistant-step" ? data : undefined;
            if (content?.blocks) {
              const blocks = displayReportBlocks(content.blocks, content.status === "running");
              if (blocks !== content.blocks) {
                const visible = {...content,blocks};
                owner = {...owner,node:{...node,data:tail ? {...data,closing:visible} : visible}};
              }
            }
          }
          return props.renderSlot(name,owner,selection);
        }});
      });

      // macOS has no separate menu/titlebar row. Give the mode switch its own
      // 48px band before the native conversation header, including long titles.
      decorate("conversation.header", NativeHeader => function ConversationHeader(props) {
        const native = h(NativeHeader, props);
        return AmrCodexChat.platformInfo(document.documentElement?.dataset.platform ?? "").mac
          ? h("div", {"data-amr-mac-chrome":true,style:{flexShrink:0,paddingTop:48}}, native)
          : native;
      });
      // Keep native composer, streaming, attachments and cancellation. Only the
      // presentation spans sessions; no combined transcript enters model context.
      decorate("main.conversation", NativeConversation => function ContinuousConversation(props) {
        const mode = useMode();
        const continuous = mode.mode === "amr" && mode.continuousSession === props.sessionId;
        const input = props.useInput(s=>s), session = props.useSession(s=>s);
        if (continuous) controllerInput = {busy:!!(session?.running || input?.draft || input?.attachmentIds?.length || input?.queue?.length || ["submitting","adjudicating"].includes(input?.phase))};
        return h(NativeConversation,{...props,
          useSession:select=>props.useSession(s=>select(continuous && s ? {...s,blank:false,awaitingFirstTurn:false} : s)),
          renderFactorySlot:(name,options,selection)=>props.renderFactorySlot(name,continuous && name === "conversation.content" ? {...options,hero:false,phase:"active"} : options,selection),
        });
      });

      function ControllerHistory({sessionId, renderFactorySlot, children}) {
        const mode = useMode(), project = mode.projects.find(p=>p.controller);
        const identity = (mode.account?.username ?? "")+":"+(project?.id ?? "");
        const [data,setData] = React.useState(()=>transcriptCache?.identity === identity ? transcriptCache.data : undefined);
        const [error,setError] = React.useState("");
        const [cursors,setCursors] = React.useState([undefined]);
        const before = cursors[cursors.length-1], pageKey=JSON.stringify([sessionId,before]);
        const root = React.useRef(null), follow = React.useRef(historyScroll?.identity === identity ? historyScroll.follow : true);
        const desiredScroll = React.useRef(null);
        React.useEffect(()=>{
          let disposed = false, pending = false;
          const refreshHistory = async(initial=false)=>{
            if (pending) return;
            if (!initial && !follow.current) return;
            pending = true;
            try {
              const next = await api("controller/transcript",{before,excludeSessionId:sessionId});
              if (disposed || next.owner !== mode.account?.username || next.projectId !== project?.id) return;
              next.pageKey=pageKey;
              if(!before)transcriptCache = {identity,data:next};
              setData(next); setError("");
            } catch(e) { if (!disposed) setError(e.message); }
            finally {pending = false;}
          };
          void refreshHistory(true);
          const timer = setInterval(()=>void refreshHistory(),3000);
          return ()=>{disposed=true;clearInterval(timer);};
        },[identity,pageKey]);
        React.useLayoutEffect(()=>{
          const scroller = root.current?.closest("[data-conversation-scroll]");
          if (!scroller) return;
          const save = ()=>{follow.current=scroller.scrollHeight-scroller.scrollTop-scroller.clientHeight<100;historyScroll={identity,follow:follow.current,top:scroller.scrollTop};};
          scroller.addEventListener("scroll",save);
          return ()=>{save();scroller.removeEventListener("scroll",save);};
        },[identity]);
        React.useLayoutEffect(()=>{
          const scroller = root.current?.closest("[data-conversation-scroll]");
          if (!scroller || !data || data.pageKey!==pageKey) return;
          if (desiredScroll.current === "top") scroller.scrollTop=0;
          else if (desiredScroll.current === "bottom" || follow.current) scroller.scrollTop = scroller.scrollHeight;
          else if (historyScroll?.identity === identity) scroller.scrollTop = historyScroll.top;
          desiredScroll.current=null;
        },[data,identity,pageKey]);
        const openOriginal = id=>{navigation++;publish({continuousSession:undefined});ctx.uiWorkspace.openSession(id);};
        const segments = data?.segments ?? [];
        const labels={code:{copyLabel:"复制",copiedLabel:"已复制",toolbarLabels:{codeLabel:"代码",wrapLabel:"自动换行",unwrapLabel:"取消换行"}},footnotes:"脚注"};
        const navigateHistory=(next,edge)=>{desiredScroll.current=edge;setCursors(next);};
        const pager=()=>h("div",{className:"amr-history-pager"},
          data?.hasMore && h("button",{disabled:data.pageKey!==pageKey,onClick:()=>navigateHistory([...cursors,data.nextBefore],"bottom")},"加载较早记录"),
          before && h("button",{onClick:()=>navigateHistory(cursors.slice(0,-1),"top")},"较新记录"),
          before && h("button",{onClick:()=>navigateHistory([undefined],"bottom")},"回到最新"));
        const renderSegments = rows=>rows.filter(s=>s.entries.length || s.error).map(s=>h("section",{key:s.id,className:"amr-history-segment","data-history-session":s.id},
          h("div",{className:"amr-history-divider"},h("span",null,new Date(s.startedAt).toLocaleString()),h("button",{onClick:()=>openOriginal(s.id)},"打开原始分段")),
          s.error && h("p",{role:"alert"},s.error),
          ...s.entries.map(e=>e.role === "internal" ? h("details",{key:e.id,className:"amr-history-message","data-role":e.role,"data-entry-id":e.id},
            h("summary",null,"后台记录 · 查看原文"),h("div",{className:"amr-history-text"},e.text)) : h("article",{key:e.id,className:"amr-history-message","data-role":e.role,"data-entry-id":e.id},
            e.role === "record" && h("div",{className:"amr-history-author"},"工作进展"),
            e.role === "user" ? renderFactorySlot("conversation.chat.user.content",{content:{text:e.text,attachments:[],extraBlocks:[]}})
              : h("div",{className:"amr-history-assistant"},h(MarkdownText,{text:e.text,labels})),
            e.attachments && h("button",{onClick:()=>openOriginal(s.id)},"在原始对话中查看附件")))));
        return h("div",{ref:root,className:"amr-controller-history","aria-label":"主控完整对话历史"},
          h("style",null,`
            .amr-controller-history{color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-family);font-size:var(--dsh-content-font-size,14px);line-height:calc(24px + var(--dsh-content-font-delta,0px));min-width:0;padding:16px 0 calc(var(--dsh-composer-height,180px) + 24px);flex-shrink:0}
            .amr-history-segment,.amr-history-status,.amr-history-pager{box-sizing:content-box;max-width:var(--dsh-chat-content-width,748px);margin:0 auto;padding:0 calc(var(--dsh-composer-side-clearance,16px) + 16px)}
            .amr-history-divider{display:flex;align-items:center;justify-content:space-between;gap:12px;border-top:.5px solid var(--dsw-alias-border-l3);padding:16px 0;color:var(--dsw-alias-label-tertiary);font-size:var(--dsh-content-font-size-secondary,13px)}
            .amr-history-message{margin:0 0 16px;min-width:0}.amr-history-message[data-role=user]{display:flex;flex-direction:column;align-items:flex-end;gap:6px}
            .amr-history-author{font-size:var(--dsh-content-font-size-secondary,13px);color:var(--dsw-alias-label-tertiary);margin-bottom:6px}.amr-history-text{white-space:pre-wrap;overflow-wrap:anywhere}
            .amr-history-assistant{font-size:var(--dsh-content-font-size,14px);line-height:calc(24px + var(--dsh-content-font-delta,0px));display:flex;flex-direction:column;gap:16px}
            .amr-history-message summary{color:var(--dsw-alias-label-tertiary);font-size:var(--dsh-content-font-size-secondary,13px);cursor:pointer}
            .amr-history-divider button,.amr-history-pager button,.amr-history-message>button{font:inherit;color:inherit;background:transparent;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm,8px);padding:6px 10px;cursor:pointer}.amr-history-divider button:hover,.amr-history-pager button:hover,.amr-history-message>button:hover{background:var(--dsw-alias-interactive-bg-hover)}
            .amr-history-status{padding-bottom:16px;color:var(--dsw-alias-label-tertiary);font-size:var(--dsh-content-font-size-secondary,13px)}.amr-history-pager{display:flex;gap:12px;padding-top:8px;padding-bottom:16px}
          `),
          h("div",{className:"amr-history-status"},error ? h("span",{role:"alert"},"历史更新失败："+error+"；将自动重试，已显示记录保留。") : data ? "主控对话 · 历史连续保留" : "正在读取主控历史…"),
          pager(),
          ...renderSegments(segments),
          pager(),
          children,
        );
      }
      decorate("conversation.session", NativeSession => function ContinuousSession(props) {
        const mode = useMode();
        const native = h(NativeSession,props);
        return mode.mode === "amr" && mode.continuousSession === props.sessionId
          ? h(ControllerHistory,{sessionId:props.sessionId,renderFactorySlot:props.renderFactorySlot},native) : native;
      });
      decorate("sidebar", NativeSidebar => {
        function Sidebar(props) {
          const {mode,view,account,logoutError,loggingOut,newTodos} = useMode();
          const panels = props.usePanels(x=>x), pins=props.useEntryPins(x=>x), actions=props.useEntryActions(x=>x), panel=props.usePanelInfo(x=>x);
          const entries = workPanels.map(([id,label])=>({id,label}));
          return h(NativeSidebar,{...props,
            usePanels: selector=>selector(mode==="amr"?entries:panels.filter(p=>!workPanels.some(([id])=>id===p.id))),
            useEntryPins: selector=>selector(mode==="amr"?entries.filter(e=>!["messages","todos","memory"].includes(e.id)).map(e=>e.id):pins),
            useEntryActions: selector=>selector(mode==="amr"?true:actions),
            usePanelInfo: selector=>selector(mode==="amr"?{activePanelId:view}:panel),
            startSession: mode==="amr"?()=>void openController():props.startSession,
            selectPanel: mode==="amr"?showPage:props.selectPanel,
            renderSlot: (name, options, selection)=>mode==="amr" && name==="sidebar.panellist.actions"
              ? options.entries.filter(e=>!["messages","todos","memory"].includes(e.id)).map(e=>h(MenuItemButton,{key:e.id,current:e.active,icon:h(menuIcons[e.id],{size:16}),onSelect:()=>{options.onDismiss();options.onOpen(e.id);}},e.label))
              : mode==="amr" && name==="sidebar.settings" ? h("div",{className:"amr-account-actions"},
              h("button",{className:"amr-account-name",onClick:()=>showPage("settings"),title:account?.username ?? "登录 OA"},account?.username ?? "登录 OA"),
              h(UpdateButton),
              account && h(Button,{variant:"outline",className:"amr-logout-button","aria-label":"退出登录",disabled:loggingOut,"aria-busy":loggingOut,onClick:async()=>{publish({loggingOut:true,logoutError:undefined});try{await api("logout",{});await refresh();showPage("settings");}catch(e){publish({logoutError:e.message});}finally{publish({loggingOut:false});}},title:"退出登录"},h(LogoutIcon,{size:16})),logoutError && h("span",{role:"alert"},logoutError)) : props.renderSlot(name,options,selection),
            t: (key,...args)=>mode==="amr"&&["session.new","session.new.label"].includes(key)?"打开主控对话":props.t(key,...args),
          });
        }
        return Sidebar;
      });
      // ProjectRowItem is private to DSH 0.2.1-rc.5. Keep its row geometry and
      // use the host's public interaction primitives and native conversation list.
      function ProjectRow({project:p, expanded, active, toggle, show, start, count, path}) {
        const [menuOpen, setMenuOpen] = React.useState(false);
        const todo = p.todos;
        const anchor = h("div",{className:"amr-project-heading", "data-active":active || undefined},
          h("button",{className:"amr-project-toggle", "aria-label":(expanded?"收起":"展开")+p.name,"aria-expanded":expanded,onClick:toggle},
            h(expanded ? IconFolderOpenRegular : IconFolderCloseRegular,{className:"amr-project-folder"}),
            h(IconTriangleRightFillRegular,{className:"amr-project-chevron",style:{transform:expanded?"rotate(90deg)":undefined}})),
          h("button",{className:"amr-project-name","aria-expanded":expanded,"aria-current":active?"page":undefined,onClick:()=>{toggle();show();}},p.name),
          h("span",{className:"amr-project-actions", "data-open":menuOpen || undefined},
            h(Menu,{open:menuOpen,onClose:()=>setMenuOpen(false),portal:true,closeOnPointerLeave:true,
              items:[{id:"todos",label:"待办事项"},{id:"runs",label:"执行记录"},{id:"project-settings",label:"项目设置"}],
              onSelect:id=>{setMenuOpen(false);show(id);},
              anchor:h("button",{className:"amr-project-icon", "aria-label":p.name+"项目菜单",onClick:()=>setMenuOpen(v=>!v)},h(IconEllipsisOutlineRegular))}),
            start && h(Tooltip,{label:"新建工作对话",side:"bottom",align:"end",delayMs:500,portal:true},
              h("button",{className:"amr-project-icon","aria-label":"新建"+p.name+"工作对话",onClick:start},h(IconNewChatOutlineRegular)))));
        return h(HoverCard,{anchor,openDelayMs:800,grouped:true,disabled:menuOpen,
          content:h("div",{className:"amr-project-summary","aria-label":p.name+"项目概览"},
            h("strong",null,p.name),
            h("span",null,count+" 次对话 · "+(p.target.kind==="local"?"本地项目":"云端项目")),
            h("span",{className:"amr-project-path"},path || p.target.name),
            h("div",{className:"amr-project-stats"},...(todo ? [["pending","待确认"],["running","执行中"],["failed","需处理"],["done","已完成"]].map(([key,label])=>h("span",{key},label+" "+todo[key])) : [h("span",{key:"loading"},"待办数据加载中")])))});
      }
      function ProjectTree(props) {
        const [query, setQuery] = React.useState("");
        const [collapsed, setCollapsed] = React.useState({});
        const search = React.useRef(null);
        const shortcuts = props.useWorkspaceShortcuts(x=>x);
        React.useEffect(()=>{if(shortcuts.searchRequest) search.current?.focus();},[shortcuts.searchRequest]);
        const workspaces = props.useWorkspaces(x=>x), sessions = props.useSessions(x=>x);
        const matches = text => String(text ?? "").toLowerCase().includes(query.trim().toLowerCase());
        return h("section",{className:"amr-project-tree","aria-label":"项目工作区"},
          h("style",null,`
            .amr-project-tree{padding:8px;flex:1;min-height:0;overflow:auto;color:var(--dsw-alias-label-primary,#263246);font:14px/22px var(--dsw-font-family,system-ui)}
            .amr-project-tree *{box-sizing:border-box}.amr-project-tree header{display:flex;align-items:center;justify-content:space-between;color:var(--dsw-alias-label-tertiary,#7d8795);margin-bottom:8px;font-size:12px;line-height:18px}
            .amr-project-heading button,.amr-project-tree>header>button,.amr-controller{font:inherit;color:inherit;background:transparent;border:0;cursor:pointer;text-align:left}
            .amr-project-tree>header>button,.amr-controller{border-radius:var(--dsw-radius-md,12px);padding:6px 8px;max-width:100%}
            .amr-controller{display:flex;align-items:center;gap:6px;width:100%;height:34px;padding:0 8px;font-size:14px;line-height:20px}
            .amr-controller svg{flex:none;width:16px;height:16px;color:var(--dsw-alias-label-tertiary,#7d8795)}
            .amr-controller span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
            .amr-project-tree>header>button:hover,.amr-controller:hover{background:var(--dsw-alias-interactive-bg-hover,#e9edf3)}
            .amr-project-tree input{width:100%;min-width:0;background:var(--dsw-alias-bg-base,#fff);border:1px solid var(--dsw-alias-border-l4,#dfe5ed);border-radius:var(--dsw-radius-md,12px);min-height:36px;padding:6px 8px;color:inherit;font:inherit;margin-bottom:8px}
            .amr-project-heading{display:grid;grid-template-columns:16px minmax(0,1fr) auto;align-items:center;gap:6px;width:100%;min-width:0;height:34px;padding:0 8px;margin-top:4px;border-radius:var(--dsw-radius-md,12px);--dsh-workspace-indent:0px}
            .amr-project-heading:hover,.amr-project-heading:focus-within,.amr-project-heading[data-active]{background:var(--dsw-alias-interactive-bg-hover,#e9edf3)}
            .amr-project-heading .amr-project-name{display:block;width:100%;min-width:0;max-width:100%;margin:0;text-align:start;justify-content:flex-start;font-size:14px;font-weight:400;line-height:20px;padding:7px 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
            .amr-project-heading .amr-project-toggle,.amr-project-heading .amr-project-icon{display:inline-flex;align-items:center;justify-content:center;flex:none;width:16px;height:20px;padding:0;color:var(--dsw-alias-label-tertiary,#7d8795)}
            .amr-project-heading svg{width:16px;height:16px}.amr-project-heading .amr-project-chevron{display:none;transition:transform .15s var(--ds-ease-in-out,ease-in-out)}
            .amr-project-heading:hover .amr-project-folder,.amr-project-heading:focus-within .amr-project-folder{display:none}
            .amr-project-heading:hover .amr-project-chevron,.amr-project-heading:focus-within .amr-project-chevron{display:block}
            .amr-project-actions{display:inline-flex;align-items:center;gap:15px;visibility:hidden}
            .amr-project-heading:hover .amr-project-actions,.amr-project-heading:focus-within .amr-project-actions,.amr-project-actions[data-open]{visibility:visible}
            div:has(>.amr-project-summary){--dsw-alias-hovercard-bg:var(--dsw-alias-bg-layer-1,Canvas);border:1px solid var(--dsw-alias-border-l2,#0000001a)}
            .amr-project-summary{display:flex;flex-direction:column;gap:8px;max-width:320px;font:12px/18px var(--dsw-font-family,system-ui);color:var(--dsw-alias-label-secondary,#61666b)}
            .amr-project-summary strong{font-size:14px;color:var(--dsw-alias-label-primary,#0f1115);overflow-wrap:anywhere}.amr-project-path{overflow-wrap:anywhere}
            .amr-project-stats{display:grid;grid-template-columns:1fr 1fr;gap:6px 20px;border-top:1px solid var(--dsw-alias-border-l2,#0000001a);padding-top:8px}
            @media(hover:none){.amr-project-actions{visibility:visible}}@media(prefers-reduced-motion:reduce){.amr-project-heading .amr-project-chevron{transition:none}}
            .amr-project-contents{padding-left:12px;min-width:0}
            .amr-project-native{min-width:0;--dsh-workspace-indent:0px;--dsh-sidebar-row-padding:8px;--dsh-sidebar-paint-inset:0px}
            .amr-project-native>div{height:auto!important;min-height:0!important;max-height:none!important}
            .amr-project-native [data-sidebar-workspace-header]{display:none}
            .amr-project-native [data-sidebar-list-area]{overflow:visible;max-height:none}
            .amr-project-native [role=tree]{padding:0}
          `),
          h("header",null,h("span",null,"项目"),h("button",{onClick:props.requestAddWorkspace,"aria-label":"添加项目",title:"添加项目"},"＋")),
          h("input",{ref:search,type:"search",value:query,onChange:e=>setQuery(e.target.value),placeholder:"搜索项目或对话","aria-label":"搜索项目或对话"}),
          h(HoverCardGroup,null,...props.projects.map((p,index)=>{
            const workspace=p.target.kind==="local" ? workspaces.items.find(w=>w.workspaceId===p.target.workspaceId) : undefined;
            return {...p,name:(typeof workspace?.title==="string" ? workspace.title.trim() : "") || p.name,sidebarOrder:p.controller ? -1 : workspace ? workspaces.items.indexOf(workspace) : workspaces.items.length+index};
          }).sort((a,b)=>a.sidebarOrder-b.sidebarOrder).map(p=>{
            if (p.controller) return matches("主控 Agent") ? h("button",{className:"amr-controller",key:p.id ?? "controller",onClick:props.openController},h(IconAgentPresetOutlineRegular,{size:16}),h("span",null,"主控 Agent")) : null;
            const ids = new Set(workspaces.items.filter(w=>w.workspaceId===p.assistant.workspaceId || (p.target.kind==="local" && w.workspaceId===p.target.workspaceId)).flatMap(w=>w.sessionIds));
            const projectMatch = matches(p.name);
            const rows = sessions.ids.filter(id=>ids.has(id) && (projectMatch || matches(sessions.byId[id]?.title)));
            if (!projectMatch && !rows.length) return null;
            const expanded = !!query || collapsed[p.id] === false;
            const list = {...sessions, ids:rows, byId:Object.fromEntries(rows.map(id=>[id,sessions.byId[id]]))};
            return h("div",{key:p.id,"data-project-id":p.id},
              h(ProjectRow,{project:p,expanded,active:props.activeProject===p.id && props.panelActive,
                toggle:()=>setCollapsed({...collapsed,[p.id]:expanded}),
                show:view=>props.showProject(p,view),
                start:p.target.kind==="local" ? ()=>props.startSession(p.target.workspaceId)
                  : p.assistant.workspaceId ? ()=>props.startSession(p.assistant.workspaceId) : undefined,
                count:sessions.ids.filter(id=>ids.has(id) && !(workspaces.archivedSessionIds ?? []).includes(id)).length,
                path:p.target.kind==="local" ? workspaces.items.find(w=>w.workspaceId===p.target.workspaceId)?.path : undefined}),
              expanded && h("div",{className:"amr-project-contents"},
                h("div",{className:"amr-project-native"},h(props.NativeWorkspaces,{...props,
                  wide:true,
                  useSessions:select=>select(list),
                  useWorkspaces:select=>select({...workspaces,items:workspaces.items.filter(w=>w.workspaceId===p.assistant.workspaceId || (p.target.kind==="local" && w.workspaceId===p.target.workspaceId)).map(w=>({...w,sessionIds:w.sessionIds.filter(id=>rows.includes(id))}))}),
                  useStore:select=>props.useStore(value=>select({...value,groupBy:"flat",archivedFilter:"default",sessionOrderByAccount:Object.fromEntries(Object.entries(value.sessionOrderByAccount).map(([key,order])=>[key,order.filter(id=>rows.includes(id))]))})),
                  useWorkspaceShortcuts:select=>select({...shortcuts,addRequested:false,searchRequest:0,revealSessionId:undefined}),
                }))));
          })),
          !props.projects.some(p=>!p.controller) && h("p",null,"添加项目，开始工作。"));
      }
      decorate("sidebar.workspaces", NativeWorkspaces => {
        function Workspaces(props) {
          const {mode,projects,projectId} = useMode(), snapshot = props.useWorkspaces(x=>x), sessions = props.useSessions(x=>x);
          const shortcuts = props.useWorkspaceShortcuts(x=>x);
          React.useEffect(() => {
            if (mode === "amr" && shortcuts.addRequested) {props.closeAddWorkspace();openProject();}
          }, [mode, shortcuts.addRequested]);
          const ids = new Set(projects.flatMap(p=>[p.assistant.workspaceId,p.target.kind === "local" ? p.target.workspaceId : undefined]));
          const controller = projects.find(p=>p.controller);
          const filtered = React.useMemo(()=>({...snapshot,items:snapshot.items.filter(p=>ids.has(p.workspaceId))}),[snapshot,projects]);
          const filteredSessions = React.useMemo(()=>{
            const members = new Set(filtered.items.flatMap(p=>p.sessionIds));
            return {...sessions,ids:sessions.ids.filter(id=>members.has(id)),byId:Object.fromEntries(Object.entries(sessions.byId).filter(([id])=>members.has(id)))};
          },[filtered,sessions]);
          const preferences = props.useStore(x=>x);
          // Native per-project lists share DSH's order store. Preserve hidden
          // projects and archived rows when a visible subset is reordered.
          const mergeOrder = (key, order) => {
            const saved = preferences.sessionOrderByAccount[key] ?? (key === "__flat_session_order__" ? sessions.ids : snapshot.items.find(w=>w.workspaceId===key)?.sessionIds ?? []);
            const visible = new Set(order);
            let index = 0;
            return [...saved.map(id=>visible.has(id) ? order[index++] : id), ...order.slice(index)];
          };
          const mergeOrders = orders => ({...preferences.sessionOrderByAccount,...Object.fromEntries(Object.entries(orders).map(([key,order])=>[key,mergeOrder(key,order)]))});
          const panelActive = props.usePanelInfo(x=>x.activePanelId) === "amr-test-work";
          return h(mode === "amr" ? ProjectTree : NativeWorkspaces,{...props, projects, NativeWorkspaces, activeProject:projectId, panelActive,
            open:(id)=>{navigation++;props.open(id);},
            showProject:(p,view="todos")=>showPage(view,p.id),
            openController,
            useWorkspaces:select=>select(mode === "amr" ? filtered : snapshot),
            useSessions:select=>select(mode === "amr" ? filteredSessions : sessions),
            useWorkspaceShortcuts: select=>select(mode === "amr" ? {...shortcuts,addRequested:false} : shortcuts),
            requestAddWorkspace: mode === "amr" ? () => {props.closeAddWorkspace();openProject();} : props.requestAddWorkspace,
            actions: mode === "amr" ? {...props.actions,retainAccountKeys:()=>{},
              syncSessionOrders:orders=>props.actions.syncSessionOrders(mergeOrders(orders)),
              setSessionOrder:(key,order,initial)=>props.actions.setSessionOrder(key,mergeOrder(key,order),mergeOrders(initial)),
            } : props.actions,
            startSession: (id,...args)=>mode === "amr" && id===controller?.assistant.workspaceId ? void openController() : (navigation++, props.startSession(id,...args)),
            t: (key,...args)=>mode === "amr" && key === "workspace.add" ? "添加项目" : mode === "amr" && key === "actions.newSession.aria" && args[0]?.name === controller?.name ? "打开主控对话" : props.t(key,...args),
          });
        }
        return Workspaces;
      });
      ctx.effect(() => {
        const receive = async event => {
          if(event.origin!==location.origin || !["amr-test-work/close-project","amr-test-work/project-created","amr-test-work/project-size"].includes(event.data?.type) ||
            ![...document.querySelectorAll('iframe[title="新建项目配置"]')].some(frame=>frame.contentWindow===event.source))return;
          if(event.data.type==="amr-test-work/project-size"){
            if(Number.isFinite(event.data.height))publish({projectHeight:Math.max(320,Math.min(1600,event.data.height+2))});
            return;
          }
          if(event.data.type==="amr-test-work/close-project"){publish({projectOpen:false});return;}
          if(typeof event.data.projectId!=="string" || event.data.projectId.length>200)return;
          try {await refresh();} catch {return;}
          if(!state.projectOpen || !state.projects.some(p=>p.id===event.data.projectId) ||
            ![...document.querySelectorAll('iframe[title="新建项目配置"]')].some(frame=>frame.contentWindow===event.source))return;
          publish({projectOpen:false});showPage("project-settings",event.data.projectId);
        };
        window.addEventListener("message",receive);
        return ()=>window.removeEventListener("message",receive);
      });
      ctx.inject(["remote", "remote.session"], child => child.effect(() => {
        const downloads = new Set();
        const savedDownloads = new Map();
        let downloadOwner;
        const receive = async event => {
          const data=event.data;
          if (event.origin!==location.origin || !["amr-test-work/download-file","amr-test-work/reveal-file","amr-test-work/open-file"].includes(data?.type) ||
            typeof data.id!=="string" || data.id.length>100 || typeof data.key!=="string" || data.key.length>1000 ||
            ![...document.querySelectorAll('iframe[title="amr-test-work 智能测试工作台"]')].some(f=>f.contentWindow===event.source) || downloads.has(data.id)) return;
          downloads.add(data.id);
          const owner=state.account?.username;
          if(downloadOwner!==owner){savedDownloads.clear();downloadOwner=owner;}
          const action=data.type==="amr-test-work/open-file" ? "open" : data.type==="amr-test-work/reveal-file" ? "reveal" : "download";
          const responseType="amr-test-work/"+action+"-result";
          try {
            if(!owner)throw Error("请登录后操作文件");
            if(action!=="download"){
              const saved=savedDownloads.get(data.key);
              if(!window.dshDesktop?.fileActions || saved?.owner!==owner)throw Error("请先在当前客户端下载文件");
              const result=await child.remote.session.openWorkspacePath({path:saved.path,action});
              if(!result.ok)throw Error(action==="open" ? "无法打开文件，请检查文件是否存在后重试" : "无法打开所在文件夹，请重新下载后重试");
              event.source.postMessage({type:responseType,id:data.id,status:action==="open" ? "opened" : "revealed"},event.origin);
              return;
            }
            const result=await saveOriginal("files/content?key="+encodeURIComponent(data.key),typeof data.name==="string" ? data.name.slice(0,200) : "附件");
            if(state.account?.username!==owner)throw Error("账号已变化，请重新下载");
            const canReveal=result.status==="saved" && typeof result.path==="string" && result.path.length>0 &&
              !!window.dshDesktop?.fileActions;
            if(canReveal)savedDownloads.set(data.key,{owner,path:result.path});
            event.source.postMessage({type:responseType,id:data.id,status:result.status,canReveal},event.origin);
          } catch(error) {event.source.postMessage({type:responseType,id:data.id,error:error.message},event.origin);}
          finally {downloads.delete(data.id);}
        };
        window.addEventListener("message",receive);
        return ()=>window.removeEventListener("message",receive);
      }));
      ctx.effect(() => {
        const open = event => {
          if (event.origin !== location.origin || !["amr-test-work/open-controller", "amr-test-work/open-session", "amr-test-work/todos-seen", "amr-test-work/open-pending-todos", "amr-test-work/open-owner-todos"].includes(event.data?.type)) return;
          if (![...document.querySelectorAll('iframe[title="amr-test-work 智能测试工作台"]')].some(f=>f.contentWindow===event.source)) return;
          if (event.data.type === "amr-test-work/todos-seen") {void refresh().catch(()=>{});return;}
          if (event.data.type === "amr-test-work/open-owner-todos") {showPage("todos",undefined,"owner");return;}
          if (event.data.type === "amr-test-work/open-pending-todos") {showPage("todos",undefined,"pending");return;}
          if (event.data.type === "amr-test-work/open-controller") {void openController();return;}
          if (typeof event.data.sessionId === "string") {navigation++; publish({view:"controller",continuousSession:undefined});ctx.uiWorkspace.openSession(event.data.sessionId);void refresh().catch(()=>{}); }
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
    return {apply:install, inject:["slots","layout","uiWorkspace","fileActions","uiConversation","sessions"]};
  },
});
