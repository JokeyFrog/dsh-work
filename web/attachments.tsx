import { useEffect, useState } from "react";
import "./controller-images.css";
import {
  Download,
  FolderOpen,
  File,
  Image as ImageIcon,
} from "lucide-react";
import type { Attachment } from "../src/types.js";
import { binary, type Snapshot, type RunAction } from "./ui.js";
import { ImagePreview } from "./image-preview.js";
import { downloadFile, openDownloadedFile, revealDownloadedFile } from "./download.js";

export function BlobImage({
  route,
  alt,
}: {
  route?: string;
  alt: string;
}) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let cancelled = false,
      url = "";
    setSrc("");
    if (route)
      void binary(route)
        .then((r) => r.blob())
        .then((b) => {
          url = URL.createObjectURL(b);
          if (cancelled) URL.revokeObjectURL(url);
          else setSrc(url);
        })
        .catch(() => {});
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [route]);
  return src ? <img src={src} alt={alt}/> : null;
}
export const sizeText = (n: number) =>
  n >= 1048576
    ? (n / 1048576).toFixed(1) + " MB"
    : n >= 1024
      ? (n / 1024).toFixed(1) + " KB"
      : n > 0
        ? n + " B"
        : "大小未知";
export function AttachmentCard({
  a,
  s,
  run,
  previewOnView = false,
}: {
  a: Attachment;
  s: Snapshot;
  run: RunAction;
  previewOnView?: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [saveStatus, setSaveStatus] = useState("");
  const [canReveal, setCanReveal] = useState(false);
  const [fileAction, setFileAction] = useState<"open" | "reveal">();
  const d = s.downloads?.find((x) => x.key === a.key);
  const downloaded = d?.state === "downloaded";
  const reading = s.messages.find(m => m.attachment?.key === a.key)?.attachment?.reading ?? a.reading;

  return (
    <div
      data-attachment-key={a.key}
      className={
        "attachment-card " + a.kind +
        (a.kind === "file" || !downloaded || previewOnView ? " compact" : "")
      }
    >
      {a.kind === "image" && (previewOnView || downloaded) &&
        <ImagePreview key={a.key} image={a} cached={!previewOnView && downloaded}/>}
      <div className="attachment-info">
        {a.kind === "image" ? <ImageIcon size={22} /> : <File size={22} />}
        <div>
          <b title={d?.name ?? a.name}>{canReveal ? <button
            className="attachment-name"
            aria-label={"打开文件：" + (d?.name ?? a.name)}
            title={"打开文件：" + (d?.name ?? a.name)}
            aria-busy={fileAction === "open"}
            disabled={pending || !!fileAction}
            onClick={() => run(async () => {
              setFileAction("open");
              try { await openDownloadedFile(a.key); }
              finally { setFileAction(undefined); }
            })}
          >{d?.name ?? a.name}</button> : (d?.name ?? a.name)}</b>
          <small>
            {sizeText(d?.size || a.size)}
            {d?.state === "missing"
              ? " · 本地文件已删除"
              : downloaded && a.kind === "image"
                ? " · 可预览"
                : ""}
          </small>
        </div>
      </div>
      <div className="attachment-actions">
          <button
            className="icon attachment-icon-button"
            aria-label={pending || d?.state === "downloading" ? "下载中" : d?.state === "missing" || d?.state === "failed" ? "重新下载" : "下载"}
            title={pending || d?.state === "downloading" ? "下载中" : d?.state === "missing" || d?.state === "failed" ? "重新下载" : "下载"}
            aria-busy={pending || d?.state === "downloading"}
            disabled={pending || !!fileAction || d?.state === "downloading"}
            onClick={() =>
              run(async () => {
                setPending(true);
                setSaveStatus("");
                try {
                  const result = await downloadFile(a.key, d?.name ?? a.name);
                  if (result.status !== "cancelled") setCanReveal(result.canReveal === true);
                  setSaveStatus(result.status === "requested" ? "已交给浏览器下载" : result.status === "saved" ? "已保存" : "已取消");
                } finally {
                  setPending(false);
                }
              })
            }
          >
            <Download size={16} aria-hidden="true" />
          </button>
          {canReveal && <button
            className="icon attachment-icon-button"
            aria-label="打开所在文件夹"
            title="打开所在文件夹"
            aria-busy={fileAction === "reveal"}
            disabled={pending || !!fileAction}
            onClick={() => run(async () => {
              setFileAction("reveal");
              try { await revealDownloadedFile(a.key); }
              finally { setFileAction(undefined); }
            })}
          ><FolderOpen size={16} aria-hidden="true" /></button>}
      </div>
      {saveStatus && <small className="sr-only" role="status">{saveStatus}</small>}
      {d?.state === "failed" && (
        <small className="inline-error">{d.error}</small>
      )}
      {a.kind === "image" && reading && (
        <details className={reading.state === "read" ? "image-reading" : "image-reading inline-error"}>
          <summary>{({ read: "主控已读取图片", download_failed: "主控读图：下载失败", recognition_failed: "主控读图：识别失败", deferred: "主控尚未读取图片" })[reading.state]}</summary>
          <p>{reading.detail}</p>
          {reading.state.endsWith("failed") && <small>保留为未处理图片，5 分钟后随自动整理重试。</small>}
        </details>
      )}
    </div>
  );
}
