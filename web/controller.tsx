import { Bot, ClipboardCheck, SlidersHorizontal, Cloud } from "lucide-react";
import { CloudSettings, HabitText } from "./controller-memory.js";
import { controllerConcurrency, MAX_CONTROLLER_CONCURRENCY } from "../src/controller-concurrency.js";
import { useModelChoice } from "./model-choice.js";
import { useEffect, useState } from "react";
import { api, type Snapshot, type Catalog, type RunAction } from "./ui.js";

function HistorySegments({owner,projectId,activeSessionId,total,checkpoint}:{owner:string;projectId:string;activeSessionId?:string;total:number;checkpoint?:{summary:string;sourceIds:string[];createdAt:number}}) {
  const [open,setOpen]=useState(false),[before,setBefore]=useState<string>();
  const [page,setPage]=useState<Awaited<ReturnType<typeof import("../src/controller-transcript.js").controllerSegments>>>();
  const [error,setError]=useState(""),[loading,setLoading]=useState(false);
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    if(!open)return;
    let disposed=false;
    setLoading(true);setError("");
    void api("controller/segments",{before}).then(next=>{
      if(!disposed && next.owner===owner && next.projectId===projectId)setPage(next);
    }).catch(e=>{if(!disposed)setError(e.message);}).finally(()=>{if(!disposed)setLoading(false);});
    return ()=>{disposed=true;};
  },[open,before,total,owner,projectId,retry]);
  const currentPage=page?.owner===owner && page.projectId===projectId ? page : undefined;
  return <details onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>历史会话与交接</summary>
    <p className="section-description">共 {total} 段</p>
    {checkpoint && <blockquote style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{checkpoint.summary}<p className="section-description">总结来源：{checkpoint.sourceIds.length} 条记录 · {new Date(checkpoint.createdAt).toLocaleString()}</p></blockquote>}
    {loading && <p role="status">正在读取历史目录…</p>}
    {error && <p role="alert">{error}<button onClick={()=>setRetry(value=>value+1)}>重试</button></p>}
    {currentPage?.sessions.map(session=><p key={session.id}><button onClick={()=>window.parent.postMessage({type:"amr-test-work/open-session",sessionId:session.id},window.location.origin)}>
      {session.id===activeSessionId ? "当前会话" : `历史会话 ${session.ordinal}`}
    </button> <small>{new Date(session.startedAt).toLocaleString()}</small></p>)}
    {before && <button disabled={loading} onClick={()=>setBefore(undefined)}>回到最新</button>}
    {currentPage?.nextBefore && <button disabled={loading} onClick={()=>setBefore(currentPage.nextBefore)}>加载较早会话</button>}
  </details>;
}

const icons = [Bot, ClipboardCheck, SlidersHorizontal, Cloud];
const sections = ["主控对话", "事项回顾", "通用设置", "云端设置"] as const;

