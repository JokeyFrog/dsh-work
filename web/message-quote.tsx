import { useEffect, useRef, useState } from "react";
import { CornerDownRight, Image as ImageIcon } from "lucide-react";
import type { Attachment, Message, QuotedMessage } from "../src/types.js";
import { api, binary } from "./ui.js";
import { Modal } from "./modal.js";

export function QuotedImage({image}: {image: Attachment}) {
  const button = useRef<HTMLButtonElement>(null);
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let cancelled = false, url = "";
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return;
      observer.disconnect();
      void (async () => {
        try {
          await api("files/download", {key: image.key});
          if (cancelled) return;
          const response = await binary("files/preview?key=" + encodeURIComponent(image.key));
          const blob = await response.blob();
          if (!cancelled) { url = URL.createObjectURL(blob); setSrc(url); }
        } catch { if (!cancelled) setFailed(true); }
      })();
    });
    if (button.current) observer.observe(button.current);
    return () => { cancelled = true; observer.disconnect(); if (url) URL.revokeObjectURL(url); };
  }, [image.key, attempt]);
  return <>
    <button type="button" ref={button} className="quote-image"
      aria-label={src ? "查看引用原图" : failed ? "重新加载引用图片" : "正在载入引用图片"}
      aria-disabled={!src && !failed}
      onClick={() => { if (src) setOpen(true); else if (failed) { setFailed(false); retry(n => n + 1); } }}>
      {src ? <img src={src} alt={image.name} onError={() => { setSrc(""); setFailed(true); }}/> :
        <><ImageIcon size={15}/>{failed ? "图片未载入 · 重试" : "载入图片…"}</>}
    </button>
    {open && <Modal title={image.name} onClose={() => setOpen(false)}>
      <div className="image-preview-modal-body"><img className="image-preview-large" src={src} alt={image.name}/></div>
    </Modal>}
  </>;
}

export function QuotedBubble({message, quote}: {message: Message; quote: QuotedMessage}) {
  const [expanded, setExpanded] = useState(false);
  const text = quote.text ?? "";
  const long = text.length > 100 || text.split("\n").length > 3;
  return <div className="quoted-bubble">
    <blockquote className="message-quote" aria-label="引用消息">
      <div className="quote-by"><CornerDownRight aria-hidden size={13}/><span>引用{quote.senderName ? " · " + quote.senderName : ""}</span></div>
      {quote.kind === "image" && message.attachment
        ? <QuotedImage key={message.attachment.key} image={message.attachment}/>
        : <span className={long && !expanded ? "quote-excerpt collapsed" : "quote-excerpt"}>{text || "原消息内容不可用"}</span>}
      {long && <button type="button" className="quote-toggle" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>{expanded ? "收起引用" : "展开引用"}</button>}
    </blockquote>
    {message.text && <p className="message-text">{message.text}</p>}
  </div>;
}
