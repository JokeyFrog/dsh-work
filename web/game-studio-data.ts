import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./ui.js";

import type { GameSource, GameLibraryProjects } from "../src/game-library-types.js";
export type { GameSource, GameAnalysis, GameLibrarySnapshot as GameProjectData, GameLibraryProjects as StudioProjects } from "../src/game-library-types.js";
export type GameCategory = GameSource["category"];
export type StudioModel = GameLibraryProjects["model"];

// Refresh on demand. Late responses must not replace a newer read or a local write.
export function useStudioRead<T>(route:string) {
  const [value, setValue] = useState<T>(), [loading, setLoading] = useState(true), [error, setError] = useState("");
  const version = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++version.current; setLoading(true); setError("");
    try { const result = await api<T>(route); if (version.current===request) setValue(result); }
    catch (e) { if (version.current===request) setError(e instanceof Error ? e.message : "读取失败，请重试。"); }
    finally { if (version.current===request) setLoading(false); }
  }, [route]);
  useEffect(()=>{ void refresh(); return ()=>{version.current++;}; },[refresh]);
  const replace = (next:T) => { version.current++;setValue(next);setLoading(false);setError(""); };
  return {value, loading, error, refresh, replace};
}
