import { useEffect, useRef, useState } from "react";
import { BookOpen, CheckSquare, FileText, Image, ListChecks, Newspaper, Plus, Search, Trash2 } from "lucide-react";
import { api } from "./ui.js";
import { Modal } from "./modal.js";
import { GameOrigin as Origin } from "./game-origin.js";
import { type StudioModel, type GameSource, type GameAnalysis, type GameCategory, type GameProjectData } from "./game-studio-data.js";

const categories = { case: "案例", asset: "素材", news: "新闻" } as const;
const icons = { case: BookOpen, asset: Image, news: Newspaper };
const day = (time: number) => new Date(time).toLocaleString("zh-CN", {month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit", hour12:false});
const describe = (error: unknown) => error instanceof Error ? error.message : "操作未完成，请刷新核对。";



function NewSource({ route, initialCategory, onClose, onSaved }: {
  route:string; initialCategory:GameCategory; onClose:()=>void; onSaved:(source:GameSource)=>void;
}) {
  const [category, setCategory] = useState(initialCategory);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [url, setUrl] = useState("");
  const [ref, setRef] = useState("");
  const [saving, setSaving] = useState(false), [error, setError] = useState("");
  return <Modal title="添加资料" onClose={onClose}><form className="modal-body studio-form" onSubmit={async event => {
    event.preventDefault(); if (saving) return;
    if (url.trim() && !/^https?:\/\//i.test(url.trim())) { setError("来源网址须以 https:// 或 http:// 开头。"); return; }
    setSaving(true); setError("");
    try {
      const {source} = await api<{source:GameSource}>(route + "/sources", {category, title:title.trim(), body:body.trim(), ...(url.trim() && {sourceUrl:url.trim()}), ...(ref.trim() && {assetRef:ref.trim()})});
      onSaved(source);
    } catch (e) { setError(describe(e)); } finally { setSaving(false); }
  }}>
    {!title && !body && !url && !ref && <button type="button" onClick={()=>{setCategory("case");setTitle("从单关原型到微信预览");setBody("先把一个关卡做成可开始、结算、重开的闭环，再扩展内容。同一份代码尽早导出 Web 和微信版，分别检查胶囊遮挡、前后台恢复和真机表现。原文的耗时与包体数据不作为本项目承诺。");setUrl("https://x.com/finiyang/status/2123725927414972793");}}>填入参考：从单关原型到微信预览</button>}
    <label>资料类型<select value={category} onChange={e => setCategory(e.target.value as GameCategory)}>{Object.entries(categories).map(([key,label]) => <option value={key} key={key}>{label}</option>)}</select></label>
    <label>标题<input required maxLength={120} value={title} onChange={e=>setTitle(e.target.value)} autoComplete="off" autoFocus /></label>
    <label>内容摘录<textarea required rows={4} maxLength={6000} value={body} onChange={e=>setBody(e.target.value)} placeholder="记录玩法、素材特征或新闻要点" /></label>
    <fieldset className="studio-citations"><legend>来源（可选）</legend>
      <label>来源网址<input type="url" maxLength={1500} value={url} onChange={e=>setUrl(e.target.value)} placeholder="https://" autoComplete="off" /></label>
      <label>素材引用<input maxLength={500} value={ref} onChange={e=>setRef(e.target.value)} placeholder="例如：设计稿页码、本地素材路径" autoComplete="off" /></label>
    </fieldset>
    {error && <p role="alert" className="inline-error">{error}</p>}
    <div className="modal-actions"><button type="button" disabled={saving} onClick={onClose}>取消</button><button className="primary" disabled={saving || !title.trim() || !body.trim()}>{saving ? "正在保存…" : "保存资料"}</button></div>
  </form></Modal>;
}

export function GameLibrary({route, data, model, disabled, onData, onRefresh, onTodos, onController}: {
  route:string; data:GameProjectData; model:StudioModel; disabled:boolean; onData:(data:GameProjectData)=>void; onRefresh:()=>void; onTodos:()=>void; onController:()=>void;
}) {
  const [filter, setFilter] = useState<GameCategory | "all">("all"), [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [sourceIds, setSources] = useState<string[]>([]);
  const [reviewId, setReview] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [remove, setRemove] = useState<{kind:"source"|"analysis";id:string;title:string}>();
  const [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState("");
  const lock = useRef(false);
  const review = data.analyses.find(a => a.id === reviewId) ?? data.analyses[0];
  const selected = sourceIds.filter(id => data.sources.some(x => x.id === id));
  const confirmed = chosen.filter(id => review?.suggestions.some(s => s.id === id && !s.todoId));
  const matches = data.sources.filter(s => (filter === "all" || s.category === filter) && [s.title,s.body,s.sourceUrl,s.assetRef].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const blocked = !!busy || disabled;
  const run = async (kind:string, job:()=>Promise<void>) => {
    if (lock.current || disabled) return;
    lock.current = true; setBusy(kind); setError(""); setNotice("");
    try { await job(); } catch (e) { setError(describe(e)); } finally { setBusy(""); lock.current = false; }
  };
  useEffect(() => { setChosen([]); }, [review?.id]);
  return <section aria-label="案例素材库" className="studio-columns">
    <section className="studio-sheet" aria-labelledby="studio-sources-title">
      <header className="studio-section-head"><div><h2 id="studio-sources-title"><BookOpen size={19} aria-hidden="true"/>案例素材库</h2><p>记录参考资料，再选择要一起分析的来源。</p></div>
        <button onClick={()=>setCreating(true)} disabled={blocked}><Plus size={16} aria-hidden="true"/>添加资料</button></header>
      <div className="studio-search"><Search size={16} aria-hidden="true"/><input type="search" aria-label="搜索项目资料" placeholder="搜索标题、摘录或来源" value={query} onChange={e=>setQuery(e.target.value)}/></div>
      <div role="group" aria-label="资料类型筛选" className="studio-filters">{(["all","case","asset","news"] as const).map(k => <button key={k} aria-pressed={filter===k} onClick={()=>setFilter(k)}>{k==="all"?"全部":categories[k]}<span>{k==="all"?data.sources.length:data.sources.filter(s=>s.category===k).length}</span></button>)}</div>
      <div className="studio-source-list">{!matches.length ? <div className="studio-blank"><FileText size={25} aria-hidden="true"/><h3>{data.sources.length ? "没有匹配的资料" : "还没有项目资料"}</h3><p>{data.sources.length ? "换个关键词，或清除筛选查看全部。" : "从一个玩法案例、一份素材或一条新闻开始。"}</p>{data.sources.length>0 && <button onClick={()=>{setFilter("all");setQuery("");}}>清除筛选</button>}</div> : matches.map(s => {
        const Glyph = icons[s.category]; const used = data.analyses.some(a => a.sourceIds.includes(s.id));
        return <article className="studio-source" key={s.id}>
          <input type="checkbox" aria-label={"选择来源："+s.title} checked={selected.includes(s.id)} disabled={blocked || selected.length>=8 && !selected.includes(s.id)} onChange={e=>setSources(e.target.checked ? [...selected,s.id] : selected.filter(id=>id!==s.id))}/>
          <div><div className="studio-meta"><span><Glyph size={14} aria-hidden="true"/>{categories[s.category]}</span><time dateTime={new Date(s.createdAt).toISOString()}>{day(s.createdAt)}</time></div>
            <h3>{s.title}</h3>{s.body.length>120 ? <details className="studio-excerpt"><summary>{s.body.slice(0,120)}… <span>展开摘录</span></summary><p>{s.body}</p></details> : <p className="studio-snippet">{s.body}</p>}<Origin source={s}/></div>
          <button className="icon" aria-label={"删除资料："+s.title} title={used ? "已有分析引用，不能删除" : "删除资料"} disabled={blocked || used} onClick={()=>setRemove({kind:"source",id:s.id,title:s.title})}><Trash2 size={15} aria-hidden="true"/></button>
        </article>;
      })}</div>
      <footer className="studio-actionbar"><span>已选 <b>{selected.length}</b> / 8 个来源</span><button className="primary" disabled={blocked || !selected.length || !model.available} onClick={()=>void run("analyze",async()=>{
        const {analysis} = await api<{analysis:GameAnalysis}>(route+"/analyses",{sourceIds:selected});
        onData({...data,analyses:[analysis,...data.analyses]});setReview(analysis.id);setChosen([]);setNotice(`分析完成，得到 ${analysis.suggestions.length} 条建议。`);
      })}>{busy==="analyze"?"主控分析中…":"分析所选来源"}</button></footer>
    </section>
    <section className="studio-sheet studio-review" aria-labelledby="studio-review-title"><header className="studio-section-head"><div><h2 id="studio-review-title"><ListChecks size={19} aria-hidden="true"/>审阅建议</h2><p>勾选值得跟进的建议，确认后才会生成待办。</p></div></header>
      {!model.available && <div className="studio-warning" role="status"><strong>暂不能分析来源</strong><p>{model.reason || "请配置主控分析模型。"} 已有资料和建议仍可查看。</p><button onClick={onController}>打开主控配置</button></div>}
      {review ? <><div className="studio-review-select"><label>分析记录<select value={review.id} onChange={e=>{setReview(e.target.value);setChosen([]);setNotice("");}} disabled={blocked}>
        {data.analyses.map((a,i)=><option value={a.id} key={a.id}>第 {data.analyses.length-i} 次 · {day(a.createdAt)} · {a.suggestions.length} 条建议</option>)}
      </select></label><button className="icon" disabled={blocked} aria-label="删除本次分析记录" title="删除本次分析记录" onClick={()=>setRemove({kind:"analysis",id:review.id,title:"本次分析记录"})}><Trash2 size={16} aria-hidden="true"/></button></div>
      <div className="studio-review-byline">{review.provider} / {review.model}<details><summary>本次分析的来源（{review.sourceIds.length}）</summary><ul>{review.sourceIds.map(id=><li key={id}>{data.sources.find(s=>s.id===id)?.title ?? "来源已不可用"}</li>)}</ul></details></div>
      {review.suggestions.length ? <ul className="studio-suggestions">{review.suggestions.map(s=><li key={s.id}>
        <label><input type="checkbox" disabled={blocked || !!s.todoId} checked={!!s.todoId || confirmed.includes(s.id)} onChange={e=>setChosen(e.target.checked?[...confirmed,s.id]:confirmed.filter(id=>id!==s.id))}/><b>{s.title}</b>{s.todoId && <span className="badge">已生成待办</span>}</label>
        <p>{s.detail}</p><div className="studio-evidence">依据：{s.sourceIds.map(id=>data.sources.find(o=>o.id===id)?.title ?? "来源已不可用").join("、")}</div>
      </li>)}</ul> : <p className="studio-note">本次分析没有可跟进的建议。可补充具体案例后重新分析。</p>}
      <footer className="studio-actionbar"><button disabled={blocked || !confirmed.length} className="primary" onClick={()=>void run("confirm",async()=>{
        const {todoIds} = await api<{todoIds:string[]}>(route+"/confirm",{analysisId:review.id,suggestionIds:confirmed,confirmed:true});
        setChosen([]);setNotice(`已生成 ${todoIds.length} 项待办，尚未执行。`);onRefresh();
      })}>{busy==="confirm"?"正在生成…":`确认生成待办（${confirmed.length}）`}</button><button onClick={onTodos}><CheckSquare size={15} aria-hidden="true"/>查看项目待办</button></footer></> : <div className="studio-blank"><ListChecks size={26} aria-hidden="true"/><h3>尚无分析记录</h3><p>选择 1–8 个来源交给主控，建议会出现在这里。</p></div>}
      {notice && <p className="studio-feedback" role="status">{notice}</p>}{error && <div className="studio-feedback" role="alert"><p className="inline-error">{error}</p><button disabled={blocked} onClick={()=>{setError("");onRefresh();}}>刷新资料与建议</button></div>}
    </section>
    {creating && <NewSource route={route} initialCategory={filter==="all"?"case":filter} onClose={()=>setCreating(false)} onSaved={s=>{onData({...data,sources:[s,...data.sources]});setQuery("");setFilter(s.category);setCreating(false);setNotice("资料已保存。");}}/>}
    {remove && <Modal title={remove.kind==="source"?"删除资料":"删除分析记录"} onClose={()=>setRemove(undefined)}><div className="modal-body"><p>确认删除「{remove.title}」？{remove.kind==="analysis" && "已经生成的项目待办会保留。"}</p>
      <div className="modal-actions"><button onClick={()=>setRemove(undefined)}>取消</button><button className="primary" disabled={blocked} onClick={()=>{const item=remove;setRemove(undefined);void run("remove",async()=>{
        if(item.kind==="source") { await api(route+"/remove-source",{sourceId:item.id}); onData({...data,sources:data.sources.filter(s=>s.id!==item.id)}); }
        else { await api(route+"/remove-analysis",{analysisId:item.id}); onData({...data,analyses:data.analyses.filter(a=>a.id!==item.id)}); }setNotice("已删除。");
      });}}>确认删除</button></div></div></Modal>}
  </section>;
}
