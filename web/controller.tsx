import React, { useState, useEffect, useRef } from "react";
import type { Snapshot, Catalog, RunAction } from "./ui.js";
import { api } from "./ui.js";
import type { DispatchRule } from "../src/controller-schema.js";
import type { Action, Todo } from "../src/types.js";

export function ControllerPanel({
  s,
  catalog,
  run,
  onChannelSettings,
}: {
  s: Snapshot;
  catalog: Catalog;
  run: RunAction;
  onChannelSettings: () => void;
}) {
  const p = s.projects.find((p) => p.controller),
    c = p?.controller;
  const [tab, setTab] = useState("chat"),
    [text, setText] = useState("");
  const [model, setModel] = useState(
    String(
      Math.max(
        0,
        catalog.models.findIndex(
          (m) =>
            m.id === p?.assistant.model && m.provider === p?.assistant.provider,
        ),
      ),
    ),
  );
  const [enabled, setEnabled] = useState(c?.enabled ?? true),
    [interval, setInterval] = useState(c?.intervalSeconds ?? 60);
  const [maxWorkers, setMaxWorkers] = useState(c?.maxWorkers ?? 3);
  const [preferences, setPreferences] = useState(c?.preferences ?? ""),
    [rules, setRules] = useState<DispatchRule[]>(c?.rules ?? []);
  const [draft, setDraft] = useState<DispatchRule>();
  const historyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = historyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [c?.conversation.at(-1)?.time, tab]);
  const targets = s.projects.filter((x) => !x.controller);
  const save = () =>
    run(async () => {
      const m = catalog.models[Number(model)];
      if (!m) throw new Error("请选择模型");
      await api("controller/configure", {
        provider: m.provider,
        model: m.id,
        enabled,
        intervalSeconds: interval,
        maxWorkers,
        preferences,
        rules,
      });
    });
  return (
    <>
      <div className="page-heading">
        <h1>主控 Agent</h1>
        <span className="badge">
          {c?.phase === "error"
            ? "需要核对"
            : c?.phase === "running"
              ? "整理中"
              : c?.enabled
                ? "定时整理已启用"
                : "待配置 / 已暂停"}
        </span>
      </div>
      <div className="toolbar">
        <div className="segmented">
          {[
            ["chat", "唯一对话"],
            ["settings", "记忆与派发"],
          ].map(([k, n]) => (
            <button
              key={k}
              className={tab === k ? "active" : ""}
              onClick={() => setTab(k!)}
            >
              {n}
            </button>
          ))}
        </div>
        {p && <button onClick={onChannelSettings}>通道设置</button>}
        {p?.chatSessionId && (
          <button
            onClick={() =>
              window.parent.postMessage(
                {
                  type: "amr-test-work/open-session",
                  sessionId: p.chatSessionId,
                },
                window.location.origin,
              )
            }
          >
            打开 DSH 主控对话
          </button>
        )}
      </div>
      {c?.error && (
        <p className="inline-error">
          {c.error}；核对后可发送“重新整理”恢复后续扫描。
        </p>
      )}
      {!c || tab === "settings" ? (
        <div className="settings-grid">
          <section className="settings-card">
            <h2>扫描与记忆</h2>
            <p>
              扫描登录账号所有新增私聊和群消息，使用历史完善同一待办。首次启用从当前时间开始整理，历史仅作上下文。
            </p>
            <label>
              模型
              <select value={model} onChange={(e) => setModel(e.target.value)}>
                {catalog.models.map((m, i) => (
                  <option value={i} key={i}>
                    {m.name} · {m.provider}
                  </option>
                ))}
              </select>
            </label>
            <label>
              整理间隔（秒）
              <input
                type="number"
                min={30}
                max={3600}
                value={interval}
                onChange={(e) => setInterval(Number(e.target.value))}
              />
            </label>
            <label>
              同时执行上限
              <input
                type="number"
                min={1}
                max={10}
                value={maxWorkers}
                onChange={(e) => setMaxWorkers(Number(e.target.value))}
              />
            </label>
            <label className="check-label">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
              />
              定时整理所有新消息
            </label>
            <label>
              我的工作习惯
              <textarea
                rows={4}
                value={preferences}
                onChange={(e) => setPreferences(e.target.value)}
                placeholder="常用项目、处理顺序、汇报习惯"
              />
            </label>
            <button onClick={save}>保存主控配置</button>
            <details>
              <summary>已记住的习惯（{c?.memories.length ?? 0}）</summary>
              {c?.memories.map((m, i) => (
                <p key={i} title={m.messageIds.join(", ")}>
                  {m.fact}
                </p>
              ))}
            </details>
          </section>
          <section className="settings-card">
            <h2>自动派发规则</h2>
            <p>
              规则全部匹配才派发。云端会收到所选事项及其来源消息；需要工具的任务交由目标执行权限管理。未匹配事项保留待确认。
            </p>
            {rules.map((r) => (
              <div className="linked-chat" key={r.id}>
                <span>
                  {r.name} ·{" "}
                  {targets.find((p) => p.id === r.targetProjectId)?.name} ·{" "}
                  {r.enabled ? "启用" : "停用"}
                </span>
                <button onClick={() => setDraft(structuredClone(r))}>
                  编辑
                </button>
                <button
                  onClick={() => setRules(rules.filter((x) => x.id !== r.id))}
                >
                  移除
                </button>
              </div>
            ))}
            <button
              onClick={() =>
                setDraft({
                  id: crypto.randomUUID(),
                  name: "",
                  chatIds: [],
                  senderIds: [],
                  actions: ["summarize"],
                  keyword: "",
                  targetProjectId: targets[0]?.id ?? "",
                  allowTools: false,
                  expiresAt: Date.now() + 7 * 86400000,
                  enabled: false,
                })
              }
            >
              添加派发规则
            </button>
            {draft && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setRules([...rules.filter((x) => x.id !== draft.id), draft]);
                  setDraft(undefined);
                }}
              >
                <label>
                  规则名称
                  <input
                    required
                    value={draft.name}
                    onChange={(e) =>
                      setDraft({ ...draft, name: e.target.value })
                    }
                  />
                </label>
                <label>
                  目标项目
                  <select
                    required
                    value={draft.targetProjectId}
                    onChange={(e) =>
                      setDraft({ ...draft, targetProjectId: e.target.value })
                    }
                  >
                    <option value="">选择本地或云端业务项目</option>
                    {targets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ·{" "}
                        {p.target.kind === "local" ? "本地 DSH" : "云 Agent"}
                      </option>
                    ))}
                  </select>
                </label>
                <fieldset>
                  <legend>来源会话</legend>
                  {[
                    ...s.chats,
                    ...(p
                      ? [
                          {
                            id: `bot:${p.id}`,
                            name: "主控对话 / HikBot",
                            kind: "direct",
                          },
                        ]
                      : []),
                  ]
                    .filter((c) => ["direct", "group"].includes(c.kind))
                    .map((c) => (
                      <label className="check-label" key={c.id}>
                        <input
                          type="checkbox"
                          checked={draft.chatIds.includes(c.id)}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              chatIds: e.target.checked
                                ? [...draft.chatIds, c.id]
                                : draft.chatIds.filter((id) => id !== c.id),
                            })
                          }
                        />
                        {c.name}
                      </label>
                    ))}
                </fieldset>
                <label>
                  发起人账号（逗号分隔）
                  <input
                    required
                    value={draft.senderIds.join(",")}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        senderIds: e.target.value.split(/[,，]/),
                      })
                    }
                  />
                </label>
                <label>
                  必须包含关键词
                  <input
                    required
                    minLength={2}
                    value={draft.keyword}
                    onChange={(e) =>
                      setDraft({ ...draft, keyword: e.target.value })
                    }
                  />
                </label>
                <fieldset>
                  <legend>事项类型</legend>
                  {(
                    [
                      ["answer", "答复"],
                      ["summarize", "摘要"],
                      ["investigate", "排查"],
                      ["test", "测试"],
                      ["change", "修改"],
                    ] as [Action, string][]
                  ).map(([a, n]) => (
                    <label className="check-label" key={a}>
                      <input
                        type="checkbox"
                        checked={draft.actions.includes(a)}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            actions: e.target.checked
                              ? [...draft.actions, a]
                              : draft.actions.filter((x) => x !== a),
                          })
                        }
                      />
                      {n}
                    </label>
                  ))}
                </fieldset>
                <label>
                  有效天数
                  <input
                    type="number"
                    min={1}
                    max={90}
                    defaultValue={Math.max(
                      1,
                      Math.ceil((draft.expiresAt - Date.now()) / 86400000),
                    )}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        expiresAt:
                          Date.now() + Number(e.target.value) * 86400000,
                      })
                    }
                  />
                </label>
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={draft.allowTools}
                    onChange={(e) =>
                      setDraft({ ...draft, allowTools: e.target.checked })
                    }
                  />
                  允许目标项目的工具执行能力／云端处理
                </label>
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={draft.enabled}
                    onChange={(e) =>
                      setDraft({ ...draft, enabled: e.target.checked })
                    }
                  />
                  启用这条自动派发规则
                </label>
                <button>加入配置</button>
                <button type="button" onClick={() => setDraft(undefined)}>
                  取消
                </button>
              </form>
            )}
            <p className="muted">
              编辑完成后点击“保存主控配置”生效。HikBot
              通道通过页面上方的“通道设置”关联。
            </p>
          </section>
        </div>
      ) : (
        <section className="settings-card controller-chat">
          <p>
            这里始终使用同一个主控对话。可补充工作习惯、追问待办和提供历史背景。
          </p>
          {c.conversation.length === 0 && (
            <p className="muted">尚无对话，等待新消息或直接输入。</p>
          )}
          <div
            className="controller-history"
            ref={historyRef}
            role="log"
            aria-label="主控对话记录"
          >
            {c.conversation.map((m, i) => (
              <article className={"controller-turn " + m.role} key={i}>
                <b>{m.role === "user" ? "我" : "主控"}</b>
                <time>{new Date(m.time).toLocaleString("zh-CN")}</time>
                <p>{m.text}</p>
              </article>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                await api("controller/chat", { text });
                setText("");
              });
            }}
          >
            <label>
              发给主控
              <textarea
                required
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={3}
              />
            </label>
            <button disabled={c.phase === "running"}>发送</button>
          </form>
        </section>
      )}
      {p && (
        <section className="settings-card controller-todos">
          <h2>主控工作清单</h2>
          {!s.todos.some((t) => t.controllerId === p.id) && (
            <p className="muted">
              新发现的事项会显示在这里，未匹配规则的事项由你选择执行项目。
            </p>
          )}
          {s.todos
            .filter((t) => t.controllerId === p.id)
            .map((t) => (
              <ControllerTodo key={t.id} todo={t} s={s} run={run} />
            ))}
        </section>
      )}
    </>
  );
}

