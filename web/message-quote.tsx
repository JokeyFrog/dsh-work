import { useState } from "react";
import { CornerDownRight } from "lucide-react";
import type { Message, QuotedMessage } from "../src/types.js";
import { ImagePreview } from "./image-preview.js";

export function QuotedBubble({message, quote}: {message: Message; quote: QuotedMessage}) {
  const [expanded, setExpanded] = useState(false);
  const text = quote.text ?? "";
  const long = text.length > 100 || text.split("\n").length > 3;
  return <div className="quoted-bubble">
    <blockquote className="message-quote" aria-label="引用消息">
      <div className="quote-by"><CornerDownRight aria-hidden size={13}/><span>引用{quote.senderName ? " · " + quote.senderName : ""}</span></div>
      {quote.kind === "image" && message.attachment
        ? <ImagePreview key={message.attachment.key} image={message.attachment} quoted/>
        : <span className={long && !expanded ? "quote-excerpt collapsed" : "quote-excerpt"}>{text || "原消息内容不可用"}</span>}
      {long && <button type="button" className="quote-toggle" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>{expanded ? "收起引用" : "展开引用"}</button>}
    </blockquote>
    {message.text && <p className="message-text">{message.text}</p>}
  </div>;
}
