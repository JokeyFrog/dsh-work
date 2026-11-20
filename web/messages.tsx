import { useEffect, useState } from "react";
import { BookOpen, FolderOpen, FolderPlus, Gamepad2, Wrench, RefreshCw } from "lucide-react";
import { GameLibrary } from "./game-library.js";
import { GameTools } from "./game-tools.js";
import { useStudioRead, type GameProjectData, type StudioProjects, type StudioModel } from "./game-studio-data.js";
import { api, loadSnapshot, type Catalog, type Snapshot } from "./ui.js";
import { ProjectBinding } from "./projects.js";
import { Modal } from "./modal.js";
import "./game-studio.css";

function BindLocalProject({onClose,onComplete}:{onClose:()=>void;onComplete:(id:string)=>Promise<void>}) {
  const [form,setForm]=useState<{snapshot:Snapshot;catalog:Catalog}>(), [error,setError]=useState(""), [attempt,retry]=useState(0);
  useEffect(()=>{ let current=true; setError("");
    void Promise.all([loadSnapshot("messages"),api<Catalog>("catalog")]).then(([s,catalog])=>{if(current)setForm({snapshot:s.value,catalog});})
      .catch(e=>{if(current)setError(e.message);});return ()=>{current=false;};
  },[attempt]);
  return <Modal title="绑定本地项目" onClose={onClose}>{form ? <>
    {!form.catalog.projects.length && <p role="status" className="studio-note">请先在 DSH 打开本地项目，再重新打开绑定窗口。</p>}
    {!form.catalog.models.length && <p role="status" className="studio-note">请先在 DSH 配置项目执行模型，再重新打开绑定窗口。</p>}
    <ProjectBinding localOnly s={form.snapshot} catalog={form.catalog} onClose={onClose} onComplete={onComplete}/></> : <div className="modal-body">{error ? <><p role="alert">{error}</p><button onClick={()=>retry(n=>n+1)}>重试读取项目</button></> : <p role="status">正在读取 DSH 项目与模型…</p>}</div>}</Modal>;
}

function ProjectLibrary({id,model,onTodos,onController,onReloadProjects}:{id:string;model:StudioModel;onTodos:()=>void;onController:()=>void;onReloadProjects:()=>void}) {
  const route="game-library/projects/"+encodeURIComponent(id);
  const detail=useStudioRead<GameProjectData>(route);
  return <>{detail.loading && <p role="status" className="studio-note">正在读取项目资料…</p>}
    {detail.error && <div className="studio-warning" role="alert"><strong>无法读取这个项目的资料</strong><p>{detail.error}</p><div className="studio-buttons"><button onClick={()=>void detail.refresh()}>重试读取</button><button onClick={onReloadProjects}>刷新项目列表</button></div></div>}
    {detail.value && detail.value.projectId===id && <GameLibrary data={detail.value} route={route} model={model} disabled={detail.loading || !!detail.error} onData={detail.replace} onRefresh={()=>void detail.refresh()} onTodos={onTodos} onController={onController}/>}
  </>;
}

// The public view=messages entry is retained for saved links. It does not contact messaging services.
export function GameStudio({initialProject,onTodos,onController}:{initialProject?:string;onTodos:(id:string)=>void;onController:()=>void}) {
  const projects=useStudioRead<StudioProjects>("game-library/projects");
  const [picked,setPicked]=useState(initialProject), [binding,setBinding]=useState(false);
  const [tab,setTab]=useState<"library"|"tools">("library");
  const rows=projects.value?.projects ?? [];
  const id=picked ?? (rows.length===1?rows[0].id:"");
  const project=rows.find(p=>p.id===id);
  return <div className="game-studio">
    <header className="studio-top"><div className="studio-identity"><span className="studio-mark"><Gamepad2 size={26} strokeWidth={1.5} aria-hidden="true"/></span><div><h2>小游戏工作台</h2><p>本地项目 · 微信原生小游戏</p></div></div>
      <div className="studio-project-tools"><label className="studio-project"><FolderOpen size={16} aria-hidden="true"/><span className="studio-sr">工作项目</span><select aria-label="工作项目" value={project?.id ?? ""} onChange={e=>setPicked(e.target.value)} disabled={projects.loading || !rows.length}>
        <option value="">{projects.loading?"正在读取项目…":rows.length?"选择本地项目":"暂无本地项目"}</option>{rows.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}</select></label>
        <button disabled={projects.loading} className="icon" onClick={()=>void projects.refresh()} aria-label="刷新项目列表" title="刷新项目列表"><RefreshCw size={16} aria-hidden="true"/></button>
        <button onClick={()=>setBinding(true)}><FolderPlus size={16} aria-hidden="true"/>绑定本地项目</button></div>
    </header>
    <nav className="studio-tabs" aria-label="小游戏工作流程"><button aria-current={tab==="library"?"page":undefined} onClick={()=>setTab("library")}><BookOpen size={16} aria-hidden="true"/>案例与素材</button><button aria-current={tab==="tools"?"page":undefined} onClick={()=>setTab("tools")}><Wrench size={16} aria-hidden="true"/>制作工具</button></nav>
    {projects.loading && <p role="status" className="studio-note">正在读取本地项目…</p>}
    {projects.error && <div role="alert" className="studio-warning"><strong>无法读取项目列表</strong><p>{projects.error}</p><button onClick={()=>void projects.refresh()}>重试加载项目</button></div>}
    <div hidden={tab!=="library"}>
      {projects.value && project && !projects.error ? <ProjectLibrary key={project.id} id={project.id} model={projects.value.model} onTodos={()=>onTodos(project.id)} onController={onController} onReloadProjects={()=>void projects.refresh()}/>
      : !projects.loading && !projects.error && <section className="studio-welcome"><BookOpen size={28} aria-hidden="true"/><h2>{picked && !project ? "原项目已不可用" : rows.length ? "先选择一个本地项目" : "从绑定本地项目开始"}</h2>
        <p>{picked && !project ? "项目可能已移除，或不是可用的本地业务项目。请选择其他项目，或绑定本地项目。" : rows.length ? "从右上方选择项目，查看该项目的案例、素材、新闻和分析建议。" : "在 DSH 打开项目目录，再点「绑定本地项目」。没有项目时也可以先下载原生模板。"}</p>
        <button onClick={()=>setTab("tools")}>查看制作工具</button></section>}
    </div>
    {tab==="tools" && <GameTools key={project?.id ?? "unbound"} project={projects.error?undefined:project}/>}
    {binding && <BindLocalProject onClose={()=>setBinding(false)} onComplete={async newId=>{setPicked(newId);setBinding(false);await projects.refresh();}}/>}
  </div>;
}
