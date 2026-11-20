import { useEffect, useRef, useState } from "react";
import { Archive, Box, Check, ChevronRight, Download, FileCheck2, Gamepad2, Globe, Play } from "lucide-react";
import { api } from "./ui.js";

type Status = "pass" | "warn" | "fail";
type Preflight = {verdict:Status; bytes:number; budget:number; root:string; checks:{label:string;status:Status;detail:string}[]};
const statusNames = {pass:"通过",warn:"需留意",fail:"未通过"};
const bytes = (n:number) => n < 1024 ? `${n} B` : n < 1024*1024 ? `${(n/1024).toFixed(1)} KiB` : `${(n/1024/1024).toFixed(2)} MiB`;
function download(blob:Blob, name:string) {
  const href=URL.createObjectURL(blob), a=document.createElement("a");
  a.href=href;a.download=name;document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(href),60_000);
}

function KitDownload({file,label,primary=false}:{file:"starter.zip"|"engine.zip"|"collector.zip"|"voxel.zip";label:string;primary?:boolean}) {
  const [busy,setBusy]=useState(false), [status,setStatus]=useState(""), [error,setError]=useState("");
  return <div className="studio-download"><button className={primary?"primary":undefined} disabled={busy} onClick={async()=>{
      if (busy) return;setBusy(true);setStatus("");setError("");
      try {
        const response=await fetch("./api/game-studio/"+file,{headers:{"X-Hikwork-Client":"1"},signal:AbortSignal.timeout(60000)});
        if(!response.ok) throw new Error((await response.json().catch(()=>({}))).error || `下载失败（${response.status}）。`);
        download(await response.blob(),"game-studio-"+file);setStatus("已请求浏览器保存 ZIP。");
      } catch(e) {setError(e instanceof Error && !(e instanceof TypeError || e instanceof DOMException) ? e.message : "下载未完成，请检查连接后重试。");} finally {setBusy(false);}
    }}><Download size={16} aria-hidden="true"/>{busy?"正在下载…":label}</button>
    {status && <small role="status">{status}</small>}{error && <p role="alert" className="inline-error">{error}</p>}</div>;
}

function DownloadKit({engine=false}:{engine?:boolean}) {
  const Glyph=engine?Box:Archive;
  return <article className="studio-sheet studio-kit"><header><Glyph size={22} strokeWidth={1.6} aria-hidden="true"/><span className="badge">{engine?"进阶 · 双端":"入门 · 原生"}</span></header>
    <h2>{engine?"双端制作工具":"微信原生模板"}</h2><p>{engine?"从同一份 2D / 3D 工程制作网页版与微信小游戏。下载工具包后，按随包说明准备环境并构建。":"无需安装游戏引擎。解压模板，用微信开发者工具导入项目目录，开始修改原型。"}</p>
    <KitDownload file={engine?"engine.zip":"starter.zip"} label={engine?"下载双端制作工具":"下载原生模板"} primary={!engine}/></article>;
}

const examples = {collector:"星屑收集 · 2D", voxel:"方块旅途 · 3D"} as const;
function Examples() {
  const [choice,setChoice]=useState<keyof typeof examples>("collector"), [playing,setPlaying]=useState(false), [ready,setReady]=useState(false);
  return <section className="studio-sheet studio-demo"><header className="studio-section-head"><div><h2><Gamepad2 size={19} aria-hidden="true"/>试玩模板</h2><p>先玩一局，再取用源码、离线网页版与微信工程。</p></div></header>
    <div className="studio-demo-controls"><label>选择样例<select value={choice} onChange={e=>{setChoice(e.target.value as keyof typeof examples);setReady(false);}}>{Object.entries(examples).map(([v,name])=><option key={v} value={v}>{name}</option>)}</select></label>
      <button className="primary" onClick={()=>{setReady(false);setPlaying(!playing);}}><Play size={15} aria-hidden="true"/>{playing?"关闭试玩":"开始试玩"}</button><KitDownload key={choice} file={choice==="collector"?"collector.zip":"voxel.zip"} label="下载样例工程"/></div>
    {playing && <div className="studio-player">{!ready && <p role="status">正在载入样例…</p>}<iframe key={choice} sandbox="allow-scripts" src={"./examples/"+choice+".html"} title={"试玩："+examples[choice]} onLoad={()=>setReady(true)}/></div>}
  </section>;
}

export function GameTools({project}:{project?:{id:string;name:string}}) {
  const [report,setReport]=useState<Preflight>(), [busy,setBusy]=useState<"check"|"html">(), [error,setError]=useState(""), [status,setStatus]=useState("");
  const alive=useRef(true); useEffect(()=>{alive.current=true;return ()=>{alive.current=false;};},[]);
  const request=async (kind:"check"|"html")=>{
    if(!project || busy)return;setBusy(kind);setStatus("");setError("");
    try {
      if(kind==="check") {setReport(undefined);const result=await api<Preflight>("game-studio/preflight",{projectId:project.id});if(alive.current)setReport(result);}
      else {const result=await api<{html:string;bytes:number}>("game-studio/playable",{projectId:project.id});if(alive.current){download(new Blob([result.html],{type:"text/html;charset=utf-8"}),"game-preview.html");setStatus(`已请求保存网页版（${bytes(result.bytes)}）。`);}}
    } catch(e){if(alive.current)setError(e instanceof Error?e.message:"操作失败，请重试。");}finally{if(alive.current)setBusy(undefined);}
  };
  return <section className="studio-tools" aria-label="制作工具"><Examples/><div className="studio-kits"><DownloadKit/><DownloadKit engine/></div>
    <section className="studio-sheet studio-check"><header className="studio-section-head"><div><h2><FileCheck2 size={19} aria-hidden="true"/>项目交付检查</h2><p>{project?`项目：${project.name}`:"先绑定并选择本地项目，即可检查工程或取回网页版。"}</p></div></header>
      <div className="studio-tool-row"><div><h3>微信工程预检</h3><p>读取本地工程的文件和包体大小；不上传文件，也不代替真机验收。</p></div><button disabled={!project || !!busy} onClick={()=>void request("check")}>{busy==="check"?"正在检查…":"检查本地工程"}<ChevronRight size={15} aria-hidden="true"/></button></div>
      {report && <div className="studio-report" role="status"><header><span className={"studio-status " + report.verdict}>{statusNames[report.verdict]}</span><b>{bytes(report.bytes)} / {bytes(report.budget)}</b></header><p>{report.root}</p>
        <ul>{report.checks.map((c,i)=><li key={i}><span className={"studio-status "+c.status}>{c.status==="pass" && <Check size={12} aria-hidden="true"/>}{statusNames[c.status]}</span><div><b>{c.label}</b><p>{c.detail}</p></div></li>)}</ul></div>}
      <div className="studio-tool-row"><div><h3>离线网页版</h3><p>取回当前项目已构建的 HTML；此操作不会运行构建。</p></div><button disabled={!project || !!busy} onClick={()=>void request("html")}><Globe size={16} aria-hidden="true"/>{busy==="html"?"正在读取…":"取回已构建的网页版"}</button></div>
      {error && <p className="inline-error" role="alert">{error}</p>}{status && <p role="status">{status}</p>}
    </section>
  </section>;
}
