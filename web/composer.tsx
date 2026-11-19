import { newRequestId } from "./request-id.js";
import {useEffect, useId, useLayoutEffect, useRef, useState} from "react";
import {Paperclip, Send, X} from "lucide-react";
import {api, binary} from "./ui.js";
import { ImagePreview } from "./image-preview.js";
import type { Message, Reply } from "../src/types.js";

type DraftAttachment = {file:File; id:string};
export type MessageDraft = {text:string; quote?: Pick<Message,"seq"|"chatId"|"senderName"|"text"|"attachment">; reply?:{id:string; text:string}; dismissedReplyId?:string; attachments?:DraftAttachment[]; textId?:string; quoteUnavailable?:boolean; uncertain?:boolean; status?:string; sending?:boolean};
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
export function MessageComposer({chatId, chatName, draft, onChange, onSent, disabled, quoteRequired = false, replies = []}: {
  chatId:string; chatName:string; draft:MessageDraft; onChange:(draft:MessageDraft)=>void; onSent:()=>void; disabled:boolean;
  replies?:Reply[]; quoteRequired?: boolean;
}) {
  const busy=!!draft.sending;
  const needsQuote = draft.quoteUnavailable || (quoteRequired && !draft.quote);
  const sending = useRef(false), picker = useRef<HTMLInputElement>(null), editor = useRef<HTMLTextAreaElement>(null);
  const [deliveredReply, setDeliveredReply] = useState<string>();
  const hintId = useId();
  const suggestion = replies.find(r=>r.id!==deliveredReply);
  const suggestedText = suggestion?.text;
  const dismissed=!!suggestion && draft.dismissedReplyId===suggestion.id;
  const stale = !!draft.reply && !replies.some(r => r.id === draft.reply!.id && r.text === draft.reply!.text);
  const withdrawn = stale && !suggestion;
  useLayoutEffect(()=>{
    if(withdrawn && !busy && !draft.uncertain && draft.text===draft.reply?.text){
      onChange({...draft,text:"",reply:undefined,textId:undefined,status:"主控已撤下这条回复建议。"});
    }
  },[withdrawn,busy,draft,onChange]);
  const ghost = !draft.quote && !draft.text && !draft.reply && !dismissed && !!suggestion && !draft.uncertain && !busy;
  useLayoutEffect(() => {
    const node = editor.current;
    if (!node) return;
    if (ghost) { node.style.height = "100%"; return; }
    node.style.height = "0px";
    node.style.height = `${Math.min(132, Math.max(60, node.scrollHeight))}px`;
  }, [draft.text, ghost]);
  useEffect(() => { if (draft.quote) editor.current?.focus(); }, [draft.quote?.seq]);
  const update = onChange;
  const adopt = () => {
    if (!suggestion || !suggestedText || busy || disabled || draft.uncertain) return;
    update({...draft,text:suggestedText,reply:{id:suggestion.id,text:suggestion.text},dismissedReplyId:undefined,textId:undefined,status:undefined});
    editor.current?.focus();
  };
  const attach = (files:FileList|null, pastedText = "") => {
    if (!files?.length || quoteRequired || draft.quote || sending.current || busy || disabled || draft.uncertain) return;
    const field = editor.current;
    let text = draft.text;
    if (field && pastedText) {
      const {selectionStart, selectionEnd, maxLength} = field;
      const available = Math.max(0, maxLength - text.length + selectionEnd - selectionStart);
      field.setRangeText(pastedText.slice(0, available), selectionStart, selectionEnd, "end");
      text = field.value;
    }
    const next = {...draft, text, textId:text === draft.text ? draft.textId : undefined};
    const added = Array.from(files);
    if (added.some(file=>!file.size || file.size > 100*1024*1024)) {
      update({...next,status:"请选择非空且每个不超过 100 MB 的文件。"});
      return;
    }
    update({...next,attachments:[...(draft.attachments ?? []),...added.map(file=>({file,id:newRequestId()}))],status:undefined});
  };
  const send = async () => {
    if (sending.current || busy || disabled || needsQuote || stale || draft.uncertain || (!draft.text.trim() && !draft.attachments?.length)) return;
    sending.current=true;
    // Sending a file changes the conversation and retires its pending suggestion.
    let current:MessageDraft={...draft,reply:draft.attachments?.length ? undefined : draft.reply,sending:true,status:undefined};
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
        current={...current,textId:current.textId ?? newRequestId(),status:"正在发送文本…"};update(current);
        const result=await api("messages/send",{chatId,requestId:current.textId,content:current.text,reply:current.reply,
          quote:current.quote && {chatId:current.quote.chatId,seq:current.quote.seq}});
        if (result.state === "quote_unavailable") {
          current = {...current, quoteUnavailable:true, textId:undefined, status:"原消息已不可引用，请重新选择或取消引用。"};
          return;
        }
        if (result.state!=="sent") throw new Error("请先核对会话中的消息，再决定是否重发。");
        if (current.reply) setDeliveredReply(current.reply.id);
        delivered=true;current={...current,text:"",quote:undefined,reply:undefined,textId:undefined};update(current);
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
    <span className="sr-only" id={hintId}>{withdrawn ? "原建议已撤下，你编辑的文字已保留。" : stale ? "草稿已更新，按 Tab 替换为最新建议，或改为普通消息。" : ghost ? `回复建议：${suggestedText}。按 Tab 采用草稿，编辑后再发送。` : draft.reply ? "回复草稿已采用，可编辑后发送。" : "⌘ 或 Ctrl + Enter 发送消息。"}</span>
    <div className="composer-surface">
    {draft.quote && <div className="composer-quote" aria-label="待发送的引用">
      <div><strong>引用 · {draft.quote.senderName}</strong>
        {draft.quote.attachment ? <ImagePreview key={draft.quote.attachment.key} image={draft.quote.attachment} quoted/> :
          <span>{draft.quote.text}</span>}
      </div>
      <button type="button" className="icon" aria-label="取消引用" disabled={busy || draft.uncertain}
        onClick={()=>update({...draft,quote:undefined,quoteUnavailable:false,textId:undefined,status:undefined})}><X size={14}/></button>
    </div>}
    {stale && <div className="composer-stale" role="status">{withdrawn ? "原建议已撤下，你编辑的文字已保留。" : <>草稿已更新，<kbd>Tab</kbd> 替换为最新建议</>}</div>}
    <div className="composer-editor">
    <textarea ref={editor} aria-label="消息内容" aria-describedby={suggestion || draft.reply ? hintId : undefined}
      data-suggesting={ghost || undefined} placeholder={ghost ? suggestedText : `发送消息给 ${chatName}…`} rows={2} maxLength={8000}
      value={draft.text} disabled={busy || disabled || draft.uncertain}
      onChange={e=>update({...draft,text:e.target.value,reply:e.target.value ? draft.reply : undefined,textId:undefined,status:undefined})}
      onPointerDown={e=>{if(e.pointerType === "touch" && ghost) adopt();}}
      onPaste={e=>{
        if (!e.clipboardData.files.length || draft.quote || quoteRequired) return;
        e.preventDefault();
        attach(e.clipboardData.files,e.clipboardData.getData("text/plain"));
      }}
      onKeyDown={e=>{
        if(e.nativeEvent.isComposing)return;
        if(e.key==="Tab" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && (ghost || stale) && suggestedText){e.preventDefault();adopt();}
        if(e.key==="Enter" && (e.metaKey || e.ctrlKey)){e.preventDefault();void send();}
      }}/>
    {ghost && <div className="composer-suggestion" aria-hidden="true"><span>{suggestedText}</span>{" "}<span className="composer-suggestion-hint"><span className="composer-keyboard-hint"><kbd>Tab</kbd> 采用草稿</span><span className="composer-touch-hint">轻触采用</span></span></div>}
    </div>
    {!!draft.attachments?.length && <div className="composer-attachments">{draft.attachments.map(attachment=><AttachmentPreview key={attachment.id} file={attachment.file} disabled={busy || disabled || !!draft.uncertain}
      onRemove={()=>update({...draft,attachments:draft.attachments!.filter(item=>item.id!==attachment.id)})}/>)}</div>}
    {!!draft.attachments?.length && draft.reply && <small className="composer-hint">附件发完后，文字将作为普通消息发送。</small>}
    <div className="composer-actions">
      <input ref={picker} type="file" multiple hidden aria-label="选择文件副本" onChange={e=>{attach(e.target.files);e.target.value="";}}/>
      <button type="button" className="icon" aria-label="添加文件副本" title={draft.quote ? "引用回复使用文字正文" : "添加图片或文件副本，按顺序发送"} disabled={busy || disabled || quoteRequired || !!draft.quote || draft.uncertain} onClick={()=>picker.current?.click()}><Paperclip size={17}/></button>
      {draft.reply && !busy && !draft.uncertain && <button type="button" className="text-button" onClick={()=>update({...draft,reply:undefined,dismissedReplyId:draft.reply!.id,textId:undefined,status:"将作为普通消息发送。"})}>改为普通消息</button>}
      <span className="composer-hint">⌘ / Ctrl + Enter 发送</span>
      <button className="primary" disabled={busy || disabled || needsQuote || stale || draft.uncertain || (!draft.text.trim() && !draft.attachments?.length)}><Send size={14}/>{busy?"发送中…":"发送"}</button>
    </div>
    </div>
    {(draft.status || disabled || needsQuote) && <div className="composer-status" role="status">{disabled?"登录已失效，请重新登录后发送。":draft.status || (draft.quoteUnavailable ? "原消息已不可引用，请重新选择或取消引用。" : "请先选择要引用的历史消息。")}
      {draft.uncertain && <><button type="button" className="text-button" onClick={onSent}>核对最新消息</button>{(!draft.reply || !stale) && <button type="button" className="text-button" onClick={()=>update({...draft,uncertain:false,textId:undefined,attachments:draft.attachments?.map(item=>({...item,id:newRequestId()})),status:"请确认尚未送达，再点击发送。"})}>已核对，允许重发</button>}</>}
    </div>}
  </form>;
}
