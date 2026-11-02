import { useEffect, useRef, useState } from "react";
import {
  FolderOpen,
  ChevronRight,
  ChevronDown,
  Search,
  Upload,
  RefreshCw,
  Files,
  Share2,
  Users,
  Star,
  Trash2,
} from "lucide-react";
import { api, binary, type Snapshot, type RunAction } from "./ui.js";
import type { Attachment } from "../src/types.js";
import type { DocumentSpace } from "../src/documents.js";
import { AttachmentCard } from "./attachments.js";
type Node = {
  type: string;
  token: string;
  folderToken?: string;
  name: string;
  attachment?: Attachment;
};
type Folder = { token: string; name: string };
const spaces = [
  { id: "my", name: "我的空间", icon: Files },
  { id: "shared", name: "我分享的", icon: Share2 },
  { id: "received", name: "与我分享", icon: Users },
  { id: "favorites", name: "我的收藏", icon: Star },
  { id: "trash", name: "回收站", icon: Trash2 },
] as const;
const merge = (a: Node[], b: Node[]) => [
  ...new Map([...a, ...b].map((n) => [n.token, n])).values(),
];
export function Documents({ s, run }: { s: Snapshot; run: RunAction }) {
  const [space, setSpace] = useState<DocumentSpace>("my"),
    [path, setPath] = useState<Folder[]>([]),
    [query, setQuery] = useState(""),
    [search, setSearch] = useState(""),
    [items, setItems] = useState<Node[]>([]),
    [cache, setCache] = useState<Record<string, Node[]>>({}),
    [expanded, setExpanded] = useState<string[]>(["my:"]),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false),
    [page, setPage] = useState(1),
    [hasMore, setHasMore] = useState(false),
    [upload, setUpload] = useState<File>(),
    [revision, setRevision] = useState(0);
  const generation = useRef(0),
    folder = path.at(-1),
    key = space + ":" + (folder?.token ?? "");
  const load = async (p = 1) => {
    const version = ++generation.current;
    setLoading(true);
    setError("");
    if (p === 1) {
      setItems([]);
      setHasMore(false);
    }
    try {
      const r = await api("office/list", {
        kind: "documents",
        space,
        folder: folder?.token ?? "",
        query: search,
        page: p,
      });
      if (version !== generation.current) return;
      setItems((old) => (p === 1 ? r.items : merge(old, r.items)));
      if (!search)
        setCache((old) => ({
          ...old,
          [key]: p === 1 ? r.items : merge(old[key] ?? [], r.items),
        }));
      setHasMore(!!r.hasMore);
      setPage(p);
    } catch (e) {
      if (version === generation.current)
        setError(e instanceof Error ? e.message : "目录读取失败");
    } finally {
      if (version === generation.current) setLoading(false);
    }
  };
  useEffect(() => {
    setUpload(undefined);
    void load();
    return () => {
      generation.current++;
    };
  }, [space, folder?.token, search, revision]);
  const visit = (next: DocumentSpace, folders: Folder[]) => {
    setSpace(next);
    setPath(folders);
    setQuery("");
    setSearch("");
  };
  const expand = async (next: DocumentSpace, f?: Folder) => {
    const k = next + ":" + (f?.token ?? "");
    if (expanded.includes(k)) {
      setExpanded((old) => old.filter((x) => x !== k));
      return;
    }
    setExpanded((old) => [...old, k]);
    if (!cache[k])
      try {
        const r = await api("office/list", {
          kind: "documents",
          space: next,
          folder: f?.token ?? "",
        });
        setCache((old) => ({ ...old, [k]: r.items }));
      } catch (e) {
        setError(e instanceof Error ? e.message : "目录读取失败");
      }
  };
  const tree = (
    next: DocumentSpace,
    f: Folder,
    parents: Folder[],
    depth: number,
  ): any => {
    const k = next + ":" + f.token;
    if (parents.some((p) => p.token === f.token) || depth > 20) return null;
    return (
      <div key={k}>
        <div
          className={"tree-row " + (key === k && !search ? "selected" : "")}
          style={{ paddingLeft: depth * 10 }}
        >
          <button
            className="icon"
            aria-label={(expanded.includes(k) ? "收起 " : "展开 ") + f.name}
            aria-expanded={expanded.includes(k)}
            onClick={() => void expand(next, f)}
          >
            {expanded.includes(k) ? (
              <ChevronDown size={13} />
            ) : (
              <ChevronRight size={13} />
            )}
          </button>
          <button onClick={() => visit(next, [...parents, f])}>
            <FolderOpen size={14} />
            <span>{f.name}</span>
          </button>
        </div>
        {expanded.includes(k) &&
          cache[k]
            ?.filter((n) => n.type === "FOLDER")
            .map((n) =>
              tree(
                next,
                { token: n.folderToken ?? n.token, name: n.name },
                [...parents, f],
                depth + 1,
              ),
            )}
      </div>
    );
  };
  return (
    <>
      <div className="page-heading">
        <h1>云文档</h1>
        <button disabled={loading} onClick={() => setRevision((n) => n + 1)}>
          <RefreshCw size={14} />
          刷新
        </button>
      </div>
      <form
        className="document-search"
        onSubmit={(e) => {
          e.preventDefault();
          setSearch(query.trim());
          if (query.trim() === search) setRevision((n) => n + 1);
        }}
      >
        <Search size={16} />
        <input
          aria-label="搜索云文档"
          required
          placeholder="搜索文件或文件夹"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button>搜索</button>
      </form>
      {error && (
        <p role="alert" className="inline-error">
          {error}
          <button onClick={() => void load(page)}>重试</button>
        </p>
      )}
      <div className="documents-layout">
        <aside className="folder-tree">
          {spaces.map(({ id, name, icon: Icon }) => (
            <div key={id}>
              <div
                className={
                  "tree-row space-row " +
                  (space === id && !folder && !search ? "selected" : "")
                }
              >
                {id !== "trash" ? (
                  <button
                    className="icon"
                    aria-label={
                      (expanded.includes(id + ":") ? "收起 " : "展开 ") + name
                    }
                    aria-expanded={expanded.includes(id + ":")}
                    onClick={() => void expand(id)}
                  >
                    {expanded.includes(id + ":") ? (
                      <ChevronDown size={13} />
                    ) : (
                      <ChevronRight size={13} />
                    )}
                  </button>
                ) : (
                  <span className="tree-spacer" />
                )}
                <button onClick={() => visit(id, [])}>
                  <Icon size={15} />
                  {name}
                </button>
              </div>
              {id !== "trash" &&
                expanded.includes(id + ":") &&
                cache[id + ":"]
                  ?.filter((n) => n.type === "FOLDER")
                  .map((n) =>
                    tree(
                      id,
                      { token: n.folderToken ?? n.token, name: n.name },
                      [],
                      1,
                    ),
                  )}
            </div>
          ))}
        </aside>
        <section className="document-content">
          <div className="document-path">
            {search ? (
              <b>搜索结果</b>
            ) : (
              <>
                <button onClick={() => visit(space, [])}>
                  {spaces.find((x) => x.id === space)?.name}
                  <ChevronRight size={12} />
                </button>
                {path.map((f, i) => (
                  <button
                    key={f.token}
                    onClick={() => visit(space, path.slice(0, i + 1))}
                  >
                    {f.name}
                    <ChevronRight size={12} />
                  </button>
                ))}
              </>
            )}
            {space !== "trash" && (
              <label
                className={
                  "upload-button " + (!folder || search ? "disabled" : "")
                }
                title={
                  !folder || search ? "进入文件夹后上传" : "上传到当前文件夹"
                }
              >
                <Upload size={14} />
                上传
                <input
                  type="file"
                  aria-label="选择上传文件"
                  disabled={!folder || !!search}
                  onChange={(e) => {
                    setUpload(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </label>
            )}
          </div>
          {upload && (
            <div className="upload-confirm">
              <span>
                {upload.name} → {folder?.name}
              </span>
              <button
                className="primary"
                onClick={() =>
                  run(async () => {
                    await binary(
                      "files/upload?folder=" +
                        encodeURIComponent(folder!.token) +
                        "&name=" +
                        encodeURIComponent(upload.name),
                      upload,
                    );
                    setUpload(undefined);
                    await load();
                  })
                }
              >
                确认上传
              </button>
              <button onClick={() => setUpload(undefined)}>取消</button>
            </div>
          )}
          <div className="document-items" aria-busy={loading}>
            {items.map((n) =>
              n.type === "FOLDER" ? (
                <div className="folder-item" key={n.token}>
                  <button
                    disabled={space === "trash"}
                    onClick={() =>
                      visit(space, [
                        ...(search ? [] : path),
                        { token: n.folderToken ?? n.token, name: n.name },
                      ])
                    }
                  >
                    <FolderOpen size={21} />
                    <b>{n.name}</b>
                    <ChevronRight size={16} />
                  </button>
                </div>
              ) : n.attachment ? (
                <AttachmentCard
                  key={n.token}
                  a={n.attachment}
                  s={s}
                  run={run}
                />
              ) : (
                <div className="office-item" key={n.token}>
                  {n.name}
                </div>
              ),
            )}
          </div>
          {loading && <div className="empty">正在读取…</div>}
          {!loading && !error && !items.length && (
            <div className="empty">
              <FolderOpen />
              <h3>
                {search
                  ? "没有匹配的文档"
                  : space === "trash"
                    ? "回收站为空"
                    : "目录为空"}
              </h3>
            </div>
          )}
          {hasMore && (
            <div className="pagination">
              <button disabled={loading} onClick={() => void load(page + 1)}>
                加载更多
              </button>
              <span>已显示 {items.length} 项</span>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
