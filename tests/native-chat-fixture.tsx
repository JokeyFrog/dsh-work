// @ts-nocheck -- imports refer to the externally installed SDK, resolved by native-chat-fixture.mjs.
import React,{useRef,useState} from "react";
import {SessionInputShell} from "@native/conversation/input/facade.ts";
import {TurnTailNodeView} from "@native/chat/chat/TurnTailNodeView.tsx";
import {codexRecoveryProjection} from "../src/codex-recovery";
import {codexAdvisoriesProjection} from "../src/codex-advisories.js";
import {headerFixture} from "./codex-header-fixture";
const SessionReferenceCase = React.lazy(() => import("./session-reference-fixture").then(module => ({ default: module.SessionReferenceCase })));
import {createRoot} from "react-dom/client";
import {Context} from "@deepseek-ai/cordis";
import * as primitives from "@deepseek-ai/dsh-client-ui-primitives";
import {installIconSprite} from "@native/theme/icon-sprite.ts";
import "@native/theme/../styles/base.css";
import "@native/theme/../styles/design-platform.css";
import "@native/theme/../styles/focus.css";
import "@native/theme/../styles/corner-shape.css";
import {inspectSystemPrompt} from "@native/conversation/contract/system-prompt.ts";
import {inspectRequestPrompt} from "@native/conversation/contract/request-inspection.ts";
import {ConversationEventRegistry} from "@native/conversation/conversation/event-registry.ts";
import {ConversationViewRegistry} from "@native/conversation/conversation/view-registry.ts";
import {ConversationGroupRegistry} from "@native/conversation/conversation/group-registry.ts";
import {ConversationNodeAssembler} from "@native/conversation/conversation/assembler.ts";
import {registerConversationNodes} from "@native/chat/conversation-nodes/register.ts";
import {ChatFlow} from "@native/chat/chat/ChatFlow.tsx";
import {ActivityPill,UsagePill} from "@native/chat/chat/StatsPills.tsx";
import {ContextMeter} from "@native/conversation/skeleton/ContextMeter.tsx";
import {codexMetricsProjection} from "../src/codex-metrics.js";
import {AssistantNodeView} from "@native/chat/chat/AssistantNodeView.tsx";
import {ToolCallTree} from "@native/tool/tool/ToolCallTree.tsx";
import {UserContent} from "@native/chat/chat/UserContent.tsx";
import {TurnErrorNodeView,UserMessageNodeView} from "@native/chat/chat/MessageItem.tsx";
import {TurnProcessNodeView} from "@native/chat/chat/TurnProcessNodeView.tsx";
import {presentationPolicyFor} from "@native/chat/presentation-policy.ts";
import {zh as chatLocale} from "@native/chat/locale.ts";
import {zh as toolLocale} from "@native/conversation/locales.ts";
import {ClientAssistantStream} from "@native-api/sessions/assistant-stream.ts";
import {installControllerRecordChat,controllerRecordType} from "../src/controller-record.js";
import {installCodexChat} from "../src/codex-chat-client.js";
import {installConversationHarness} from "../src/conversation-harness-client.js";
import {codexQuestionId} from "../src/codex-question.js";
import {codexInteraction} from "../src/codex-interactions.js";
import {QuestionComposer} from "@native/user-questions/QuestionComposer.tsx";
import {ModelSelect} from "@native/model-selection/ModelSelect.tsx";
import {zh as modelLocale} from "@native/model-selection/locales.ts";
import {createSnapshotStore} from "@deepseek-ai/dsh-client-store";
import {AgentPresetSeat} from "@native/agent-preset/AgentPresetSeat.tsx";
import {AgentPresetLabel} from "@native/agent-preset/AgentPresetLabel.tsx";
import {zh as questionLocale} from "@native/user-questions/locales.ts";
import {PendingQuestion,createWaterfallRequest} from "@native/user-questions/contract/slots.ts";

