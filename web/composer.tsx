import {useEffect, useRef, useState} from "react";
import {Paperclip, Send, X} from "lucide-react";
import {api, binary} from "./ui.js";

type DraftAttachment = {file:File; id:string};
export type MessageDraft = {text:string; attachments?:DraftAttachment[]; textId?:string; uncertain?:boolean; status?:string; sending?:boolean};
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
export function MessageComposer({chatId, chatName, draft, onChange, onSent, disabled}: {
  chatId:string; chatName:string; draft:MessageDraft; onChange:(draft:MessageDraft)=>void; onSent:()=>void; disabled:boolean;
}) {
  const busy=!!draft.sending;
  const sending = useRef(false), picker = useRef<HTMLInputElement>(null);
  const update = onChange;
  const attach = (files:FileList|null) => {
    if (!files?.length || sending.current || busy || disabled || draft.uncertain) return;
    const added=Array.from(files);
    if (added.some(file=>!file.size || file.size > 100*1024*1024)) {update({...draft,status:"请选择非空且每个不超过 100 MB 的文件。"});return;}
    update({...draft,attachments:[...(draft.attachments ?? []),...added.map(file=>({file,id:crypto.randomUUID()}))],status:undefined});
  };
  const send = async () => {
    if (sending.current || busy || disabled || draft.uncertain || (!draft.text.trim() && !draft.attachments?.length)) return;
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
        const result=await api("messages/send",{chatId,requestId:current.textId,content:current.text});
        if (result.state!=="sent") throw new Error("请先核对会话中的消息，再决定是否重发。");
        delivered=true;current={...current,text:"",textId:undefined};update(current);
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
    <textarea aria-label="消息内容" placeholder={`发送消息给 ${chatName}…`} rows={3} maxLength={8000}
      value={draft.text} disabled={busy || disabled || draft.uncertain}
      onChange={e=>update({...draft,text:e.target.value,textId:undefined,status:undefined})}
      onPaste={e=>{if(e.clipboardData.files.length){e.preventDefault();attach(e.clipboardData.files);}}}
      onKeyDown={e=>{if(e.key==="Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing){e.preventDefault();void send();}}}/>
    {!!draft.attachments?.length && <div className="composer-attachments">{draft.attachments.map(attachment=><AttachmentPreview key={attachment.id} file={attachment.file} disabled={busy || disabled || !!draft.uncertain}
      onRemove={()=>update({...draft,attachments:draft.attachments!.filter(item=>item.id!==attachment.id)})}/>)}</div>}
    <div className="composer-actions">
      <input ref={picker} type="file" multiple hidden aria-label="选择文件副本" onChange={e=>{attach(e.target.files);e.target.value="";}}/>
      <button type="button" disabled={busy || disabled || draft.uncertain} onClick={()=>picker.current?.click()}><Paperclip size={15}/>文件副本</button>
      <span className="composer-hint">截图 / 文件逐个发送成功后再发文本 · ⌘ / Ctrl + Enter 发送</span>
      <button className="primary" disabled={busy || disabled || draft.uncertain || (!draft.text.trim() && !draft.attachments?.length)}><Send size={14}/>{busy?"发送中…":"发送"}</button>
    </div>
    {(draft.status || disabled) && <div className="composer-status" role="status">{disabled?"登录已失效，请重新登录后发送。":draft.status}
      {draft.uncertain && <><button type="button" className="text-button" onClick={onSent}>核对最新消息</button><button type="button" className="text-button" onClick={()=>update({...draft,uncertain:false,textId:undefined,attachments:draft.attachments?.map(item=>({...item,id:crypto.randomUUID()})),status:"请确认尚未送达，再点击发送。"})}>已核对，允许重发</button></>}
    </div>}
  </form>;
}