export function ControllerPanel({ s, catalog, run }: { s: Snapshot; catalog: Catalog; run: RunAction }) {
  const project = s.projects.find(p => p.controller);
  const controller = project?.controller;
  const settings = controller?.pendingConfiguration ?? controller;
  const first = catalog.models[0];
  const baseModel = controller?.pendingConfiguration ?? project?.assistant ?? (first && { provider: first.provider, model: first.id });
  const mainModel = useModelChoice(catalog.models, baseModel, "主控对话模型", "主控对话思考等级");
  const reviewModel = useModelChoice(catalog.models, settings?.workModels?.review ?? baseModel, "事项回顾模型", "事项回顾思考等级");
  const ready = mainModel.selection && reviewModel.selection;
  const [enabled, setEnabled] = useState(settings?.enabled ?? true);
  const [interval, setInterval] = useState(settings?.intervalSeconds ?? 60);
  const [reviewConcurrency, setReviewConcurrency] = useState(controllerConcurrency(settings?.reviewConcurrency));
  const [maxWorkers, setMaxWorkers] = useState(settings?.maxWorkers ?? 3);
  const [preferences, setPreferences] = useState(settings?.preferences ?? "");
  useEffect(() => { setPreferences(settings?.preferences ?? ""); }, [settings?.preferences]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [section, setSection] = useState<(typeof sections)[number]>("主控对话");
  const memories = controller?.memories.filter(m => (!m.status || m.status === "active") && (!m.expiresAt || m.expiresAt > Date.now())) ?? [];
  const cloud = s.handoff;
  const running = cloud?.phase === "running";
  const cloudPage = section === "云端设置";
  const invalidField = [
    { name: "复核间隔", value: interval, min: 30, max: 3600, section: "事项回顾" },
    { name: "待办复核并行上限", value: reviewConcurrency, min: 1, max: MAX_CONTROLLER_CONCURRENCY, section: "事项回顾" },
    { name: "任务执行并行上限", value: maxWorkers, min: 1, max: 10, section: "通用设置" },
  ].find(f => !Number.isInteger(f.value) || f.value < f.min || f.value > f.max);
  const save = () => run(async () => {
    if (!mainModel.selection || !reviewModel.selection) throw new Error("请选择主控对话和事项回顾模型");
    setSaving(true);
    setSaved(false);
    try {
      await api("controller/configure", {
        ...mainModel.selection,
        workModels: { review: reviewModel.selection },
        enabled,
        autoReplyEnabled: false,
        autoProgress: enabled ? (settings?.autoProgress === "execute" ? "execute" : "investigate") : "off",
        intervalSeconds: interval,
        maxWorkers,
        reviewConcurrency,
        preferences,
        rules: [],
      });
      setSaved(true);
    } finally {
      setSaving(false);
    }
  });
  return (
    <div className="controller-page">
      <div className="controller-settings-heading">
        <h2>主控配置</h2>
        {!cloudPage && <div className="controller-commands">
          {!cloud && project?.chatSessionId && <button onClick={() => window.parent.postMessage({ type: "amr-test-work/open-controller" }, window.location.origin)}>打开主控对话</button>}
          <button className="primary" disabled={!ready || saving || !!invalidField} onClick={save}>{saving ? "正在保存…" : "保存配置"}</button>
        </div>}
      </div>
      {!cloudPage && (saved || controller?.pendingConfiguration) && <p className="section-description" role="status">
        {controller?.pendingConfiguration ? "已保存，配置从下次任务生效" : "配置已保存"}
      </p>}
      {!cloudPage && invalidField && <p className="inline-error" role="alert">{invalidField.section}的{invalidField.name}须为 {invalidField.min} 至 {invalidField.max} 的整数。</p>}
      <div className="project-preferences controller-settings">
        <nav className="project-preference-nav" aria-label="主控配置分类">
          {sections.map((name,i) => { const Icon = icons[i]; return <button key={name} aria-current={section === name ? "page" : undefined} onClick={() => setSection(name)}><Icon size={16} aria-hidden="true"/>{name}</button>; })}
        </nav>
        <div className="project-preference-panel" onChange={cloudPage ? undefined : () => setSaved(false)}>
          <section hidden={!cloudPage} className="cloud-settings" aria-label="云端设置">
            {cloud && s.account ? <CloudSettings s={s} active={cloudPage} run={run} /> :
              <p className="memory-feedback">当前工作台未连接主控协调服务。</p>}
          </section>
          {section === "主控对话" && <section className="project-preference-group" aria-label="主控对话">
            <div className="controller-config-group"><h2>模型配置</h2>{mainModel.fields}</div>
          </section>}
          {section === "事项回顾" && <section className="project-preference-group" aria-label="事项回顾">
            <div className="controller-config-group"><h2>模型配置</h2>{reviewModel.fields}</div>
            <div className="controller-config-group"><h2>工作配置</h2>
              <label>复核间隔（秒）<input type="number" min={30} max={3600} value={interval} onChange={e => setInterval(Number(e.target.value))} /></label>
              <label>待办复核并行上限<input type="number" min={1} max={MAX_CONTROLLER_CONCURRENCY} value={reviewConcurrency} onChange={e => setReviewConcurrency(Number(e.target.value))} /></label>
              <label className="check-label controller-toggle">定时复核待办<input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} /></label>
            </div>
          </section>}
          {section === "通用设置" && <section className="project-preference-group" aria-label="通用设置">
            <h2>通用设置</h2>
            <label>任务执行并行上限<input type="number" min={1} max={10} value={maxWorkers} onChange={e => setMaxWorkers(Number(e.target.value))} /></label>
            <label>
              我的工作习惯
              <textarea rows={4} disabled={!!cloud && cloud.revision > 0 && cloud.phase !== "running"}
                value={preferences} onChange={e => setPreferences(e.target.value)} placeholder="常用项目、处理顺序、汇报习惯" />
            </label>
            {cloud && cloud.revision > 0 && !running && <p className="section-description">接管到本机后可修改工作习惯。</p>}
            <details>
              <summary>已记住的习惯（{memories.length}）</summary>
              {memories.map((m, i) => <div className="controller-habit" key={m.id ?? i} title={m.messageIds.join(", ")}><HabitText text={m.fact} /></div>)}
              <details><summary>记忆变更与来源</summary>
                {controller?.memories.map((m, i) => <p key={m.id ?? i} style={{ overflowWrap: "anywhere" }}>
                  {m.fact} · {m.status === "superseded" ? "已替代" : m.status === "forgotten" ? "已停用" : m.expiresAt && m.expiresAt <= Date.now() ? "已过期" : "有效"}
                  <br /><small>来源：{m.messageIds.join("、")} {m.replacedBy ? `· 后续记录：${m.replacedBy}` : ""}</small>
                </p>)}
              </details>
            </details>
            {controller?.context?.maintenanceError && <p className="inline-error">续接待重试：{controller.context.maintenanceError}</p>}
            {!!s.controllerHistoryCount && project && s.account && <HistorySegments owner={s.account.username} projectId={project.id}
              activeSessionId={project.chatSessionId} total={s.controllerHistoryCount} checkpoint={controller?.context?.checkpoint} />}
          </section>}
        </div>
      </div>
    </div>
  );
}