function describeError(error){return {message:error?.message,stack:error?.stack,cause:error?.cause?describeError(error.cause):undefined,errors:error?.errors?.map(describeError)};}
window.addEventListener("error",event=>{globalThis.__nativeFixtureError=describeError(event.error);});
const ctx=new Context();
installIconSprite(ctx,undefined);
const events=new ConversationEventRegistry(ctx),views=new ConversationViewRegistry(ctx),groups=new ConversationGroupRegistry(ctx,views);
ctx.provide("uiConversation",{events,views,groups,inspectSystemPrompt,inspectRequestPrompt});registerConversationNodes(ctx);installControllerRecordChat(events);
let Header, RecoveryTail;
ctx.provide("slots", {
 inject: (_slot, install) => install(),
 register: (options, component) => { if (options.name === "conversation.chat.turnTail") RecoveryTail = component; },
});
let todoWrap;
let Flow=ChatFlow,Questions=QuestionComposer,Activity=ActivityPill,Usage=UsagePill,Meter=ContextMeter;
installCodexChat(ctx,React,primitives,(name,wrap)=>{if(name==="conversation.input.dock")todoWrap=wrap;if(name==="conversation.session.header.actions")Header=headerFixture(wrap,todoWrap);if(name==="conversation.chat.flow")Flow=wrap(Flow);if(name==="conversation.composer"){Questions=wrap(Questions);Meter=wrap(Meter);}if(name==="conversation.composer.dock"){Activity=wrap(Activity);Usage=wrap(Usage);}}, async (route, data) => { const response = await fetch("/amr-test-work/api/"+route, {method:"POST", headers:{"Content-Type":"application/json","x-hikwork-client":"1"},body:JSON.stringify(data)}); return response.json(); });
const audit=new URLSearchParams(location.search).get("audit");
const auditThread = {thread:{id:"audit-thread",sessionId:"native-ui",manual:true}};
if (audit?.startsWith("recovery-") || audit === "native-stopped") {
 const binding = {ctx,session:{getSnapshot:()=>({openState:"open",removed:false,subagent:null})}};
 const shell = new SessionInputShell({actx:ctx,defaultSink:async(text)=>{globalThis.__recoverySent.push(text);return {kind:"success"};}});
 globalThis.__recoverySent=[];globalThis.__recoveryCreated=0;
 ctx.provide("sessions", {
   list: { getSnapshot: () => ({ byId: { "native-ui": { cwd: "/fixture" } } }) },
   create: async options => {
     globalThis.__recoveryCreated++;
     globalThis.__recoveryCreateOptions = options;
     return "new-recovery";
   },
   using: async (_id, _opts, operation) => operation({ binding }),
 });
 if (audit === "recovery-request") ctx.provide("workspaces", {
   list: { getSnapshot: () => ({ items: [{ workspaceId: "fixture-workspace", sessionIds: ["native-ui"] }] }) },
 });
 ctx.provide("conversation",{input:{requestDraftInitialization:(b,opts)=>b===binding?shell.requestDraftInitialization(opts):"blocked"}});
 ctx.provide("uiWorkspace",{openSession:id=>{globalThis.__recoveryOpened=id;}});
 globalThis.__recoveryDraft=()=>shell.state.getSnapshot().draft;
 globalThis.__recoverySubmit=()=>shell.submit("queue","click",true);
}
const dataset=["session-reference","header"].includes(audit)?{}:await(await fetch("/native-codex-evidence.json")).json();
const data=audit&&!["questions","form","cli","metrics","session-reference","header"].includes(audit)?dataset.auditCases[audit]:dataset;
const policy=presentationPolicyFor(new URLSearchParams(location.search).get("mode")??"verbose");
const dictionary={"number.thousand":"{value}K","number.million":"{value}M",...chatLocale,...toolLocale,...questionLocale};
const t=(key,values={})=>String(dictionary[key]??key).replace(/\{([^}]+)\}/g,(_m,k)=>String(values[k]??k));
function useDisclosure(){const [expanded,setExpanded]=useState(true);return {expanded,setExpanded,toggle:()=>setExpanded(v=>!v)};}
function useGroupAction(){return useRef(null);}
function MetricsCase(){
 const actual=codexMetricsProjection.wire.view(dataset.history.reduce(codexMetricsProjection.apply,codexMetricsProjection.init()));
 const [mode,setMode]=useState('detailed'),[sample,setSample]=useState(false),[enabled,setEnabled]=useState(true);
 globalThis.__metricsFixture={mode:setMode,sample:setSample,enabled:setEnabled,actual};
 const metrics=sample?{enabled,stats:{turns:6,steps:88,llmMs:30000,toolMs:120000,ttftMs:1000,ttftSteps:2,decodeMs:1000,decodeTokens:32},usage:{inputTokens:770000,cacheReadTokens:6230000,outputTokens:700000,totalTokens:7700000,reasoningTokens:0},context:{pressureTokens:26000,contextWindow:100000}}:{...actual,enabled};
 const props={t,useChat:select=>select({legacy:{nodes:[]}}),usePerformanceUsage:select=>select(mode),useProjection:key=>key==='amrCodexMetrics'?metrics:undefined};
 return <section data-native-case="metrics"><h2>Codex CLI 运行统计</h2><div data-composer-card style={{border:'1px solid var(--dsw-alias-border-l3,#ccc)',borderRadius:24,padding:24,marginBottom:16}}><p>发消息或创建任务，/ 调用指令，@ 文件或对话</p><div style={{display:'flex',justifyContent:'space-between',marginTop:50}}><span>完全权限</span><span>Codex CLI</span></div></div><div data-composer-dock style={{display:'flex',alignItems:'center',justifyContent:'center',gap:28}}><Activity {...props}/><Usage {...props}/><Meter {...props}/></div></section>;
}
const noop=()=>{};
let HeroWithCli,HeaderCli,FilePreview,NativeModel;
installConversationHarness({slots:{inject:(_name,install)=>install(),register:(_options,component)=>{HeaderCli=component;}}},React,primitives,
 async(path,input)=>{
  const response=await fetch('/amr-test-work/api/'+path,{method:'POST',headers:{'Content-Type':'application/json','x-hikwork-client':'1'},body:JSON.stringify(input)});
  const result=await response.json();if(!response.ok)throw Error(result.error);if(path.endsWith('/select'))localStorage.setItem('fixture-session-projection',crypto.randomUUID());return result;
 },()=>true,(name,wrap)=>{if(name==='conversation.hero.agentPreset')HeroWithCli=wrap(AgentPresetSeat);
 if(name==='conversation.input.model') NativeModel=wrap(ModelSelect);
 if(name==='conversation.composer.bar') FilePreview=wrap(props=>props.renderSlot('conversation.input.attachments',{attachments:[{kind:'file',id:'sample'}],uploads:{sample:{status:'ready',file:{attachmentId:'sha256:'+'a'.repeat(64),bytes:1,name:'示例.txt'}}}}));});
