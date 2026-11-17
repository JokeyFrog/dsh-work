// Isolated host contract fixture: loads the production client adapter and iframe.
import React, { useSyncExternalStore, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { MessageCircle, ListTodo, Orbit, Clock, AlarmClock, FileText, Plug, Settings } from "lucide-react";

const h = React.createElement;
const fixturePlatform = new URLSearchParams(location.search).get("platform");
if (fixturePlatform) document.documentElement.dataset.platform = fixturePlatform;
if (new URLSearchParams(location.search).get('fileActions') === 'desktop')
  { (window as any).__fixtureFileActions = {saves:[],reveals:[],cancelNext:false,failNext:false};
    (window as any).dshDesktop = {fileActions:{}}; }
// Public DSH primitive contract substitutes; production resolves these from the host.
function HoverCard({anchor, content, disabled, openDelayMs}: any) {
  const [open, setOpen] = useState(false), timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useEffect(() => () => clearTimeout(timer.current), []);
  return <div onMouseEnter={() => {timer.current = setTimeout(() => setOpen(true), openDelayMs);}} onMouseLeave={() => {clearTimeout(timer.current);setOpen(false);}}>
    {anchor}{open && !disabled && <div role="tooltip" style={{position:"fixed",left:285,top:450,zIndex:100,background:"var(--dsw-alias-hovercard-bg,#292929)",padding:16,borderRadius:12,boxShadow:"0 8px 30px #0003"}}>{content}</div>}
  </div>;
}
const primitiveFixture = {
  Button: ({variant,children,...props}:any)=><button {...props} data-native-button={variant} style={{border:"1px solid #d5d9df",borderRadius:12,padding:"6px 14px",font:"inherit",background:"Canvas",color:"CanvasText",...props.style}}>{children}</button>,
  MarkdownText: ({text}:any)=><div data-native-markdown="" style={{whiteSpace:"pre-wrap"}}>{text}</div>,
  MenuItemButton: ({children,icon,onSelect,current}:any) => <button role="menuitem" aria-current={current ? "page" : undefined} onClick={onSelect} style={{display:"flex",alignItems:"center",gap:8}}>{icon}{children}</button>,
  HoverCard, HoverCardGroup: ({children}: any) => <>{children}</>,
  Tooltip: ({children}: any) => <>{children}</>,
  Menu: ({anchor,open,items=[],onSelect,children}: any) => <>{anchor}{open && <div role="menu" style={{position:"absolute",zIndex:100,background:"white",padding:8}}>{children}{items.map((item:any) => <button role="menuitem" key={item.id} onClick={() => onSelect(item.id)}>{item.label}</button>)}</div>}</>,
  ...Object.fromEntries(Object.entries({IconQueueOutlineRegular:MessageCircle, IconChecklistOutlineRegular:ListTodo,
    IconAgentPresetOutlineRegular:Orbit, IconClockOutlineRegular:Clock, IconAlarmClockOutlineRegular:AlarmClock,
    IconDeliverDocRegular:FileText, IconApiOutlineRegular:Plug, IconSettingsOutlineRegular:Settings})
    .map(([name,Icon]) => [name, (props:any) => <Icon {...props} strokeWidth={1} aria-hidden="true"/>])),
  ...Object.fromEntries(["IconFolderOpenRegular","IconFolderCloseRegular","IconTriangleRightFillRegular","IconNewChatOutlineRegular","IconEllipsisOutlineRegular"].map(name => [name, (props:any) => <svg {...props} viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d={name.includes("Folder") ? "M3 7h7l2 3h9v10H3z" : name.includes("Triangle") ? "m9 5 7 7-7 7" : name.includes("Ellipsis") ? "M4 12h2m5 0h2m5 0h2" : "M14 4H4v16h16V10M10 14 21 3"}/></svg>])),
};
const listeners = new Set<() => void>();
let panel: string | null = "plugins", sessionId = "previous-session";
let revision = 0;
const notify = () => { revision++; for (const listener of listeners) listener(); };
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
// DSH caches slot outlets independently of panel changes. A root binding
// publication must reach an already mounted outlet without a layout change.
const rootListeners = new Set<() => void>();
let rootRevision = 0;
const publishRoot = () => { rootRevision++; for (const fn of rootListeners) fn(); };
const subscribeRoot = (fn: () => void) => { rootListeners.add(fn); return () => { rootListeners.delete(fn); }; };
const registered = new Map<string, React.ComponentType>();
const panelIcons = new Map<string, React.ComponentType<any>>();
const entries: Record<string, { component: React.ComponentType<any> }[]> = {
  sidebar: [{ component: NativeSidebar }],
  "sidebar.workspaces": [{ component: NativeWorkspaces }],
  "main.conversation": [{component: NativeConversation}],
  "conversation.header": [{component: NativeHeader}],
  "conversation.session": [{component: NativeSession}],
  "conversation.chat.flow": [{component: WorkerFlow}],
};

// Exercise both native chat owners using the same durable worker message.
function WorkerFlow({renderSlot}: any) {
  const blocks = [{kind:"text",text:"已定位保存失败的原因。仓位编码规则只接受四位数字。\n\n待确认：是否也支持五位数字？\n\nAMR_RESULT\n"+JSON.stringify({status:"needs_info",summary:"仓位编码长度不匹配",questions:["是否支持五位数字？"]})}];
  const data = {turn:1,blocks,status:"completed"};
  return <>{renderSlot("conversation.chat.node",{node:{kind:"assistant-step",data}})}
    {renderSlot("conversation.chat.node",{node:{kind:"turn-tail",data:{turn:1,closing:data}}})}</>;
}
function WorkerConversation() {
  const Flow = entries["conversation.chat.flow"]![0]!.component;
  const input = {data:{source:{kind:"amr-worker-report"}}};
  return <article style={{maxWidth:748,margin:"80px auto",lineHeight:1.7}}>
    <h2>排查回库推荐算法用例</h2>
    <Flow sessionId="worker-session" useChat={(select:any)=>select({locations:{getTurn:()=>["input"]},nodes:new Map([["input",input]])})}
      renderSlot={(_name:string,{node}:any)=>{
        if(node.kind==="assistant-step")return <div style={{whiteSpace:"pre-wrap"}}>{node.data.blocks.map((b:any)=>b.text).join("")}</div>;
        return <button onClick={()=>navigator.clipboard.writeText(node.data.closing.blocks.map((b:any)=>b.text).join(""))}>复制回答</button>;
      }}/>
  </article>;
}
function NativeSession() {return <div data-native-stream="">原生实时回复区 · {sessionId}</div>;}
function NativeHeader() {
  return <header data-native-conversation-header="" style={{height:76,boxSizing:"border-box",flexShrink:0,padding:"10px 20px"}}>
    <div style={{height:28,display:"flex",gap:16,alignItems:"center",minWidth:0}}>
      <button data-native-conversation-title="" style={{border:0,background:"none",fontSize:16,fontWeight:600,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}># 按历史任务批量下发与状态 · 主控长标题与模式按钮布局验证</button>
      <span style={{whiteSpace:"nowrap"}}>标准模式</span>
    </div>
    <div style={{marginTop:10}}>对话　　轨迹　　···</div>
  </header>;
}
function NativeConversation(props: any) {
  const blank=props.useSession((s:any)=>s.blank);
  const Header=entries["conversation.header"]![0]!.component;
  return <div style={{height:"100%",display:"flex",flexDirection:"column"}} data-phase={blank ? "hero" : "active"}>
    <Header />
    {props.renderFactorySlot("conversation.content",{hero:blank})}
  </div>;
}
function ConversationFixture() {
  const [draft,setDraft]=useState("");
  const Root=entries["main.conversation"]![0]!.component, Session=entries["conversation.session"]![0]!.component;
  const props={sessionId,useInput:(fn:any)=>fn({draft,attachmentIds:[]}),useSession:(fn:any)=>fn({blank:true,awaitingFirstTurn:true,running:false})};
  const renderText=(_name:string,options:any)=><div data-native-user-content="" style={{maxWidth:"70.2%",background:"#f5f6f7",borderRadius:16,padding:"10px 16px",fontSize:"var(--dsh-content-font-size,14px)",lineHeight:"22px",whiteSpace:"pre-wrap"}}>{options.content.text}</div>;
  return <Root {...props} renderFactorySlot={(_name:string,options:any)=><div style={{flex:1,minHeight:0,overflow:"auto",position:"relative","--dsh-composer-height":"100px"} as React.CSSProperties} data-conversation-scroll="" data-hero={String(options.hero)}>
    <Session {...props} renderFactorySlot={renderText}/>
    <div data-test-composer="" style={{position:"sticky",height:100,boxSizing:"border-box",bottom:0,background:"white",padding:24}}><textarea aria-label="原生主控输入" value={draft} onChange={e=>setDraft(e.target.value)}/><button onClick={()=>setDraft("")}>模拟原生发送</button></div>
  </div>}/>;
}
const ctx = {
  inject:(_names: unknown,fn: (child:unknown)=>unknown)=>fn(ctx),
  uiConversation: { events: { register: () => () => {} } },
  fileActions: {
    canSaveAs: new URLSearchParams(location.search).get('fileActions') === 'desktop',
    save: async (source: {name: string; read: () => Promise<Blob>}) => {
      const blob=await source.read();
      const fixture=(window as any).__fixtureFileActions;
      if (fixture) {
        if(fixture.failNext){fixture.failNext=false;throw Error('模拟文件保存失败');}
        if(fixture.cancelNext){fixture.cancelNext=false;return {status:'cancelled'};}
        fixture.saves.push({name:source.name,type:blob.type,bytes:blob.size});
        return {status:'saved',path:'/client/Downloads/'+source.name};
      }
      const url=URL.createObjectURL(blob);
      const anchor=document.createElement("a");anchor.href=url;anchor.download=source.name;
      document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
      return {status:"requested"};
    },
  },
  remote: {session:{openWorkspacePath:async (request:unknown)=>{
    const fixture=(window as any).__fixtureFileActions;
    if(fixture.failNextOpen){fixture.failNextOpen=false;return {ok:false};}
    fixture.reveals.push(request);return {ok:true};
  }}},
  slots: {
    entries: (name: string) => entries[name] ?? [],
    subscribe: () => () => {},
    provideRoot: () => { publishRoot(); let live = true; return () => { if (live) { live = false; publishRoot(); } }; },
    inject: (_name: string, fn: () => unknown) => fn(),
    register: (options: { name: string; id?: string }, component: React.ComponentType) => { if(options.name === "sidebar.panellist" && options.id) panelIcons.set(options.id,component); else registered.set(options.name, component); notify(); return () => {}; },
  },
  layout: { panelInfo: { subscribe, getSnapshot: () => ({ activePanelId: panel }) }, selectPanel: (id: string | null) => { panel = id; notify(); } },
  uiWorkspace: {
    selection: { getSnapshot: () => ({ sessionId }) },
    openSession: (id: string) => { sessionId = id; panel = null; notify(); },
    replaceMain: (id: string) => { sessionId = id; notify(); },
    clearMain: () => { sessionId = ""; notify(); },
  },
  effect: (fn: () => unknown) => fn(),
};

function NativeWorkspaces(props: any) {
  const sessions=props.useSessions((s:any)=>s);
  return <div><div data-sidebar-workspace-header=""><button aria-label={props.t("workspace.add")} onClick={props.requestAddWorkspace}>{props.t("workspace.add")}</button></div>
    {props.useStore((s:any)=>s.groupBy)!=="flat" && <ul data-native-workspaces>{props.useWorkspaces((s:any)=>s.items).map((w:any)=><li key={w.workspaceId}>{w.title}</li>)}</ul>}
    <div role="tree">{sessions.ids.map((id:string)=><div role="treeitem" key={id}><button onClick={()=>props.open(id)}>{sessions.byId[id].title}</button><button aria-label={sessions.byId[id].title+"菜单"} onClick={()=>props.requestSessionRename(id)}>⋯</button></div>)}</div>
  </div>;
}
const workspaceSnapshot = {items:[
  {workspaceId:"fixture-controller-workspace",title:"主控 Agent",sessionIds:["controller-session"]},
  {workspaceId:"fixture-assistant-workspace",title:"设备接入回归 · 助理",sessionIds:["assistant-session"]},
  {workspaceId:"demo-project",title:"设备接入回归",path:"/example/device-tests",sessionIds:["worker-session"]},
],archivedSessionIds:[]};
const sessionSnapshot = {ids:["controller-session","assistant-session","worker-session"],byId:{
  "controller-session":{id:"controller-session",title:"主控对话"},
  "assistant-session":{id:"assistant-session",title:"已有助理对话"},
  "worker-session":{id:"worker-session",title:"已有执行对话"},
}};
(window as any).__fixtureWorkspace = {rename:(id:string,title:string)=>{
  const workspace=workspaceSnapshot.items.find(w=>w.workspaceId===id);
  if(workspace)workspace.title=title;
  notify();
}};
function WorkspaceRegion() {
  useSyncExternalStore(subscribeRoot, () => rootRevision);
  const Component = entries["sidebar.workspaces"]![0]!.component;
  return <Component usePanelInfo={(fn: any)=>fn({activePanelId:panel})} useStore={(fn:any)=>fn({groupBy:"workspace",sessionOrderByAccount:{}})} requestSessionRename={(id:string)=>{const name=window.prompt("对话名称",(sessionSnapshot.byId as any)[id].title); if(name){(sessionSnapshot.byId as any)[id].title=name;notify();}}} useWorkspaceShortcuts={(fn: any)=>fn({addRequested:false})} useWorkspaces={(fn: any)=>fn(workspaceSnapshot)} useSessions={(fn: any)=>fn(sessionSnapshot)} actions={{}}
    open={(id:string)=>ctx.uiWorkspace.openSession(id)} startSession={(id:string)=>ctx.uiWorkspace.openSession("new:"+id)}
    closeAddWorkspace={()=>{}} requestAddWorkspace={()=>{throw Error("native directory picker invoked");}} t={()=>"添加工作区"} />;
}
// DSH 0.2.2 owns the icon factory separately from SidebarRoot's renderSlot.
function NativePanelIcon({id,size,active,renderSlot}:any) {
  const Icon=panelIcons.get(id);
  return Icon ? <Icon size={size} active={active}/> : renderSlot('sidebar.panellist',{size,active},{only:id});
}
function NativeSidebar(props: any) {
  const [moreOpen,setMoreOpen] = useState(false);
  const entries=props.usePanels((x:any)=>x), unpinned=props.useEntryPins((x:any)=>x);

  return <aside aria-label="宿主侧栏" style={{ width: props.collapsed ? 72 : 280, flexShrink: 0, padding: 12, borderRight: "1px solid var(--dsw-alias-border-l2,#e5eaf1)", background: "var(--dsw-alias-bg-base,#f8f9fb)", color: "var(--dsw-alias-label-primary,#263246)" }}>
    <button onClick={props.toggleSidebar} aria-label="收起或展开侧栏">☰</button>
    <h2>deepseek</h2>
    <button onClick={props.startSession}>{props.t("session.new")}</button>
    <nav aria-label="工作导航" style={{ marginTop: 20 }}>
      {entries.filter((e:any)=>!unpinned.includes(e.id)).map(({ id, label }: any) => <button key={id} aria-label={label} onClick={() => props.selectPanel(id)} style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", padding: 12, textAlign: "left", border: 0, background: "transparent" }}>
        <span aria-hidden="true">{<NativePanelIcon id={id} size={props.collapsed ? 18 : 16} active={false} renderSlot={(name:string,options:any,selection:any)=>h("svg",{"data-native-icon":selection.only,width:options.size,height:options.size},h("circle",{cx:8,cy:8,r:5}))}/>}</span>
        {!props.collapsed && <span>{label}</span>}
      </button>)}
      {props.useEntryActions((x:any)=>x) && <primitiveFixture.Menu open={moreOpen} anchor={<button aria-label="更多" aria-expanded={moreOpen} onClick={()=>setMoreOpen(v=>!v)}>更多</button>}>
        {props.renderSlot("sidebar.panellist.actions",{entries:entries.map((e:any)=>({...e,active:props.usePanelInfo((p:any)=>p.activePanelId)===e.id})),onOpen:props.selectPanel,onDismiss:()=>setMoreOpen(false)})}
      </primitiveFixture.Menu>}
    </nav>
    <WorkspaceRegion />
    {props.renderSlot("sidebar.settings", {})}
  </aside>;
}
const SidebarOutlet = React.memo(function SidebarOutlet({collapsed, toggleSidebar}: any) {
  useSyncExternalStore(subscribeRoot, () => rootRevision);
  const Sidebar = entries.sidebar![0]!.component;
  return <Sidebar collapsed={collapsed} toggleSidebar={toggleSidebar} usePanels={(fn: any) => fn([{ id: "plugins", label: "插件" }])} useEntryPins={(fn: any) => fn([])} useEntryActions={(fn: any) => fn(false)} usePanelInfo={(fn: any) => fn({ activePanelId: panel })} startSession={() => {}} selectPanel={ctx.layout.selectPanel} t={(key: string) => key === "session.new" ? "新建对话" : key} renderSlot={(name: string, _props: unknown, options: any) => name === "sidebar.panellist" ? h("svg", { "data-native-icon": options?.only ?? "all", width: 16, height: 16 }, h("circle", { cx: 8, cy: 8, r: 5 })) : null} />;
});
function Shell() {
  useSyncExternalStore(subscribe, () => revision);
  const [collapsed, setCollapsed] = useState(false);
  const toggleSidebar = React.useCallback(() => setCollapsed(value => !value), []);
  const Main = registered.get("main"), Overlay = registered.get("shell.overlay");
  return <div style={{ display: "flex", height: "100vh", fontFamily: "system-ui", color: "#263246" }}>
    <SidebarOutlet collapsed={collapsed} toggleSidebar={toggleSidebar} />
    <main style={{ flex: 1, minWidth: 0, paddingTop:fixturePlatform === "win32" ? 48 : 0, boxSizing:"border-box" }}>{panel === "amr-test-work" && Main ? <Main /> : sessionId.startsWith("controller-") ? <ConversationFixture key={sessionId}/> : sessionId === "worker-session" ? <><small>worker-session</small><WorkerConversation/></> : <div style={{ padding: 80 }}>DSH 原生页面 · {sessionId}</div>}</main>
    {Overlay && <Overlay />}
  </div>;
}
(window as any).__ModuleLoader__ = { load: (module: any) => { module.factory((name: string) => name === "react" ? React : primitiveFixture).apply(ctx); notify(); } };
flushSync(() => createRoot(document.getElementById("root")!).render(<Shell />));
const script = document.createElement("script");
script.src = "/client.js";
document.body.append(script);
