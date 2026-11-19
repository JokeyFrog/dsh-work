import { useEffect, useRef, useState } from "react";
import { Image as ImageIcon } from "lucide-react";
import type { Attachment } from "../src/types.js";
import { api, binary } from "./ui.js";
import { Modal } from "./modal.js";

export function ImagePreview({image, quoted = false, cached = false}: {image: Attachment; quoted?: boolean; cached?: boolean}) {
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
          if (!cached || attempt > 0) await api("files/download", {key: image.key});
          if (cancelled) return;
          const response = await binary("files/preview?key=" + encodeURIComponent(image.key));
          const blob = await response.blob();
          if (!cancelled) { url = URL.createObjectURL(blob); setSrc(url); }
        } catch { if (!cancelled) setFailed(true); }
      })();
    });
    if (button.current) observer.observe(button.current);
    return () => { cancelled = true; observer.disconnect(); if (url) URL.revokeObjectURL(url); };
  }, [image.key, cached, attempt]);
  const label = quoted ? "引用图片" : "图片：" + image.name;
  const action = src ? (quoted ? "查看引用原图" : "查看原图：" + image.name) :
    (failed ? "重新加载" : "正在载入") + label;
  return <>
    <button type="button" ref={button} className={quoted ? "quote-image" : "attachment-image-button"}
      aria-label={action}
      aria-disabled={!src && !failed}
      onClick={() => { if (src) setOpen(true); else if (failed) { setFailed(false); retry(n => n + 1); } }}>
      {src ? <img className={quoted ? undefined : "attachment-preview"} src={src} alt={image.name} onError={() => { setSrc(""); setFailed(true); }}/> :
        <><ImageIcon size={15}/>{failed ? "图片未载入 · 重试" : "载入图片…"}</>}
    </button>
    {open && <Modal title={image.name} onClose={() => setOpen(false)}>
      <div className="image-preview-modal-body"><img className="image-preview-large" src={src} alt={image.name}/></div>
    </Modal>}
  </>;
}
