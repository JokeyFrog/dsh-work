import {useEffect, useId, useRef, useState} from "react";
import {CornerDownLeft, Paperclip, Send, X} from "lucide-react";
import {api, binary} from "./ui.js";
import type { Reply } from "../src/types.js";

type DraftAttachment = {file:File; id:string};
export type MessageDraft = {text:string; reply?:{id:string; text:string}; dismissedReplyId?:string; attachments?:DraftAttachment[]; textId?:string; uncertain?:boolean; status?:string; sending?:boolean};
const isImage = (file?:File) => !!file && (/^image\/(png|jpeg|gif|webp|bmp)$/i.test(file.type) || (!file.type && /\.(png|jpe?g|gif|webp|bmp)$/i.test(file.name)));
function AttachmentPreview({file, disabled, onRemove}: {file:File; disabled:boolean; onRemove:()=>void}) {
  const [preview, setPreview] = useState("");
  useEffect(() => {
    const url = isImage(file) ? URL.createObjectURL(file) : "";
    setPreview(url);
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [file]);
  return <div className="composer-attachment">{preview ? <img className="composer-image-preview" src={preview} alt="待发送图片预览"/> : <Paperclip size={14}/>}<span title={file.name}>{file.name}{isImage(file) && <small className="composer-image-label">将作为图片发送</small>}</span>
    <small>{(file.size/1024).toFixed(1)} KB</small>
    <button type="button" className="icon" disabled={disabled} aria-label="移除附件" onClick={onRemove}><X size={14}/></button></div>;
}
export function MessageComposer({chatId, chatName, draft, onChange, onSent, disabled, replies = [], profileVersion = ""}: {
  chatId:string; chatName:string; draft:MessageDraft; onChange:(draft:MessageDraft)=>void; onSent:()=>void; disabled:boolean;
  replies?:Reply[];
  profileVersion?:string;
}) {
  const busy=!!draft.sending;
  const sending = useRef(false), picker = useRef<HTMLInputElement>(null), editor = useRef<HTMLTextAreaElement>(null);
  const [choice, setChoice] = useState<string>();
  const [deliveredReply, setDeliveredReply] = useState<string>();
  const [preview, setPreview] = useState<{key:string; text?:string; error?:string}>();
  const [retry, setRetry] = useState(0);
  const hintId = useId();
  const available = replies.filter(r=>r.id!==deliveredReply);
  const suggestion = available.find(r => r.id === choice) ?? available[0];
  const previewKey=JSON.stringify([suggestion?.id,suggestion?.text,profileVersion,retry]);
  const prepared=preview?.key===previewKey ? preview : undefined;
  const preparing=!!suggestion && !prepared;
  // Persisted text is ready to review; model polishing must not delay first paint.
  const suggestedText=prepared?.text ?? (suggestion?.suggestion?.sourceText===suggestion?.text ? suggestion?.suggestion?.text : undefined) ?? suggestion?.text;
  const dismissed=!!suggestion && draft.dismissedReplyId===suggestion.id;
  useEffect(()=>{
    if(!suggestion)return;
    let cancelled=false;
    void api<{text:string}>("replies/prepare",{id:suggestion.id,sourceText:suggestion.text})
      .then(result=>{if(!cancelled)setPreview({key:previewKey,text:result.text});})
      .catch(error=>{if(!cancelled)setPreview({key:previewKey,error:error.message});});
    return ()=>{cancelled=true;};
  },[previewKey]);
  const stale = !!draft.reply && !replies.some(r => r.id === draft.reply!.id && r.text === draft.reply!.text);
  const ghost = !draft.text && !draft.reply && !dismissed && !!suggestion && !draft.uncertain && !busy;
  const update = onChange;
  const adopt = () => {
    if (!suggestion || !suggestedText || busy || disabled || draft.uncertain) return;
    update({...draft,text:suggestedText,reply:{id:suggestion.id,text:suggestion.text},dismissedReplyId:undefined,textId:undefined,status:undefined});
    editor.current?.focus();
  };
  const attach = (files:FileList|null) => {
    if (!files?.length || sending.current || busy || disabled || draft.uncertain) return;
    const added=Array.from(files);
    if (added.some(file=>!file.size || file.size > 100*1024*1024)) {update({...draft,status:"请选择非空且每个不超过 100 MB 的文件。"});return;}
    update({...draft,attachments:[...(draft.attachments ?? []),...added.map(file=>({file,id:crypto.randomUUID()}))],status:undefined});
  };
  const send = async () => {
    if (sending.current || busy || disabled || stale || draft.uncertain || (!draft.text.trim() && !draft.attachments?.length)) return;
    sending.current=true;
    let current:MessageDraft={...draft,sending:true,status:undefined};
    update(current);
    let delivered=false;
    try {
      const total=current.attachments?.length ?? 0;
      for (let index=0; current.attachments?.length; index++) {
        const [attachment,...remaining]=current.attachments;
        const {file,id}=attachment!;
        current={...current,status:`正在发送附件 ${index+1}/${total}…`};update(current);
        const params=new URLSearchParams({chatId,requestId:id,name:file.name,kind:isImage(file)?"image":"file"});
        const result=await (await binary("messages/send-file?"+params,file)).json();
        if (result.state!=="sent") throw new Error("请先核对会话中的图片或文件，再决定是否重发。");
        delivered=true;current={...current,attachments:remaining};update(current);
      }
      if (current.text.trim()) {
        current={...current,textId:current.textId ?? crypto.randomUUID(),status:"正在发送文本…"};update(current);
        const result=await api("messages/send",{chatId,requestId:current.textId,content:current.text,reply:current.reply});
        if (result.state!=="sent") throw new Error("请先核对会话中的消息，再决定是否重发。");
        if (current.reply) setDeliveredReply(current.reply.id);
        delivered=true;current={...current,text:"",reply:undefined,textId:undefined};update(current);
      }
      current={...current,status:"已发送"};
    } catch (e) {
      current={...current,uncertain:true,status:"发送未确认。"+(e instanceof Error?e.message:"请核对会话后再操作。")};
    } finally {
      sending.current=false;update({...current,sending:false});
      if(delivered) onSent();
    }
  };
  return <form className="message-composer" aria-label={`发送到 ${chatName}`} onSubmit={e=>{e.preventDefault();void send();}}
    onDragOver={e=>{if(e.dataTransfer.types.includes("Files"))e.preventDefault();}}
    onDrop={e=>{e.preventDefault();attach(e.dataTransfer.files);}}>
    {((suggestion && !dismissed) || draft.reply) && <div className="composer-reply-bar" id={hintId}>
      <span className="composer-reply-summary">{stale ? "草稿状态已变化，请核对后重新采用" : draft.reply ? "回复草稿已采用 · 可编辑后发送" : ghost ? "推荐回复 · 待你确认" : "有回复草稿 · 当前输入已保留"}
        {!draft.reply && preparing && <small>正在优化表达</small>}</span>
      {replies.length > 1 && <select aria-label="选择回复草稿" value={suggestion?.id} disabled={busy || !!draft.text || !!draft.uncertain}
        onChange={e=>setChoice(e.target.value)}>{replies.map((r,i)=><option key={r.id} value={r.id}>草稿 {i+1} · {r.at.map(a=>"@"+a).join(" ")}</option>)}</select>}
      {(!draft.reply || stale) && <button type="button" className="composer-adopt" aria-label={stale ? "重新采用草稿" : "采用草稿"} title="填入编辑框，编辑后再发送（Tab）" disabled={busy || disabled || draft.uncertain || !suggestedText} onClick={adopt}>
        <CornerDownLeft size={14} aria-hidden="true"/><span>{stale ? "重新采用草稿" : "采用草稿"}</span><kbd aria-hidden="true">Tab</kbd></button>}
      {prepared?.error && <><span className="composer-reply-fallback" role="status">表达优化暂不可用，已保留原草稿</span><button type="button" className="text-button" title={prepared.error} onClick={()=>setRetry(v=>v+1)}>重新准备</button></>}
      {draft.reply && !busy && !draft.uncertain && <button type="button" className="text-button" onClick={()=>update({...draft,reply:undefined,dismissedReplyId:draft.reply!.id,textId:undefined,status:"将作为普通消息发送，原草稿保留。"})}>改为普通消息</button>}
    </div>}
    <div className="composer-surface">
    <textarea ref={editor} aria-label="消息内容" aria-describedby={suggestion || draft.reply ? hintId : undefined}
      data-suggesting={ghost || undefined} placeholder={ghost ? suggestedText : `发送消息给 ${chatName}…`} rows={ghost ? 5 : 3} maxLength={8000}
      value={draft.text} disabled={busy || disabled || draft.uncertain}
      onChange={e=>update({...draft,text:e.target.value,reply:draft.reply ?? (!dismissed && suggestion ? {id:suggestion.id,text:suggestion.text} : undefined),textId:undefined,status:undefined})}
      onPaste={e=>{if(e.clipboardData.files.length){e.preventDefault();attach(e.clipboardData.files);}}}
      onKeyDown={e=>{
        if(e.nativeEvent.isComposing)return;
        if(e.key==="Tab" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && ghost && suggestedText){e.preventDefault();adopt();}
        if(e.key==="Enter" && (e.metaKey || e.ctrlKey)){e.preventDefault();void send();}
      }}/>
    {!!draft.attachments?.length && <div className="composer-attachments">{draft.attachments.map(attachment=><AttachmentPreview key={attachment.id} file={attachment.file} disabled={busy || disabled || !!draft.uncertain}
      onRemove={()=>update({...draft,attachments:draft.attachments!.filter(item=>item.id!==attachment.id)})}/>)}</div>}
    <div className="composer-actions">
      <input ref={picker} type="file" multiple hidden aria-label="选择文件副本" onChange={e=>{attach(e.target.files);e.target.value="";}}/>
      <button type="button" title="截图或文件按顺序发送，完成后发送文字" disabled={busy || disabled || draft.uncertain} onClick={()=>picker.current?.click()}><Paperclip size={15}/>文件副本</button>
      <span className="composer-hint">⌘ / Ctrl + Enter 发送</span>
      <button className="primary" disabled={busy || disabled || stale || draft.uncertain || (!draft.text.trim() && !draft.attachments?.length)}><Send size={14}/>{busy?"发送中…":"发送"}</button>
    </div>
    </div>
    {(draft.status || disabled) && <div className="composer-status" role="status">{disabled?"登录已失效，请重新登录后发送。":draft.status}
      {draft.uncertain && <><button type="button" className="text-button" onClick={onSent}>核对最新消息</button>{(!draft.reply || !stale) && <button type="button" className="text-button" onClick={()=>update({...draft,uncertain:false,textId:undefined,attachments:draft.attachments?.map(item=>({...item,id:crypto.randomUUID()})),status:"请确认尚未送达，再点击发送。"})}>已核对，允许重发</button>}</>}
    </div>}
  </form>;
}
