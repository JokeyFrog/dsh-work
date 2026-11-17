import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../src/client.js',import.meta.url),'utf8');
const snapshot = {projects:[{controller:{},chatSessionId:'controller-session',assistant:{workspaceId:'controller'},target:{kind:'local',workspaceId:'controller'}}],botAuthenticated:true,account:{username:'oa-user'}};
const iconFixture = Object.fromEntries(['IconQueueOutlineRegular','IconChecklistOutlineRegular','IconAgentPresetOutlineRegular',
  'IconClockOutlineRegular','IconAlarmClockOutlineRegular','IconDeliverDocRegular','IconApiOutlineRegular','IconSettingsOutlineRegular'].map(name=>[name,name]));
function fixture(fetchState = async()=>snapshot, expandedProjects = {}, lateSidebar = false) {
  const native = ()=>{}, workspace = ()=>{};
  const entries = {sidebar:[{component:native,children:{'sidebar.workspaces':{kind:'single'}}}], 'sidebar.workspaces':[{component:workspace}], 'main.conversation':[{component:native}], 'conversation.session':[{component:native}], 'conversation.chat.flow':[{component:native}]};
  if (lateSidebar) entries.sidebar = [];
  const slotListeners = new Map();
  let renderedSidebar = native;
  const publishRoot = () => { renderedSidebar = entries.sidebar[0]?.component; };
  const registered = new Map(), panelIcons = new Map(), cleanup=[], messages={}, queue=[], timers=[], frames=[];
  const eventHandlers=new Map();
  const remote={session:{}};
  let selection={sessionId:'previous-session'}, panel='plugins';
  const ctx={
    inject:(_names,fn)=>fn(Object.assign(Object.create(ctx),{remote})),
    slots:{entries:name=>entries[name]??[], subscribe:(name,fn)=>{slotListeners.set(name,fn);return ()=>slotListeners.delete(name);},
    provideRoot:()=>{publishRoot();return publishRoot;},inject:(_name,fn)=>{cleanup.push(fn());},register:(options,component)=>{
      assert.ok(options.name);assert.notEqual(options.name,'sidebar','native child-slot ownership must not be duplicated');
      if(options.name==='sidebar.panellist')panelIcons.set(options.id,component);else registered.set(options.name,component);return ()=>{};
    }},
    layout:{panelInfo:{subscribe:()=>()=>{},getSnapshot:()=>({activePanelId:panel})},selectPanel:id=>{panel=id;}},
    uiWorkspace:{selection:{getSnapshot:()=>selection},openSession:id=>{selection={sessionId:id};panel=null;},replaceMain:id=>{selection={sessionId:id};},clearMain:()=>{selection={};}},
    effect:fn=>cleanup.push(fn()),
  };
  const React={createElement:(type,props,...children)=>({type,props,children}),useSyncExternalStore:(_sub,get)=>get(),useMemo:fn=>fn(),useEffect:()=>{},useState:value=>[typeof value === "object" && value !== null ? expandedProjects : value,()=>{}],useRef:value=>({current:value})};
  vm.runInNewContext(source,{window:{dshDesktop:{fileActions:{}},__ModuleLoader__:{load:module=>module.factory(name=>name === "react" ? React : {HoverCard:"host-hover",HoverCardGroup:"host-hover-group",Menu:"host-menu",Tooltip:"host-tooltip",...iconFixture}).apply(ctx)},addEventListener:(name,fn)=>{if(!eventHandlers.has(name))eventHandlers.set(name,new Set());eventHandlers.get(name).add(fn);messages[name]=event=>Promise.all([...eventHandlers.get(name)].map(fn=>fn(event)));},removeEventListener:(name,fn)=>eventHandlers.get(name)?.delete(fn)},fetch:async()=>({ok:true,json:fetchState,headers:{get:()=>"attachment; filename*=UTF-8''report.txt"},blob:async()=>new Blob(['original fixture bytes'])}),location:{origin:'dsh-app://app',href:'dsh-app://app/'},document:{querySelectorAll:()=>frames},queueMicrotask:fn=>queue.push(fn),setInterval:fn=>{timers.push(fn);return timers.length;},clearInterval:()=>{},setTimeout,clearTimeout,AbortController,AbortSignal,URL});
  const tabs=()=>{const overlay=registered.get('shell.overlay')();return (overlay?overlay.children[0]:registered.get('main')().children[0].children[0]).type().children;};
  return {ctx,remote,entries,registered,panelIcons,messages,queue,tabs,cleanup,native,workspace,timers,frames,
    replaceSidebar:component=>{entries.sidebar=component?[{component}]:[];slotListeners.get('sidebar')?.();},
    get renderedSidebar(){return renderedSidebar;},get selection(){return selection;},get panel(){return panel;}};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const props={usePanels:fn=>fn([{id:'plugins'}]),useEntryPins:fn=>fn(['automation']),useEntryActions:fn=>fn(true),usePanelInfo:fn=>fn({activePanelId:'plugins'}),t:key=>key,startSession:()=>{},selectPanel:()=>{}};

test('only the current same-origin Work iframe can save original files through native file actions',async()=>{
  const f=fixture();f.queue[0]();await tick();
  const saves=[],responses=[],frame={postMessage:(data,origin)=>responses.push({data,origin})};
  f.frames.push({contentWindow:frame});
  f.ctx.fileActions={save:async source=>{saves.push({name:source.name,bytes:await(await source.read()).text()});return {status:'requested'};}};
  const data={type:'amr-test-work/download-file',id:'request-1',key:'im:file',name:'fallback.txt'};
  await f.messages.message({origin:'https://evil.invalid',source:frame,data});
  await f.messages.message({origin:'dsh-app://app',source:{},data});
  assert.equal(saves.length,0);
  await f.messages.message({origin:'dsh-app://app',source:frame,data});
  assert.deepEqual(saves,[{name:'report.txt',bytes:'original fixture bytes'}]);
  assert.equal(responses[0].data.status,'requested');assert.equal(responses[0].origin,'dsh-app://app');
});

test('file open and folder reveal use only this client\'s saved receipt and reject forged paths or another account',async()=>{
  let account={username:'owner'};
  const f=fixture(async()=>({...snapshot,account}));f.queue[0]();await tick();
  const responses=[],reveals=[],frame={postMessage:data=>responses.push(data)},path='/client/Downloads/通知.pdf';
  f.frames.push({contentWindow:frame});
  f.ctx.fileActions={save:async()=>({status:'saved',path})};
  f.remote.session.openWorkspacePath=async request=>{reveals.push(request);return {ok:true};};
  assert.equal(f.ctx.remote,undefined);
  const message=data=>f.messages.message({origin:'dsh-app://app',source:frame,data});
  await message({type:'amr-test-work/reveal-file',id:'before',key:'im:file',path:'/forged/path'});
  assert.equal(reveals.length,0);assert.match(responses.at(-1).error,/先.*下载/);
  await message({type:'amr-test-work/open-file',id:'before-open',key:'im:file',path:'/forged/path'});
  assert.equal(reveals.length,0);assert.match(responses.at(-1).error,/先.*下载/);
  await message({type:'amr-test-work/download-file',id:'save',key:'im:file',name:'通知.pdf'});
  assert.equal(responses.at(-1).canReveal,true);assert.equal(responses.at(-1).path,undefined);
  await f.messages.message({origin:'https://evil.invalid',source:frame,data:{type:'amr-test-work/reveal-file',id:'evil',key:'im:file'}});
  await f.messages.message({origin:'https://evil.invalid',source:frame,data:{type:'amr-test-work/open-file',id:'evil-open',key:'im:file'}});
  await f.messages.message({origin:'dsh-app://app',source:{},data:{type:'amr-test-work/open-file',id:'other-frame',key:'im:file'}});
  assert.equal(reveals.length,0);
  await message({type:'amr-test-work/reveal-file',id:'reveal',key:'im:file',path:'/forged/path'});
  assert.equal(reveals.length,1);assert.equal(reveals[0].path,path);assert.equal(reveals[0].action,'reveal');
  await message({type:'amr-test-work/open-file',id:'open',key:'im:file',path:'/forged/path'});
  assert.equal(reveals.length,2);assert.equal(reveals[1].path,path);assert.equal(reveals[1].action,'open');
  assert.equal(responses.at(-1).type,'amr-test-work/open-result');assert.equal(responses.at(-1).status,'opened');
  account={username:'other'};await f.timers[0]();await tick();
  await message({type:'amr-test-work/reveal-file',id:'other',key:'im:file'});
  assert.equal(reveals.length,2);assert.match(responses.at(-1).error,/先.*下载/);
  await message({type:'amr-test-work/open-file',id:'other-open',key:'im:file'});
  assert.equal(reveals.length,2);assert.match(responses.at(-1).error,/先.*下载/);
});

test('native file-open failure preserves the save receipt for retry',async()=>{
  const f=fixture();f.queue[0]();await tick();
  const responses=[],frame={postMessage:data=>responses.push(data)};
  f.frames.push({contentWindow:frame});
  f.ctx.fileActions={save:async()=>({status:'saved',path:'/client/Downloads/通知.pdf'})};
  const message=(type,id)=>f.messages.message({origin:'dsh-app://app',source:frame,data:{type:'amr-test-work/'+type+'-file',id,key:'im:file'}});
  await message('download','save');
  f.remote.session.openWorkspacePath=async()=>({ok:false});
  await message('open','first');assert.match(responses.at(-1).error,/无法打开文件/);
  f.remote.session.openWorkspacePath=async request=>{assert.equal(request.path,'/client/Downloads/通知.pdf');return {ok:true};};
  await message('open','retry');assert.equal(responses.at(-1).status,'opened');
});

test('worker answer and native copy omit the receipt without editing original or subsequent turns',async()=>{
  const f=fixture(async()=>({...snapshot, projects:[{...snapshot.projects[0],reportSessionIds:['worker']}]}));
  f.queue[0](); await tick();
  const report = JSON.stringify({status:'needs_info',summary:'请核对仓位规则。',questions:['是否支持五位数字？'],nextStep:'确认后验证。'});
  const prose = '已定位正则约束。';
  const blocks = [{kind:'reasoning',text:'保持原文'}, {kind:'text',text:prose+'\n\nAMR_RESULT'}, {kind:'text',text:report}, {kind:'image',attachment:{id:'image'}}];
  const original = structuredClone(blocks);
  function render(data, kind, sessionId='worker', instructed=false) {
    const props={sessionId,useChat:fn=>fn({locations:{getTurn:()=>['input']},nodes:new Map([['input',{data:{source:{kind:instructed?'amr-worker-report':'user'}}}]])}),renderSlot:(_slot,owner)=>owner.node.data};
    const flow=f.entries['conversation.chat.flow'][0].component(props);
    return flow.props.renderSlot('conversation.chat.node',{node:{kind,data}});
  }
  const data={turn:1,blocks};
  for(const visible of [render(data,'assistant-step').blocks,render({turn:1,closing:data},'turn-tail').closing.blocks,
      render(data,'assistant-step','new-worker',true).blocks]) {
    assert.deepEqual(Array.from(visible,b=>({...b})),[blocks[0],{kind:'text',text:prose+'\n\n'},blocks[3]]);
  }
  assert.deepEqual(blocks,original);
  for(const raw of ['AMR_RES','AMR_RESULT','AMR_RESULT\r\n{"sta','AMR_RESULT {"status":"ready"}']) {
    const stream={turn:1,status:'running',blocks:[{kind:'text',text:prose+'\n'+raw}]};
    assert.equal(render(stream,'assistant-step').blocks[0].text,prose+'\n');
  }
  assert.match(render({turn:1,blocks:[{kind:'text',text:'AMR_RESULT\n'+report}]},'assistant-step').blocks[0].text,/请核对仓位规则。\n\n是否支持五位数字？/);
  for(const example of ['字段 AMR_RESULT 供主控读取。','```text\nAMR_RESULT\n'+report+'\n```\n这个示例用于说明格式。']) {
    const ordinary={turn:1,blocks:[{kind:'text',text:example}]};
    assert.equal(render(ordinary,'assistant-step'),ordinary);
  }
  assert.equal(render(data,'assistant-step','unrelated'),data);
  assert.equal(render({...data,turn:2},'assistant-step').blocks,blocks);
  assert.equal(render(data,'user'),data);
});

test('controller rotation retains a continuous history surface and native composer; draft and running reply defer navigation',async()=>{
  let current=structuredClone(snapshot);
  const f=fixture(async()=>current);f.queue[0]();await tick();
  f.entries.sidebar[0].component(props).props.startSession();await tick();
  const viewProps=(draft='',running=false)=>({sessionId:f.selection.sessionId,useInput:fn=>fn({draft,attachmentIds:[]}),useSession:fn=>fn({blank:true,awaitingFirstTurn:true,running}),renderFactorySlot:(...args)=>args});
  let view=f.entries['main.conversation'][0].component(viewProps('未发送的草稿'));
  assert.equal(view.props.useSession(s=>s.blank),false);
  assert.equal(view.props.renderFactorySlot('conversation.content',{hero:true})[1].hero,false);
  const history=f.entries['conversation.session'][0].component(viewProps());
  assert.notEqual(history.type,f.native,'empty active segment must still mount continuous history');
  current.projects[0].chatSessionId='next';f.timers[0]();await tick();assert.equal(f.selection.sessionId,'controller-session');
  f.entries['main.conversation'][0].component(viewProps('',true));f.timers[0]();await tick();assert.equal(f.selection.sessionId,'controller-session');
  f.entries['main.conversation'][0].component(viewProps());f.timers[0]();await tick();assert.equal(f.selection.sessionId,'next');
  assert.notEqual(f.entries['conversation.session'][0].component(viewProps()).type,f.native);
  f.ctx.uiWorkspace.openSession('worker');f.timers[0]();await tick();assert.equal(f.selection.sessionId,'worker');
  assert.equal(f.entries['conversation.session'][0].component(viewProps()).type,f.native);
});

test('an already mounted sidebar observes installation and unload without a layout change',async()=>{
  const f=fixture(); f.queue[0](); await tick();
  assert.notEqual(f.renderedSidebar,f.native);
  assert.deepEqual(Array.from(f.renderedSidebar(props).props.usePanels(x=>x).slice(0,2),x=>x.id),['messages','todos']);
  for(const dispose of f.cleanup.reverse())dispose?.();
  assert.equal(f.renderedSidebar,f.native);
});

test('late and replacement native sidebar registrations are decorated and restored',async()=>{
  const f=fixture(undefined,{},true); f.queue[0](); await tick();
  f.replaceSidebar(f.native);
  const old=f.entries.sidebar[0];
  assert.notEqual(old.component,f.native);
  const replacement=()=>{};
  f.replaceSidebar(replacement);
  assert.equal(old.component,f.native);
  assert.notEqual(f.renderedSidebar,replacement);
  assert.equal(f.renderedSidebar(props).type,replacement);
  for(const dispose of f.cleanup.reverse())dispose?.();
  assert.equal(f.renderedSidebar,replacement);
  f.replaceSidebar(f.native);
  assert.equal(f.entries.sidebar[0].component,f.native);
});

test('native sidebar switches navigation and filters workspaces, then restores DSH without copying its data',async()=>{
  const f=fixture();f.queue[0]();await tick();
  assert.equal(f.panel,'amr-test-work');
  const sidebar=f.entries.sidebar[0].component(props);
  assert.equal(sidebar.type,f.native);
  assert.deepEqual(Array.from(sidebar.props.usePanels(x=>x).slice(0,2),x=>x.id),['messages','todos']);
  assert.equal(sidebar.props.usePanels(x=>x).some(e=>e.id==='projects'),false);
  assert.deepEqual(Array.from(sidebar.props.useEntryPins(x=>x)),['controller','runs','calendar','documents','bots','cast','settings']);
  assert.equal(sidebar.props.useEntryActions(x=>x),true);
  let dismissed = false, opened;
  const more = sidebar.props.renderSlot('sidebar.panellist.actions', {
    entries:sidebar.props.usePanels(x=>x), onDismiss:()=>dismissed=true, onOpen:id=>opened=id,
  });
  assert.deepEqual(Array.from(more,e=>e.children[0]),['主控配置','执行记录','日历与会议','云文档','HikBot','会议室投屏','设置']);
  more[1].props.onSelect();assert.equal(dismissed,true);assert.equal(opened,'runs');
  const workspaces={items:[{workspaceId:'controller',sessionIds:['controller-session']},{workspaceId:'other',sessionIds:['previous-session']}],phase:'ready'};
  const sessions={ids:['controller-session','previous-session'],byId:{'controller-session':{},'previous-session':{}}};
  const workspaceProps={useStore:fn=>fn({sessionOrderByAccount:{}}),usePanelInfo:fn=>fn({activePanelId:"amr-test-work"}),useWorkspaceShortcuts:fn=>fn({addRequested:false}),useWorkspaces:fn=>fn(workspaces),useSessions:fn=>fn(sessions),actions:{retainAccountKeys:()=>{throw Error('must retain hidden workspace preferences');}}};
  let tree=f.entries['sidebar.workspaces'][0].component(workspaceProps);
  assert.deepEqual(Array.from(tree.props.useWorkspaces(x=>x.items),x=>x.workspaceId),['controller']);
  assert.deepEqual(Array.from(tree.props.useSessions(x=>x.ids)),['controller-session']);
  tree.props.actions.retainAccountKeys([]);
  f.tabs()[0].props.onClick();
  assert.equal(f.selection.sessionId,'previous-session');assert.equal(f.panel,'plugins');
  const restored=f.entries.sidebar[0].component(props);
  assert.deepEqual(restored.props.useEntryPins(x=>x),['automation']);
  assert.equal(restored.props.useEntryActions(x=>x),true);
  tree=f.entries['sidebar.workspaces'][0].component(workspaceProps);
  assert.equal(tree.props.useWorkspaces(x=>x),workspaces);
  assert.equal(tree.props.useSessions(x=>x),sessions);
  for(const dispose of f.cleanup.reverse())dispose?.();
  assert.equal(f.entries.sidebar[0].component,f.native);assert.equal(f.entries['sidebar.workspaces'][0].component,f.workspace);
});

test('a late state response cannot reopen controller after switching back to DSH',async()=>{
  let resolve;const f=fixture(()=>new Promise(r=>resolve=r));
  f.queue[0]();await tick();f.tabs()[0].props.onClick();resolve(snapshot);await tick();
  assert.equal(f.selection.sessionId,'previous-session');assert.equal(f.panel,'plugins');
});

test('workspace pages use embedded view and untrusted session messages are ignored',async()=>{
  const f=fixture();f.queue[0]();await tick();
  f.entries.sidebar[0].component(props).props.selectPanel('messages');
  assert.equal(f.registered.get('main')().children[1].props.src,'amr-test-work/?embedded=1&view=messages');
  f.messages.message({origin:'https://untrusted.example',data:{type:'amr-test-work/open-session',sessionId:'other'}});
  assert.equal(f.selection.sessionId,'previous-session');
});

test('controller settings retain the configured model while the provider catalog is loading',async()=>{
  const {renderToStaticMarkup}=await import('react-dom/server');
  const React=await import('react');
  const {ControllerPanel}=await import('../web/controller.tsx');
  const html=renderToStaticMarkup(React.createElement(ControllerPanel,{
    s:{projects:[{...snapshot.projects[0],assistant:{workspaceId:'controller',provider:'configured-provider',model:'configured-model'},controller:{phase:'idle',rules:[],memories:[]}}],todos:[],runs:[]},
    catalog:{models:[{id:'another-model',provider:'another-provider',name:'Another model'}]},run:()=>{},onChannelSettings:()=>{},
  }));
  assert.match(html,/<option[^>]*selected=""[^>]*>configured-model（暂不可用）<\/option>/);
  assert.doesNotMatch(html,/<option[^>]*selected=""[^>]*>Another model/);
});

test('Work uses OA footer and controller menu opens settings while native chat remains accessible',async()=>{
  const f=fixture();f.queue[0]();await tick();
  const nativeFooter={native:true};
  let sidebar=f.entries.sidebar[0].component({...props,renderSlot:()=>nativeFooter});
  const footer=sidebar.props.renderSlot('sidebar.settings',{});
  assert.equal(footer.children[0].children[0],'oa-user');
  assert.ok(footer.children.some(node=>node?.props?.['aria-label']==='退出登录'));
  sidebar.props.selectPanel('controller');
  assert.equal(f.panel,'amr-test-work');
  assert.match(f.registered.get('main')().children[1].props.src,/view=controller$/);
  sidebar.props.startSession();await tick();
  assert.equal(f.selection.sessionId,'controller-session');
  assert.deepEqual(Array.from(f.tabs(),x=>x.children[0]),['DSH','Work']);
  f.tabs()[0].props.onClick();
  sidebar=f.entries.sidebar[0].component({...props,renderSlot:()=>nativeFooter});
  assert.equal(sidebar.props.renderSlot('sidebar.settings',{}),nativeFooter);
});

// The mode control must retain one shell anchor across panel/session changes.
test('mode switch retains the same visible anchor when leaving a Work page', async()=>{
  const f=fixture(); f.queue[0](); await tick();
  const work=f.registered.get('shell.overlay')();
  assert.ok(work, 'Work pages must use the persistent shell switch');
  f.tabs()[0].props.onClick();
  const dsh=f.registered.get('shell.overlay')();
  assert.deepEqual(dsh.props.style, work.props.style);
  assert.equal(dsh.children[0].type, work.children[0].type);
});

test('Work uses native menu icons at the requested size and forwards DSH slot selection',async()=>{
  const f=fixture();f.queue[0]();await tick();
  const calls=[], renderSlot=(...args)=>{calls.push(args);return 'native';};
  let sidebar=f.entries.sidebar[0].component({...props,renderSlot});
  const icon = f.panelIcons.get('messages')({size:16});
  assert.equal(icon.type,'IconQueueOutlineRegular');
  assert.equal(icon.props.size,16);
  sidebar.props.renderSlot('sidebar.brand.mark',{size:24},{fallback:'brand'});
  assert.deepEqual(calls[0],['sidebar.brand.mark',{size:24},{fallback:'brand'}]);
  sidebar=f.entries.sidebar[0].component({...props,collapsed:true,renderSlot});
  const collapsedIcon = f.panelIcons.get('messages')({size:18});
  assert.equal(collapsedIcon.type,icon.type);
  assert.equal(collapsedIcon.props.size,18);
  f.tabs()[0].props.onClick();
  sidebar=f.entries.sidebar[0].component({...props,renderSlot});
  sidebar.props.renderSlot('sidebar.panellist',{size:16},{only:'plugins'});
  assert.deepEqual(calls.at(-1),['sidebar.panellist',{size:16},{only:'plugins'}]);
});


test('Work add project opens the existing target picker and DSH restores the native action',async()=>{
  const f=fixture();f.queue[0]();await tick();
  let nativeAdds=0, closes=0;
  const workspaceProps={useStore:fn=>fn({sessionOrderByAccount:{}}),usePanelInfo:fn=>fn({activePanelId:"amr-test-work"}),useWorkspaceShortcuts:fn=>fn({addRequested:false}),useWorkspaces:fn=>fn({items:[]}),useSessions:fn=>fn({ids:[],byId:{}}),actions:{},requestAddWorkspace:()=>nativeAdds++,closeAddWorkspace:()=>closes++};
  let tree=f.entries['sidebar.workspaces'][0].component(workspaceProps);
  const current=f.registered.get('main')().children[1].props.src;
  tree.props.requestAddWorkspace();
  assert.equal(nativeAdds,0);assert.equal(closes,1);
  assert.equal(f.registered.get('main')().children[1].props.src,current);
  const dialog=f.registered.get('shell.overlay')().children.find(node=>node.type?.name==='ProjectDialog').type();
  assert.equal(dialog.type,'dialog');
  assert.match(dialog.children[0].props.src,/createProject=1/);
  assert.equal(tree.props.useWorkspaceShortcuts(x=>x.addRequested),false);
  f.tabs()[0].props.onClick();
  tree=f.entries['sidebar.workspaces'][0].component(workspaceProps);
  tree.props.requestAddWorkspace();assert.equal(nativeAdds,1);
});

test('project dialog accepts completion only from its current same-origin frame and a known project',async()=>{
  const project={...snapshot.projects[0],id:'new-project'};
  const f=fixture(async()=>({...snapshot,projects:[project]}));f.queue[0]();await tick();
  const workspaceProps={useStore:fn=>fn({sessionOrderByAccount:{}}),usePanelInfo:fn=>fn({activePanelId:'amr-test-work'}),useWorkspaceShortcuts:fn=>fn({addRequested:false}),useWorkspaces:fn=>fn({items:[]}),useSessions:fn=>fn({ids:[],byId:{}}),actions:{},closeAddWorkspace:()=>{}};
  f.entries['sidebar.workspaces'][0].component(workspaceProps).props.requestAddWorkspace();
  const frame={};f.frames.push({contentWindow:frame});
  const before=f.registered.get('main')().children[1].props.src;
  const data={type:'amr-test-work/project-created',projectId:project.id};
  await f.messages.message({origin:'https://other.invalid',source:frame,data});
  await f.messages.message({origin:'dsh-app://app',source:{},data});
  await f.messages.message({origin:'dsh-app://app',source:frame,data:{...data,projectId:'unknown'}});
  assert.equal(f.registered.get('main')().children[1].props.src,before);
  await f.messages.message({origin:'dsh-app://app',source:frame,data});
  assert.match(f.registered.get('main')().children[1].props.src,/view=project-settings&project=new-project/);
});

test('native menu renders the unseen count on its right without replacing its text label',async()=>{
  const f=fixture(async()=>({...snapshot,newTodos:12}));f.queue[0]();await tick();
  const sidebar=f.entries.sidebar[0].component({...props,renderSlot:()=>null});
  const badge=f.panelIcons.get('todos')({size:16});
  assert.equal(badge.children.at(-1).children[0],12);
  assert.equal(badge.children.at(-1).props.style.right,8);
  assert.equal(sidebar.props.usePanels(x=>x).find(x=>x.id==='todos').label,'待办事项');
});

test('Work opens project pages and renders ordinary conversations through the native flat list', async()=>{
  const project={id:'business',name:'业务项目',assistant:{workspaceId:'assistant',name:'业务项目项目助理'},target:{kind:'local',workspaceId:'worker',name:'执行目录',path:'/worker'}};
  const f=fixture(async()=>({...snapshot,projects:[...snapshot.projects,project]}), {business:false});f.queue[0]();await tick();
  const workspaceProps={useStore:fn=>fn({sessionOrderByAccount:{}}),usePanelInfo:fn=>fn({activePanelId:"amr-test-work"}),useWorkspaceShortcuts:fn=>fn({addRequested:false}),useWorkspaces:fn=>fn({items:[{workspaceId:'assistant',sessionIds:['a']},{workspaceId:'worker',sessionIds:['w']},{workspaceId:'controller',sessionIds:['controller-session']}]}),useSessions:fn=>fn({ids:['a','w'],byId:{a:{id:'a',title:'助理对话'},w:{id:'w',title:'执行对话'}}}),actions:{},open:()=>{}};
  const tree=f.entries['sidebar.workspaces'][0].component(workspaceProps);
  assert.equal(tree.type.name,'ProjectTree');
  const rendered=tree.type(tree.props);
  const nodes=[];const visit=n=>{if(!n||typeof n!=='object')return;if(Array.isArray(n)){n.forEach(visit);return;}nodes.push(n);if(typeof n.type==='function' && n.type.name==='ProjectRow')visit(n.type(n.props));if(n.props?.anchor)visit(n.props.anchor);n.children?.forEach(visit);};visit(rendered);
  assert.equal(nodes.filter(n=>n.props?.['data-project-id']==='business').length,1);
  assert.equal(nodes.filter(n=>n.type==='details').length,0);
  const native=nodes.find(n=>n.type===f.workspace);
  assert.ok(native,'ordinary chats must render through the original DSH component');
  assert.deepEqual(Array.from(native.props.useSessions(x=>x.ids)),['a','w']);
  assert.equal(nodes.filter(n=>n.props?.className==='amr-project-assistant').length,0);
  const settings=nodes.find(n=>n.type==='button'&&n.children.includes('业务项目'));
  settings.props.onClick();
  assert.match(f.registered.get('main')().children[1].props.src,/view=todos.*project=business/);
  f.tabs()[0].props.onClick();
  assert.equal(f.entries['sidebar.workspaces'][0].component(workspaceProps).type,f.workspace);
});

test('native work conversation reordering preserves hidden DSH projects and their preferences',async()=>{
  const project={id:'business',name:'业务',assistant:{workspaceId:'assistant'},target:{kind:'local',workspaceId:'worker'}};
  const f=fixture(async()=>({...snapshot,projects:[project]}));f.queue[0]();await tick();
  const saved={__flat_session_order__:['a','hidden','b'],other:['hidden']};
  const writes=[];
  const workspaceProps={useStore:fn=>fn({sessionOrderByAccount:saved}),usePanelInfo:fn=>fn({activePanelId:'amr-test-work'}),useWorkspaceShortcuts:fn=>fn({}),useWorkspaces:fn=>fn({items:[{workspaceId:'worker',sessionIds:['a','b']},{workspaceId:'other',sessionIds:['hidden']}]}),useSessions:fn=>fn({ids:['a','hidden','b'],byId:{a:{},b:{},hidden:{}}}),actions:{setSessionOrder:(...args)=>writes.push(args),syncSessionOrders:orders=>writes.push(orders)}};
  const tree=f.entries['sidebar.workspaces'][0].component(workspaceProps);
  tree.props.actions.setSessionOrder('__flat_session_order__',['b','a'],{__flat_session_order__:['a','b']});
  assert.deepEqual(Array.from(writes[0][1]),['b','hidden','a']);
  assert.deepEqual(writes[0][2].other,['hidden']);
  tree.props.actions.syncSessionOrders({__flat_session_order__:['b','a']});
  assert.deepEqual(Array.from(writes[1].__flat_session_order__),['b','hidden','a']);
  f.tabs()[0].props.onClick();
  assert.equal(f.entries['sidebar.workspaces'][0].component(workspaceProps).props.actions,workspaceProps.actions);
});

test('Work project names and local order follow the current native workspace snapshot without rewriting projects',async()=>{
  const local=(id,name)=>({id,name,assistant:{},target:{kind:'local',workspaceId:id}});
  const projects=[local('b','旧乙'),{id:'cloud',name:'云项目',assistant:{},target:{kind:'cloud'}},{id:'controller',controller:true,name:'主控',assistant:{},target:{kind:'local',workspaceId:'controller'}},local('a','旧甲')];
  const f=fixture(async()=>({...snapshot,projects}));f.queue[0]();await tick();
  const props={useStore:fn=>fn({sessionOrderByAccount:{}}),usePanelInfo:fn=>fn({}),useWorkspaceShortcuts:fn=>fn({}),useWorkspaces:fn=>fn({items:[{workspaceId:'a',title:'  当前甲  ',sessionIds:[]},{workspaceId:'b',title:'当前乙',sessionIds:[]}]}),useSessions:fn=>fn({ids:[],byId:{}}),actions:{}};
  const tree=f.entries['sidebar.workspaces'][0].component(props), rows=[];
  const walk=node=>{if(!node||typeof node!=='object')return;if(Array.isArray(node)){node.forEach(walk);return;}if(node.type?.name==='ProjectRow')rows.push(node.props.project);node.children?.forEach(walk);};
  walk(tree.type(tree.props));
  assert.deepEqual(rows.map(p=>p.name),['当前甲','当前乙','云项目']);
  assert.deepEqual(projects.filter(p=>!p.controller).map(p=>p.name),['旧乙','云项目','旧甲']);
});

test('opening Work defaults to todos on every entry and pending shortcuts retain their full scope',async()=>{
  const f=fixture();f.queue[0]();await tick();
  const frame=()=>f.registered.get('main')().children[1];
  assert.equal(frame().props.src,'amr-test-work/?embedded=1&view=todos');
  f.entries.sidebar[0].component(props).props.selectPanel('todos');
  const opening=frame().props.key;
  f.entries.sidebar[0].component(props).props.selectPanel('todos');
  assert.notEqual(frame().props.key,opening);
  const frameWindow = {}; f.frames.push({contentWindow:frameWindow});
  f.messages.message({origin:'dsh-app://app',source:frameWindow,data:{type:'amr-test-work/open-pending-todos'}});
  assert.equal(frame().props.src,'amr-test-work/?embedded=1&view=todos&todoFilter=pending');
  f.messages.message({origin:'https://untrusted.example',source:frameWindow,data:{type:'amr-test-work/open-owner-todos'}});
  assert.match(frame().props.src,/todoFilter=pending$/);
  f.messages.message({origin:'dsh-app://app',source:{},data:{type:'amr-test-work/open-owner-todos'}});
  assert.match(frame().props.src,/todoFilter=pending$/);
  f.messages.message({origin:'dsh-app://app',source:frameWindow,data:{type:'amr-test-work/open-owner-todos'}});
  assert.equal(frame().props.src,'amr-test-work/?embedded=1&view=todos&todoFilter=owner');
  f.entries.sidebar[0].component(props).props.selectPanel('messages');
  f.tabs()[0].props.onClick();f.tabs()[1].props.onClick();
  assert.equal(frame().props.src,'amr-test-work/?embedded=1&view=todos');
});

test('DSH 0.2.2 icon factories find registered Work glyphs without the SidebarRoot renderSlot override',async()=>{
  const f=fixture();f.queue[0]();await tick();
  for(const id of ['messages','todos','memory']){
    const Icon=f.panelIcons.get(id);assert.equal(typeof Icon,'function');
    for(const size of [16,18]){const glyph=Icon({size,active:true});assert.equal(glyph.props['data-amr-navigation-icon'],id);assert.equal(glyph.props.size,size);}
  }
  f.tabs()[0].props.onClick();
  assert.equal(f.panelIcons.get('messages')({size:16}),null);
});