const fixtureModels = [
 {id:'responses',name:'Responses provider',models:[{id:'shared',name:'Responses model'}]},
 {id:'messages',name:'Messages provider',models:[{id:'shared',name:'Messages model'}]},
];
function FixtureModelSeat({sessionId,...props}) {
 const store=React.useMemo(()=>createSnapshotStore({
   current:JSON.parse(localStorage.getItem('fixture-model/'+sessionId)??'null')??{provider:sessionId==='other'?'messages':'responses',model:'shared'},
   groups:fixtureModels,failures:[],routable:true,status:'ready',pending:null,error:null,
 }),[sessionId]);
 const select=async choice=>{
   const response=await fetch('/fixture/select-model',{method:'POST',body:JSON.stringify({sessionId,...choice})});
   if(!response.ok)return {ok:false,error:{code:'fixture',message:'模型保存失败'}};
   localStorage.setItem('fixture-model/'+sessionId,JSON.stringify(choice));
   store.set({...store.getSnapshot(),current:choice});
   return {ok:true};
 };
 return <NativeModel {...props} sessionId={sessionId} available directory={store} load={noop} select={select}
   t={(key,values)=>String(modelLocale[key]??key).replace(/\{([^}]+)\}/g,(_,k)=>String(values?.[k]))}
   renderSlot={(_name,_owner,options)=>options?.fallback??null}/>;
}
const standardPreset={id:'standard',name:'标准模式',description:'完整工具与原生对话'};
function CliCase(){
 const [sessionId,setSessionId]=useState('conversation'),[running,setRunning]=useState(false),[blank,setBlank]=useState(true);
 const [revision,setRevision]=useState(0);
 React.useEffect(()=>{
   const changed=event=>{if(event.key==='fixture-session-projection')setRevision(n=>n+1);};
   window.addEventListener('storage',changed);return ()=>window.removeEventListener('storage',changed);
 },[]);
 globalThis.__cliFixture={select:setSessionId,running:setRunning,blank:setBlank,updated:()=>setRevision(n=>n+1)};
 const props={sessionId,useProjection:()=>({revision,harness:localStorage.getItem('fixture-model-harness/'+sessionId) ?? (sessionId==='conversation'?'codex':'dsh')}),useSession:select=>select({running,blank}),useSessionRetainInfo:select=>select({retainedBy:{mainView:1}}),load:async()=>{},select:async()=>{},dismissRefusal:noop,introduced:noop,useAgentPresetSeat:select=>select({options:[standardPreset],current:'standard',busy:false,error:null,introduce:false}),useDeveloperTools:select=>select(false),t:key=>key};
 return <section data-native-case="cli"><h2>对话设置</h2>
  <div data-native-cli-row style={{display:'flex',alignItems:'center',gap:2,padding:'0 16px 8px 20px'}}>
   <span style={{marginRight:12,fontSize:13}}>question-answer</span>
   {blank?<HeroWithCli {...props}/>:<><AgentPresetLabel {...props} useSessions={select=>select({byId:{[sessionId]:{projectionValues:{agentPreset:'standard'}}}})} useAgentPresets={select=>select({options:[standardPreset]})}/><HeaderCli {...props}/></>}
  </div>
  <FilePreview {...props} renderSlot={()=>null}/>
  <div data-composer-card style={{border:'1px solid var(--dsw-alias-border-l3,#ccc)',borderRadius:16,padding:16}}>
   <textarea aria-label="对话草稿" defaultValue="保留当前草稿" style={{width:'100%',height:90,background:'transparent',color:'inherit',border:0,resize:'none'}}/>
   <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:16}}><span>完全权限</span><FixtureModelSeat {...props}/></div>
  </div>
 </section>;
}
function buildCase(name){
 const a=new ConversationNodeAssembler(events,views,groups);
 if(name==="controller-record"){
  const rpcId="amr-record:fixture";
  const event={type:controllerRecordType,ignorable:true,seq:0,time:1,data:{id:rpcId,role:"user",source:{kind:"user",rpcId},content:[{type:"text",text:"主控进展已保存"}]}};
  a.replaceWindow([{type:"event",event}],false);a.activateTarget("chat");return a;
 }
 const replay = name==="replay" && !new URLSearchParams(location.search).has("incremental");
 const pageStart = new URLSearchParams(location.search).has("last-turn") ? data.history.findLastIndex(e=>e.type==="turn/start") : 0;
 a.replaceWindow(replay?data.history.slice(pageStart).map(event=>({type:"event",event})):[],pageStart>0);a.activateTarget("chat");
 if(replay)return a;
 const stream=new ClientAssistantStream();stream.replace([]);
 let codexStarted=false;
 for(const row of data.trace){
  if(row.kind==="durable"&&row.event.type==="plugin:amr-codex/start")codexStarted=true;
  const result=row.kind==="frame"?stream.acceptFrame(row.frame):stream.acceptDurable({type:"event",event:row.event});
  if(result?.type==="publish"||result?.type==="transient"){a.append(result.entry);if(result.retireAttemptId)a.settleAssistant(result.retireAttemptId);}
  else if(result?.type==="settlement")a.settleAssistant(result.attemptId,result.entry);
  else if(result?.type==="abandonment")a.settleAssistant(result.attemptId);
  a.flush();
  if(name==="live"&&row.kind==="durable"&&row.event.type==="plugin:amr-codex/item"&&row.event.data.events.some(e=>e.method==="item/started"&&e.params?.item?.type==="commandExecution"))break;
  if(name==="answer-live"&&codexStarted&&row.kind==="durable"&&row.event.type==="plugin:amr-codex/item"&&row.event.data.events.some(e=>e.method==="item/completed"&&e.params?.item?.type==="agentMessage"&&e.params.item.phase!=="commentary"))break;
  if(name==="settled"&&codexStarted&&row.kind==="durable"&&row.event.type==="plugin:amr-codex/item"&&row.event.data.events.some(e=>e.method==="amr/settled"))break;
 }
 return a;
}
function Case({name, history}){
 const [assembler]=useState(()=>history ?? buildCase(name));const snapshot=assembler.snapshot("chat"),grouped=assembler.grouped("chat");
 const [advisories]=useState(()=>(data.history ?? []).reduce(codexAdvisoriesProjection.apply,codexAdvisoriesProjection.init()));
 const [recovery]=useState(()=>codexRecoveryProjection.wire.view((data.history??[]).reduce(codexRecoveryProjection.apply,codexRecoveryProjection.init())));
 const useProjection = key => key === "amrCliTodos" ? auditThread : key === "amrCodexAdvisories" ? advisories : key === "amrCodexRecovery" ? recovery : null;
 const useAccess = () => !new URLSearchParams(location.search).has("readonly");
 const useChat = select => select(snapshot);
 const node=(key,select=v=>v)=>select(snapshot.nodes.get(key));
 const renderFactorySlot=(slot,props)=>slot==="conversation.chat.user.content"
  ? <UserContent {...props} t={t} renderSlot={()=>null} renderFactorySlot={(_slot,input)=><span>{input.text}</span>}/> : null;
 const renderSlot=(slot,props,options)=>{
  if(slot==="tool.call.toolview")return options.fallback;
  if(slot==="conversation.chat.turnTail")return <RecoveryTail {...props} sessionId="native-ui" useProjection={useProjection} useAccess={useAccess}/>;
  if(slot!=="conversation.chat.node")return null;
  const current=props.node;
  const common={...props,sessionId:"native-ui",t,useDisclosure,useGroupAction,usePresentation:select=>select(policy),
   useContextMenu:()=>({getTriggerProps:()=>({})}),useHostInfo:select=>select({home:"/fixture"}),resolveFilePath:path=>path,fileMentions:()=>undefined,
   useTurnData:key=>current.location.turn?.data.get(key),renderSlot,renderFactorySlot,renderSlotChain:()=>null};
  if(current.kind==="assistant-step")return <AssistantNodeView {...common}/>;
  if(current.kind==="tool-call")return <ToolCallTree {...common}/>;
  if(current.kind==="user")return <UserMessageNodeView {...common}/>;
  if(current.kind==="turn-error")return <TurnErrorNodeView {...common}/>;
  if(current.kind==="turn-process" && props.turnProcess)return <TurnProcessNodeView {...common}/>;
  if(current.kind==="turn-tail")return <TurnTailNodeView {...common} useAccess={useAccess} useChat={useChat} usePerformanceUsage={select=>select("compact")}/>;
  return null;
 };
 globalThis.__nativeProjections??={};
 globalThis.__nativeProjections[name]=snapshot.order.map(key=>snapshot.nodes.get(key)).map(n=>({kind:n.kind,key:n.key,anchorSeq:n.anchorSeq,codex:n.data.codex,blocks:n.data.blocks,toolContent:n.data.root?.content}));
 return <section data-native-case={name}><h2>{name}</h2><Flow sessionId="native-ui" useAccess={useAccess} useProjection={useProjection} entries={grouped?.entries??snapshot.order.map(key=>({kind:"node",key}))} pendingInputs={[]} lastInputTurn={1} deferCollapse={false}
  useSession={select=>select({running:name==="live"})} useChat={useChat} useChatNode={node} useChatNodeBottom={()=>true}
  useChatNodeProcess={key=>{
    const row=snapshot.nodes.get(key);
    if(row?.kind==="turn-process")return {spec:row.data,turn:row.data.turn,turnClosed:row.location.turn?.status==="closed"};
  }}
  useChatGroup={(key,select=v=>v)=>select(grouped?.groupSource(key).getSnapshot())} usePresentation={select=>select(policy)} useConnectionState={select=>select("connected")}
  useStore={select=>select({turnProcesses:[]})} actions={{setTurnProcessOpen:noop}} renderSlot={renderSlot} renderFactorySlot={()=>null}
  t={t} useGroupAction={useGroupAction} useGroupHeaderAction={useGroupAction} cwd="/fixture" openFile={noop} inspectCall={noop} forkAt={noop} loadImage={async()=>undefined}/></section>;
}
function QuestionCase(){
 const [revision,setRevision]=useState(0);
 const [pending]=useState(()=>{
  const card=new PendingQuestion('native-questions',[
   {id:codexQuestionId({id:'secret',isSecret:true}),question:'访问令牌'},
   {id:codexQuestionId({id:'choice',isOther:false}),question:'执行环境',options:[{label:'测试环境',description:'使用隔离数据'},{label:'预发布环境',description:'验证发布前的配置'}]},
   {id:codexQuestionId({id:'default-choice'}),question:'部署方式',options:[{label:'手动部署'},{label:'持续部署'}]},
   {id:codexQuestionId({id:'other-choice',isOther:true}),question:'补充说明',options:[{label:'无补充'}]},
  ]);
  const abort=new AbortController();globalThis.__abortQuestion=()=>abort.abort();
  const request=createWaterfallRequest(undefined,abort.signal,channel=>{card.detachWaterfall(channel);card.close();});card.attachWaterfall(request.channel);
  request.result.then(answer=>{globalThis.__questionResult=answer;},error=>{globalThis.__questionError=error.code;});
  return card;
 });
 globalThis.__remountQuestion=()=>setRevision(v=>v+1);
 return <Questions key={revision} matched={pending} useStore={()=>{throw Error('Secret answer accessed persistent draft store');}}/>;
}
function FormCase(){
 const [pending,setPending]=useState(null),[store,setStore]=useState({progressByRequest:{}});
 const actions=React.useMemo(()=>({replace:(key,value)=>setStore(s=>({progressByRequest:{...s.progressByRequest,[key]:value}})),clear:()=>setStore({progressByRequest:{}}),prune:noop}),[]);
 React.useEffect(()=>{
  const abort=new AbortController();let attempts=0;
  const agent={ctx:{userQuestions:{ask:async request=>{
   const card=new PendingQuestion('native-form-'+(++attempts),request.questions);
   const channel=createWaterfallRequest(undefined,abort.signal,c=>{card.detachWaterfall(c);card.close();});card.attachWaterfall(channel.channel);
   globalThis.__formAttempts=attempts;setPending(card);return channel.result;
  }}}};
  codexInteraction(agent,'mcpServer/elicitation/request',{serverName:'fixture',threadId:'fixture',mode:'openai/form',message:'填写完整配置 JSON',requestedSchema:{type:'object',required:['source'],properties:{source:{type:'string'}},dependentRequired:{source:['target']},additionalProperties:{type:'string'}}},abort.signal)
   .then(value=>{globalThis.__formResult=value;setPending(null);},error=>{globalThis.__formError=String(error);});
  return ()=>abort.abort();
 },[]);
 return pending?<Questions key={pending.key} matched={pending} t={t} actions={actions} useStore={select=>select(store)}
  useQuestionCard={(_key,select)=>select(React.useSyncExternalStore(pending.subscribe,pending.getSnapshot))}/>:<p>等待表单或已提交</p>;
}
createRoot(document.getElementById("root")).render(<main><h1>Codex · DSH 原生聊天验证</h1>{audit==="header"?<Header/>:audit==="session-reference"?<SessionReferenceCase/>:audit==="metrics"?<MetricsCase/>:audit==="cli"?<CliCase/>:audit==="questions"?<QuestionCase/>:audit==="form"?<FormCase/>:(audit?["replay"]:["live","answer-live","settled","closed","replay","controller-record"]).map(name=><Case key={name} name={name}/>)}</main>);
