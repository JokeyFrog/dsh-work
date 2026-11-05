import { ProjectMemory } from "./todo-progression.js";
import { useModelChoice } from "./model-choice.js";
import { useEffect, useState, type ReactNode } from "react";
import { Bot, RefreshCw, Plus, FolderOpen, Cloud, Link2, SlidersHorizontal, BookOpen, ListChecks } from "lucide-react";
import type { BotChannel, WorkProject, Target } from "../src/types.js";
import type { CloudCatalog } from "../src/cloud.js";
import { api, type Snapshot, type Catalog, type RunAction } from "./ui.js";
import { BlobImage } from "./attachments.js";
export function BotAvatar({ bot }: { bot: BotChannel }) {
  return (
    <span className="bot-avatar">
      <Bot size={23} />
      <BlobImage
        route={
          bot.avatarAvailable || bot.avatarId
            ? "bots/avatar?id=" +
              encodeURIComponent(bot.id) +
              "&name=" +
              encodeURIComponent(bot.name)
            : undefined
        }
        alt={bot.name}
      />
    </span>
  );
}
export const botState: Record<string, string> = {
  online: "在线",
  connecting: "连接中",
  offline: "离线",
  failed: "连接失败",
  unknown: "待核对",
};
export function Bots({ s, run }: { s: Snapshot; run: RunAction }) {
  const [creating, setCreating] = useState(false),
    [name, setName] = useState(""),
    [cloudSync, setCloudSync] = useState(false);
  return (
    <>
      <div className="page-heading">
        <h1>
          HikBot <small>{s.bots.length} / 5</small>
        </h1>
        <div className="button-row">
          <button
            onClick={() =>
              run(async () => {
                await api("bots/sync", {});
              })
            }
          >
            <RefreshCw size={14} />
            同步
          </button>
          <button
            className="primary"
            disabled={s.bots.length >= 5 || s.botCreateUnknown}
            onClick={() => setCreating(!creating)}
          >
            <Plus size={14} />
            新建 Bot
          </button>
        </div>
      </div>
      {s.botCreateUnknown && (
        <p className="inline-error">上次创建结果待核对，请先同步列表。</p>
      )}
      {creating && (
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              await api("bots/create", { name });
              setCreating(false);
              setName("");
            });
          }}
        >
          <input
            aria-label="Bot 名称"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={128}
            required
            placeholder="Bot 名称"
          />
          <button className="primary">创建</button>
          <button type="button" onClick={() => setCreating(false)}>
            取消
          </button>
        </form>
      )}
      <div className="bot-grid">
        {s.bots.map((b) => {
          const p = s.projects.find((p) => p.bot?.appId === b.appId);
          return (
            <article className="bot-card" key={b.id}>
              <BotAvatar bot={b} />
              <div>
                <b>{b.name}</b>
                <small>
                  {b.purpose === "personal_notification"
                    ? "个人消息专用"
                    : p
                      ? p.name
                      : b.bound
                        ? "已关联云端对话"
                        : "未关联项目"}
                </small>
                <span className="badge">
                  {p?.bot
                    ? botState[p.bot.state]
                    : b.source === "cloud"
                      ? "云端已登记"
                      : "本机通道"}
                </span>
              </div>
            </article>
          );
        })}
      </div>
      {!s.bots.length && (
        <div className="empty">
          <Bot />
          <h3>尚未同步 Bot</h3>
          <button
            onClick={() =>
              run(async () => {
                await api("bots/sync", {});
              })
            }
          >
            同步个人 Bot
          </button>
        </div>
      )}
      {s.cloudConnected && (
        <details className="cloud-sync">
          <summary>同步到云端平台</summary>
          <p>
            平台同步可能创建“个人消息”通道并更新头像，所有 Bot 共用 5 个名额。
          </p>
          <label className="check-label">
            <input
              type="checkbox"
              checked={cloudSync}
              onChange={(e) => setCloudSync(e.target.checked)}
            />
            确认执行平台同步
          </label>
          <button
            disabled={!cloudSync}
            onClick={() =>
              run(async () => {
                await api("bots/cloud-sync", {});
                setCloudSync(false);
              })
            }
          >
            同步到平台
          </button>
        </details>
      )}
    </>
  );
}
const projectSections = [
  { label: "常规", Icon: SlidersHorizontal },
  { label: "通道与会话", Icon: Link2 },
  { label: "自动处理", Icon: ListChecks },
  { label: "项目记忆", Icon: BookOpen },
] as const;

