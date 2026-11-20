import type { GameSource } from "../src/game-library-types.js";

export function GameOrigin({ source }: { source: Pick<GameSource,"sourceUrl"|"assetRef"> }) {
  let url: URL | undefined;
  try { if (source.sourceUrl) url = new URL(source.sourceUrl); } catch { /* Keep the supplied value readable. */ }
  return <div className="studio-origin">
    {source.sourceUrl && (url && ["http:", "https:"].includes(url.protocol) ? <a href={url.href} title={url.href} target="_blank" rel="noopener noreferrer">{url.host} ↗</a> : <span>{source.sourceUrl}</span>)}
    {source.assetRef && <span>素材引用：{source.assetRef}</span>}
    {!source.sourceUrl && !source.assetRef && <span>手工记录</span>}
  </div>;
}
