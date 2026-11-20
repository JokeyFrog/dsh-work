import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../src/client.js', import.meta.url), 'utf8');
const available = {installed:false,supported:true,platform:'win32',arch:'x64',downloadAvailable:true,downloadUrl:'https://github.com/example/fixture/releases/download/v1/package.zip',releaseUrl:'https://github.com/example/fixture/releases/tag/v1'};
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => {let resolve;const promise = new Promise(r => {resolve = r;});return {promise,resolve};};
const response = (body, status = 200) => ({ok:status < 400,status,json:async()=>body,headers:{get:()=>null},blob:async()=>new Blob(["MZ portable fixture"])});

async function fixture(handle, browser = false) {
  const native = () => {}, entries = {sidebar:[{component:native}]}, registered = new Map(), queue = [], calls = [], saves = [];
  let panel = 'plugins';
  const React = {
    createElement:(type,props,...children)=>({type,props:props ?? {},children}),
    useSyncExternalStore:(_subscribe,get)=>get(),useRef:current=>({current}),useEffect:()=>{},useState:value=>[value,()=>{}],
  };
  const ctx = {
    inject() {},
    fileActions:{save:async source=>{saves.push({name:source.name,bytes:await (await source.read()).text()});return {status:"requested"};}},
    slots:{entries:name=>entries[name] ?? [],subscribe:()=>()=>{},provideRoot:()=>()=>{},inject:(_name,fn)=>fn(),register:(options,component)=>{registered.set(options.name,component);return ()=>{};}},
    layout:{panelInfo:{subscribe:()=>()=>{},getSnapshot:()=>({activePanelId:panel})},selectPanel:id=>{panel=id;}},
    uiWorkspace:{selection:{getSnapshot:()=>({sessionId:'previous'})},openSession:()=>{},replaceMain:()=>{},clearMain:()=>{}},
    effect:fn=>fn(),
  };
  vm.runInNewContext(source, {
    window:{dshDesktop:browser ? undefined : {fileActions:{}},__ModuleLoader__:{load:module=>module.factory(name=>name === 'react' ? React : {}).apply(ctx)},addEventListener:()=>{},removeEventListener:()=>{}},
    fetch:async(url,options)=>{
      const path = url.replace(/^(?:.*\/)?amr-test-work\/api\//, '');
      if (path === 'navigation') return response({projects:[]});
      calls.push({path,method:options.method,body:options.body});
      return handle(path,options,calls);
    },
    document:{},location:{origin:'http://fixture.local',href:'http://fixture.local/'},queueMicrotask:fn=>queue.push(fn),setInterval:()=>1,clearInterval:()=>{},setTimeout,AbortController,AbortSignal,URL,TypeError,
    confirm:()=>assert.fail('cast must not show native confirm'),prompt:()=>assert.fail('cast must not ask for a local path'),alert:()=>assert.fail('cast must not show native alert'),
  });
  queue[0](); await tick();
  const sidebar = () => entries.sidebar[0].component({usePanels:fn=>fn([]),useEntryPins:fn=>fn([]),useEntryActions:fn=>fn(false),usePanelInfo:fn=>fn({}),t:key=>key});
  const open = () => sidebar().props.selectPanel('cast');
  const dialog = () => {const node=registered.get('shell.overlay')().children[1];return node.type();};
  const nodes = node => !node || typeof node !== 'object' ? [] : [node,...node.children.flatMap(nodes)];
  const button = label => nodes(dialog()).find(n=>n.type === 'button' && n.children.includes(label));
  const text = () => nodes(dialog()).flatMap(n=>n.children.filter(c=>typeof c === 'string')).join(' ');
  const page = () => registered.get('main')().children[1].props.src;
  return {calls,saves,open,dialog,button,text,page};
}

test('web downloads a self-contained executable even when DSH runs on Mac; no host launch or install',async()=>{
  const f=await fixture(async path=>response(path==='cast/portable-status' ? {available:true,fileName:'AmrMeetingCast.exe',platform:'win32'} : {}),true);
  f.open();await tick();assert.ok(f.button('下载 Windows 投屏程序'));
  assert.match(f.text(),/需要投屏的 Windows 电脑/);
  const click=f.button('下载 Windows 投屏程序').props.onClick;
  click();click();await tick();await tick();
  assert.deepEqual(f.calls.map(c=>c.path),['cast/portable-status','cast/portable-download']);
  assert.ok(f.calls.every(c=>c.method==='GET'));
  assert.deepEqual(f.saves,[{name:'AmrMeetingCast.exe',bytes:'MZ portable fixture'}]);
  assert.match(f.text(),/已交给浏览器下载/);
  assert.ok(f.button('再次下载'));
});

for (const status of [available,{...available,platform:'linux',arch:'arm64'}]) {
  test(`missing ${status.platform} package offers one explicit download and cancel preserves page`,async()=>{
    const f = await fixture(async()=>response(status));
    const before=f.page(); f.open(); await tick();
    assert.equal(f.dialog().props.role,'dialog');assert.equal(f.dialog().props['aria-modal'],true);
    assert.ok(f.button('下载并投屏'));assert.match(f.text(),/GitHub/);
    assert.deepEqual(f.calls.map(c=>c.method),['GET']);
    f.button('取消').props.onClick();assert.equal(f.dialog(),null);assert.equal(f.page(),before);
  });
}

test('one download click installs and launches in the same request with no extra start or success confirmation',async()=>{
  const pending = deferred();
  const f = await fixture(async path=>path === 'cast/status' ? response(available) : pending.promise);
  f.open();await tick();const click=f.button('下载并投屏').props.onClick;
  click();click();f.open();await tick();
  assert.match(f.text(),/正在从 GitHub 下载并安装/);
  assert.equal(f.button('取消').props.disabled,true);
  assert.deepEqual(f.calls.map(c=>c.path),['cast/status','cast/download-online']);
  pending.resolve(response({ok:true}));await tick();assert.equal(f.dialog(),null);
  assert.equal(f.calls.filter(c=>c.method === 'POST').length,1);
});

test('installed component starts directly and repeated menu clicks cannot submit another write',async()=>{
  const pending=deferred();
  const f=await fixture(async path=>path === 'cast/status' ? response({...available,installed:true}) : pending.promise);
  f.open();f.open();await tick();f.open();
  assert.deepEqual(f.calls.map(c=>c.path),['cast/status','cast/start']);
  assert.equal(f.button('下载并投屏'),undefined);
  pending.resolve(response({ok:true}));await tick();assert.equal(f.dialog(),null);
});

for (const fields of [{missingPackage:true},{code:'MISSING_PACKAGE'}]) {
  test(`structured 422 ${Object.keys(fields)[0]} survives api() without relying on error wording`,async()=>{
    let reads=0;
    const f=await fixture(async path=>path === 'cast/status' ? response({...available,installed:reads++ === 0}) : path === 'cast/start' ? response({error:'Package absent',...fields},422) : response({ok:true}));
    f.open();await tick();assert.ok(f.button('下载并投屏'));
    f.button('下载并投屏').props.onClick();await tick();assert.equal(f.dialog(),null);
    assert.deepEqual(f.calls.map(c=>c.path),['cast/status','cast/start','cast/status','cast/download-online']);
  });
}

test('download error stays in the dialog, then explicit retry performs exactly one new download',async()=>{
  let downloads=0;
  const f=await fixture(async path=>path === 'cast/status' ? response(available) : ++downloads === 1 ? response({error:'GitHub 暂时不可用',code:'DOWNLOAD_FAILED'},502) : response({ok:true}));
  f.open();await tick();f.button('下载并投屏').props.onClick();await tick();
  assert.match(f.text(),/GitHub 暂时不可用/);assert.ok(f.button('重试下载并投屏'));
  assert.doesNotMatch(f.text(),/安装成功/);
  const retry=f.button('重试下载并投屏').props.onClick;retry();retry();await tick();
  assert.equal(downloads,2);assert.equal(f.dialog(),null);
});

test('a lost write response is never automatically retried and its uncertainty is visible',async()=>{
  const f=await fixture(async path=>{if(path === 'cast/status')return response(available);throw new TypeError('Network error');});
  f.open();await tick();f.button('下载并投屏').props.onClick();await tick();
  assert.match(f.text(),/操作结果尚未确认/);
  assert.equal(f.calls.filter(c=>c.method === 'POST').length,1);
});

for (const status of [{...available,platform:'darwin',supported:false,downloadAvailable:false,message:'暂未提供 macOS 投屏版本，当前系统无法下载或启动。'},{...available,downloadAvailable:false}]) {
  test(`unavailable ${status.platform} release has no download/start action or false success`,async()=>{
    const f=await fixture(async()=>response(status));f.open();await tick();
    assert.match(f.text(),status.platform === 'darwin' ? /未提供 macOS 投屏版本/ : /未提供当前系统/);
    assert.equal(f.button('下载并投屏'),undefined);assert.equal(f.calls.length,1);
    assert.ok(f.button('关闭'));assert.doesNotMatch(f.text(),/成功/);
  });
}

test('Escape cancellation invalidates a late installed status without starting or navigating',async()=>{
  const pending=deferred();const f=await fixture(async()=>pending.promise);
  const before=f.page();f.open();assert.match(f.text(),/正在检查/);
  let prevented=false;f.dialog().props.onCancel({preventDefault:()=>{prevented=true;}});
  assert.equal(prevented,true);assert.equal(f.dialog(),null);
  pending.resolve(response({...available,installed:true}));await tick();
  assert.deepEqual(f.calls.map(c=>c.path),['cast/status']);assert.equal(f.page(),before);
});

test('status failure offers a read retry and a non-missing start error never triggers download',async()=>{
  let reads=0;
  const f=await fixture(async path=>path === 'cast/status' ? ++reads === 1 ? response({error:'状态读取失败'},500) : response({...available,installed:true}) : response({error:'进程启动失败'},500));
  f.open();await tick();assert.match(f.text(),/状态读取失败/);
  f.button('重试').props.onClick();await tick();assert.match(f.text(),/进程启动失败/);
  assert.ok(f.button('重试投屏'));assert.equal(f.button('下载并投屏'),undefined);
  assert.equal(f.calls.filter(c=>c.path === 'cast/download-online').length,0);
});