export function ProjectSettings({ s, p, catalog, run, children }: {
  s: Snapshot;
  p: WorkProject;
  catalog: Catalog;
  run: RunAction;
  children: ReactNode;
}) {
  const [section, setSection] = useState<(typeof projectSections)[number]["label"]>(
    p.controller ? "通道与会话" : "常规"
  );
  const { fields, selection } = useModelChoice(catalog.models, p.assistant);
  const [name, setName] = useState(p.name),
    [channel, setChannel] = useState(p.bot?.channelId ?? ""),
    [rebind, setRebind] = useState(false);
  useEffect(() => {
    setName(p.name);
    setChannel(p.bot?.channelId ?? "");
    setRebind(false);
  }, [p.id, p.name, p.bot?.channelId]);
  const bot = s.bots.find((b) => b.id === channel);
  const modelChanged = selection && (selection.provider !== p.assistant.provider ||
    selection.model !== p.assistant.model || selection.reasoningEffort !== p.assistant.reasoningEffort);
  return (
    <div className="project-preferences" data-controller={p.controller ? true : undefined}>
      {!p.controller && <nav aria-label="项目设置分类" className="project-preference-nav">
        {projectSections.map(({label, Icon}) => <button key={label}
          aria-current={section === label ? "page" : undefined} onClick={() => setSection(label)}>
          <Icon size={16} aria-hidden="true" />{label}
        </button>)}
      </nav>}
      <div className="project-preference-panel">
        {section === "常规" && <>
          <section className="project-preference-group">
            <form onSubmit={e => {
              e.preventDefault();
              if (selection) run(async () => {
                await api("projects/assistant", { id: p.id, name: p.assistant.name, ...selection });
              });
            }}>
              <header className="section-title">
                <h2>执行模型</h2>
                <button disabled={!modelChanged}>保存执行模型</button>
              </header>
              {fields}
            </form>
          </section>
          <section className="project-preference-group">
            <h2>项目信息</h2>
            <form onSubmit={e => {
              e.preventDefault();
              run(async () => { await api("projects/rename", { id: p.id, name }); });
            }}>
              <div className="project-name-row">
                <label htmlFor="project-settings-name">项目名称</label>
                <div><input id="project-settings-name" value={name} onChange={e => setName(e.target.value)}
                  required maxLength={120} />
                  {name !== p.name && <button>保存名称</button>}
                </div>
              </div>
            </form>
            <dl className="project-facts">
              <dt>执行目标</dt>
              <dd>{p.target.name}{p.target.kind === "local" && <small className="target-path">{p.target.path}</small>}</dd>
            </dl>
          </section>
        </>}
        {section === "通道与会话" && <>
          <section className="project-preference-group">
            <header className="section-title"><h2>HikBot 通道</h2>
              <span className="badge">{p.bot ? botState[p.bot.state] : "未关联"}</span>
            </header>
            {p.bot?.error && <p className="inline-error">{p.bot.error}</p>}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                run(async () => {
                  await api("projects/bot", {
                    id: p.id,
                    channelId: channel,
                    rebind,
                  });
                });
              }}
            >
              <BotSelect
                s={s}
                projectId={p.id}
                value={channel}
                onChange={setChannel}
              />
              {bot?.bound && bot.dialogueId !== p.cloudDialogueId && (
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={rebind}
                    onChange={(e) => setRebind(e.target.checked)}
                  />
                  解除原云端对话并切换到此项目
                </label>
              )}
              <div className="button-row">
                <button
                  className="primary"
                  disabled={
                    !channel ||
                    (bot?.bound &&
                      bot.dialogueId !== p.cloudDialogueId &&
                      !rebind)
                  }
                >
                  关联 / 重新连接
                </button>
                <button
                  type="button"
                  onClick={() =>
                    run(async () => {
                      await api("bots/sync", {});
                    })
                  }
                >
                  同步列表
                </button>
                {p.bot && (
                  <button
                    type="button"
                    onClick={() =>
                      run(async () => {
                        await api("projects/unbind-bot", { id: p.id });
                      })
                    }
                  >
                    解除关联
                  </button>
                )}
              </div>
            </form>
            {p.controller ? (
              <p>
                直接发送文字给主控，可补充待办、查询进展和说明工作习惯。自动派发按主控规则执行，未匹配事项在工作清单中确认。
              </p>
            ) : (
              <details className="project-commands"><summary>通道命令</summary>
              <div className="command-list">
                <code>/todos</code>
                <span>查看待办</span>
                <code>/task 事项</code>
                <span>新增待办</span>
                <code>/run 编号</code>
                <span>确认执行</span>
                <code>/status</code>
                <span>查看进度</span>
              </div></details>
            )}
            {p.target.kind === "local" && (
              <small className="muted">本地通道在 DSH 运行时接收本人消息。</small>
            )}
            {p.controller && <dl className="project-facts">
              <dt>主控模型</dt><dd>{p.assistant.provider} / {p.assistant.model}</dd>
            </dl>}
          </section>
          {!p.controller && <section className="project-preference-group">
              <h2>关联会话</h2>
              {s.bindings
                .filter((b) => b.projectId === p.id)
                .map((b) => (
                  <div className="linked-chat" key={b.chatId}>
                    <span>
                      {s.chats.find((c) => c.id === b.chatId)?.name ?? b.chatId}
                    </span>
                    <button
                      onClick={() =>
                        run(async () => {
                          await api("unbind", { chatId: b.chatId });
                        })
                      }
                    >
                      解除
                    </button>
                  </div>
                ))}
              {!s.bindings.some((b) => b.projectId === p.id) && (
                <p className="muted">在消息页批量选择会话后关联此项目。</p>
              )}
          </section>}
        </>}
        {section === "自动处理" && children}
        {section === "项目记忆" && <ProjectMemory project={p} run={run}/>}
      </div>
    </div>
  );
}
function BotSelect({
  s,
  projectId,
  value,
  onChange,
  required = true,
}: {
  s: Snapshot;
  projectId?: string;
  value: string;
  onChange: (s: string) => void;
  required?: boolean;
}) {
  return (
    <label>
      HikBot 通道
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required={required}
      >
        <option value="">{required ? "选择个人 Bot" : "暂不关联 Bot"}</option>
        {s.bots.map((b) => {
          const used = s.projects.find(
            (p) => p.id !== projectId && p.bot?.appId === b.appId,
          );
          return (
            <option
              key={b.id}
              value={b.id}
              disabled={b.purpose !== "agent" || !!used}
            >
              {b.name}
              {b.purpose === "personal_notification"
                ? " · 个人消息专用"
                : used
                  ? " · " + used.name
                  : b.bound
                    ? " · 云端已绑定"
                    : ""}
            </option>
          );
        })}
      </select>
    </label>
  );
}
export function ProjectBinding({
  ids,
  s,
  catalog,
  onClose,
  onComplete,
}: {
  ids: string[];
  s: Snapshot;
  catalog: Catalog;
  onClose: () => void;
  onComplete: (id: string) => Promise<void>;
}) {
  const [id] = useState(() => crypto.randomUUID()),
    [existing, setExisting] = useState(""),
    [kind, setKind] = useState("local"),
    [local, setLocal] = useState(""),
    [cloud, setCloud] = useState<CloudCatalog>(),
    [project, setProject] = useState(""),
    [agent, setAgent] = useState(""),
    [name, setName] = useState(""),
    [channel, setChannel] = useState(""),
    [error, setError] = useState(""),
    [saving, setSaving] = useState(false),
    [created, setCreated] = useState(""),
    [rebind, setRebind] = useState(false);
  const { fields, selection } = useModelChoice(catalog.models, undefined, "项目执行模型");
  const bot = s.bots.find((b) => b.id === channel);
  useEffect(() => {
    if (kind === "cloud" && !existing)
      void api<CloudCatalog>("cloud/catalog")
        .then(setCloud)
        .catch((e) => setError(e.message));
  }, [kind, existing]);
  const save = async () => {
    setSaving(true);
    setError("");
    try {
      let pid = created || existing;
      if (!pid) {
        let target: Target;
        const lp = catalog.projects.find((p) => p.id === local);
        const cp = cloud?.projects.find((p) => p.id === project),
          ca = cloud?.agents.find((a) => a.id === agent);
        if (kind === "local" && lp)
          target = {
            kind: "local",
            workspaceId: lp.id,
            path: lp.path,
            name: lp.name,
          };
        else if (kind === "cloud" && cp && ca)
          target = {
            kind: "cloud",
            projectId: cp.id,
            agentId: ca.id,
            modelId: ca.modelId,
            name: cp.name + " / " + ca.name,
          };
        else throw new Error("请选择执行项目和功能 Agent");
        if (!selection)
          throw new Error("请选择项目执行模型");
        await api("projects/create", {
          id,
          name,
          target,
          chatIds: ids,
          ...selection,
        });
        pid = id;
        setCreated(id);
      } else if (!created && ids.length)
        await api("projects/associate", { id: pid, chatIds: ids });
      if (channel)
        await api("projects/bot", { id: pid, channelId: channel, rebind });
      await onComplete(pid);
    } catch (e) {
      setError(e instanceof Error ? e.message : "关联失败");
    } finally {
      setSaving(false);
    }
  };
  return (
    <form
      className="modal-body"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {error && (
        <p role="alert" className="inline-error">
          {created ? "项目已保存，通道未完成：" : ""}
          {error}
        </p>
      )}
      <fieldset disabled={saving || !!created}>
        <legend>{ids.length ? `${ids.length} 个会话` : "选择已有项目"}</legend>
        <label>
          插件项目
          <select
            value={existing}
            onChange={(e) => {
              setExisting(e.target.value);
              setChannel(
                s.projects.find((p) => p.id === e.target.value)?.bot
                  ?.channelId ?? "",
              );
            }}
          >
            <option value="">新建项目</option>
            {s.projects
              .filter((p) => !p.controller)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
        </label>
        {!existing && (
          <>
            <label>
              项目名称
              <input
                required
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="仅用于插件内标识"
              />
            </label>
            {fields}
            <div className="segmented">
              <button
                type="button"
                className={kind === "local" ? "active" : ""}
                onClick={() => setKind("local")}
              >
                <FolderOpen size={14} />
                DSH 本地
              </button>
              <button
                type="button"
                className={kind === "cloud" ? "active" : ""}
                onClick={() => setKind("cloud")}
              >
                <Cloud size={14} />
                云端 Agent
              </button>
            </div>
            {kind === "local" ? (
              <label>
                已打开的项目
                <select
                  required
                  value={local}
                  onChange={(e) => {
                    setLocal(e.target.value);
                    if (!name)
                      setName(
                        catalog.projects.find((p) => p.id === e.target.value)
                          ?.name ?? "",
                      );
                  }}
                >
                  <option value="">选择 DSH 中已打开的项目</option>
                  {catalog.projects
                    .filter(
                      (p) =>
                        !s.projects.some(
                          (x) => x.assistant.workspaceId === p.id,
                        ),
                    )
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · {p.path}
                      </option>
                    ))}
                </select>
              </label>
            ) : (
              <>
                <label>
                  云端项目
                  <select
                    required
                    value={project}
                    onChange={(e) => {
                      setProject(e.target.value);
                      if (!name)
                        setName(
                          cloud?.projects.find((p) => p.id === e.target.value)
                            ?.name ?? "",
                        );
                    }}
                  >
                    <option value="">选择项目</option>
                    {cloud?.projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  功能 Agent
                  <select
                    required
                    value={agent}
                    onChange={(e) => setAgent(e.target.value)}
                  >
                    <option value="">选择功能 Agent</option>
                    {cloud?.agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
          </>
        )}
      </fieldset>
      <BotSelect
        required={false}
        s={s}
        projectId={existing || created}
        value={channel}
        onChange={setChannel}
      />
      {bot && (
        <div className="bot-preview">
          <BotAvatar bot={bot} />
          <span>
            {bot.name} →{" "}
            {(s.projects.find((p) => p.id === existing)?.name ?? name) + "助理"}
          </span>
        </div>
      )}
      {bot?.bound && (
        <label className="check-label">
          <input
            type="checkbox"
            checked={rebind}
            onChange={(e) => setRebind(e.target.checked)}
          />
          确认切换云端原有绑定
        </label>
      )}
      {!s.bots.length && (
        <p className="inline-error">可在项目设置中关联 HikBot 通道。</p>
      )}
      <div className="modal-actions">
        <button type="button" disabled={saving} onClick={onClose}>
          {created ? "关闭" : "取消"}
        </button>
        <button
          className="primary"
          disabled={saving || (bot?.bound && !rebind)}
        >
          {saving
            ? "正在关联…"
            : created
              ? "重试通道关联"
              : existing
                ? "保存关联"
                : "创建项目"}
        </button>
      </div>
    </form>
  );
}
