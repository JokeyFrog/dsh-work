import React from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

export function MemoryDocument({ content, navigate, title }: { content: string; title?: string; navigate?: (path: string) => void }) {
  const metadata = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(content);
  let body = (metadata ? content.slice(metadata[0].length) : content).replace(/\[\[([^\]|#\n]+)(?:#([^\]|\n]+))?(?:\|([^\]\n]+))?\]\]/g,
    (_match, path, fragment, label) => `[${label || path}](${path}${fragment ? '#' + fragment : ''})`);
  if (title) body = body.replace(/^\s*# ([^\n]+)\n/, (match, heading) => heading.trim() === title.trim() ? '' : match);
  return <div className="memory-document">{metadata && <details className="memory-metadata"><summary>文档元信息</summary><pre>{metadata[1]}</pre></details>}<Markdown remarkPlugins={[remarkGfm]} skipHtml components={{
    a: ({ href, children }) => /^https?:\/\//i.test(href || '') ? <a href={href} target="_blank" rel="noreferrer">{children}</a>
      : navigate && href ? <button className="memory-inline-link" onClick={() => navigate(href)}>{children}</button> : <span>{children}</span>,
    img: ({ alt }) => <span className="muted">[图片：{alt || '文档附件'}]</span>,
  }}>{body}</Markdown></div>;
}
