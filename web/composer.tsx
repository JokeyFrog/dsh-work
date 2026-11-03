import {useEffect, useRef, useState} from "react";
import {Paperclip, Send, X} from "lucide-react";
import {api, binary} from "./ui.js";

export type MessageDraft = {text:string; file?:File; textId?:string; fileId?:string; uncertain?:boolean; status?:string; sending?:boolean};
const isImage = (file?:File) => !!file && (/^image\/(png|jpeg|gif|webp|bmp)$/i.test(file.type) || (!file.type && /\.(png|jpe?g|gif|webp|bmp)$/i.test(file.name)));
export function MessageComposer({chatId, chatName, draft, onChange, onSent, disabled}: {
  chatId:string; chatName:string; draft:MessageDraft; onChange:(draft:MessageDraft)=>void; onSent:()=>void; disabled:boolean;
}) {
  const busy=!!draft.sending;
  const sending = useRef(false), picker = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState("");
  useEffect(() => {
    const url = isImage(draft.file) ? URL.createObjectURL(draft.file!) : "";
    setPreview(url);
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [draft.file]);
  const update = onChange;
  const attach = (files:FileList|null) => {
    if (!files?.length || sending.current || busy || disabled || draft.uncertain) return;
    if (files.length !== 1) {update({...draft,status:"每次发送一个文件，可分次发送。"});return;}
    const file=files[0]!;
    if (!file.size || file.size > 100*1024*1024) {update({...draft,status:"请选择非空且不超过 100 MB 的文件。"});return;}
    update({...draft,file,fileId:undefined,status:undefined});
  };
  const send = async () => {
    if (sending.current || busy || disabled || draft.uncertain || (!draft.text.trim() && !draft.file)) return;
    sending.current=true;
    let current:MessageDraft={...draft,sending:true,status:undefined};
    update(current);
    let delivered=false;
    try {
      if (current.text.trim()) {
        current={...current,textId:current.textId ?? crypto.randomUUID()};update(current);
        const result=await api("messages/send",{chatId,requestId:current.textId,content:current.text});
        if (result.state!=="sent") throw new Error("请先核对会话中的消息，再决定是否重发。");
        delivered=true;current={...current,text:"",textId:undefined};update(current);
      }
      if (current.file) {
        current={...current,fileId:current.fileId ?? crypto.randomUUID()};update(current);
        const params=new URLSearchParams({chatId,requestId:current.fileId!,name:current.file!.name,kind:isImage(current.file)?"image":"file"});
        const result=await (await binary("messages/send-file?"+params,current.file)).json();
        if (result.state!=="sent") throw new Error("请先核对会话中的图片或文件，再决定是否重发。");
        delivered=true;current={...current,file:undefined,fileId:undefined};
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
    {draft.file && <div className="composer-attachment">{preview ? <img className="composer-image-preview" src={preview} alt="待发送图片预览"/> : <Paperclip size={14}/>}<span title={draft.file.name}>{draft.file.name}{isImage(draft.file) && <small className="composer-image-label">将作为图片发送</small>}</span>
      <small>{(draft.file.size/1024).toFixed(1)} KB</small>
      <button type="button" className="icon" disabled={busy || draft.uncertain} aria-label="移除附件" onClick={()=>update({...draft,file:undefined,fileId:undefined})}><X size={14}/></button></div>}
    <div className="composer-actions">
      <input ref={picker} type="file" hidden aria-label="选择文件副本" onChange={e=>{attach(e.target.files);e.target.value="";}}/>
      <button type="button" disabled={busy || disabled || draft.uncertain} onClick={()=>picker.current?.click()}><Paperclip size={15}/>文件副本</button>
      <span className="composer-hint">可粘贴截图或拖入文件 · ⌘ / Ctrl + Enter 发送</span>
      <button className="primary" disabled={busy || disabled || draft.uncertain || (!draft.text.trim() && !draft.file)}><Send size={14}/>{busy?"发送中…":"发送"}</button>
    </div>
    {(draft.status || disabled) && <div className="composer-status" role="status">{disabled?"登录已失效，请重新登录后发送。":draft.status}
      {draft.uncertain && <><button type="button" className="text-button" onClick={onSent}>核对最新消息</button><button type="button" className="text-button" onClick={()=>update({...draft,uncertain:false,textId:undefined,fileId:undefined,status:"请确认尚未送达，再点击发送。"})}>已核对，允许重发</button></>}
    </div>}
  </form>;
}