function ControllerTodo({
  todo: t,
  s,
  run,
}: {
  todo: Todo;
  s: Snapshot;
  run: RunAction;
}) {
  const [targetProjectId, setTarget] = useState("");
  const targets = s.projects.filter((p) => !p.controller),
    result = s.runs.find((r) => r.id === t.runId);
  const states = {
    pending: "待确认",
    running: "执行中",
    done: "已完成",
    failed: "需处理",
    dismissed: "已忽略",
  };
  return (
    <details
      className="controller-turn"
      open={t.state === "pending" ? true : undefined}
    >
      <summary>
        <b>{t.title}</b> <span className="badge">{states[t.state]}</span>{" "}
        <span className="muted">
          {s.projects.find((p) => p.id === t.projectId && !p.controller)?.name}
        </span>
      </summary>
      <p>{t.detail}</p>
      {t.steps?.length ? (
        <ol>
          {t.steps.map((step, i) => (
            <li key={i}>{step}</li>
          ))}
        </ol>
      ) : null}
      <p>
        {t.needsClarification ? "待澄清：" : ""}
        {t.suggestion}
      </p>
      <details>
        <summary>来源与执行记录</summary>
        {s.messages
          .filter((m) => t.messageIds.includes(m.id))
          .map((m) => (
            <blockquote key={m.id}>
              {m.senderName}：{m.text}
            </blockquote>
          ))}
        {result?.dispatch && <p>派发规则：{result.dispatch.rule.name}</p>}
        {result && <p>{result.error ?? result.result ?? "等待执行结果"}</p>}
      </details>
      {t.state === "pending" && (
        <form
          className="toolbar"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              await api("controller/dispatch", { id: t.id, targetProjectId });
            });
          }}
        >
          <label>
            派发到项目
            <select
              required
              value={targetProjectId}
              onChange={(e) => setTarget(e.target.value)}
            >
              <option value="">选择执行项目</option>
              {targets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ·{" "}
                  {p.target.kind === "local" ? "本地 DSH" : "云 Agent"}
                </option>
              ))}
            </select>
          </label>
          <button disabled={!targetProjectId}>确认派发并执行</button>
          <button
            type="button"
            onClick={() =>
              run(async () => {
                await api("dismiss", { ids: [t.id] });
              })
            }
          >
            忽略
          </button>
        </form>
      )}
    </details>
  );
}
