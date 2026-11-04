import { TodoProgression } from "./todo-progression.js";
import { TodoSummary } from "./todo-summary.js";
import React, { useState } from "react";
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
  const modelKey = (provider: string, id: string) => JSON.stringify([provider,id]);
  const [model, setModel] = useState(p ? modelKey(p.assistant.provider,p.assistant.model) : "");
  const selectedModel = model || (catalog.models[0] ? modelKey(catalog.models[0].provider,catalog.models[0].id) : "");
  const [enabled, setEnabled] = useState(c?.enabled ?? true),
    [interval, setInterval] = useState(c?.intervalSeconds ?? 60);
  const [autoProgress, setAutoProgress] = useState(c?.autoProgress ?? "investigate");
  const [maxWorkers, setMaxWorkers] = useState(c?.maxWorkers ?? 3);
  const [preferences, setPreferences] = useState(c?.preferences ?? ""),
    [rules, setRules] = useState<DispatchRule[]>(c?.rules ?? []);
  const [draft, setDraft] = useState<DispatchRule>();
  const memories = c?.memories.filter(m => (!m.status || m.status === "active") && (!m.expiresAt || m.expiresAt > Date.now())) ?? [];
  const targets = s.projects.filter((x) => !x.controller);
  const save = () =>
    run(async () => {
      const m = catalog.models.find(m=>modelKey(m.provider,m.id)===selectedModel);
      if (!m) throw new Error("请选择模型");
      await api<{chatSessionId?: string}>("controller/configure", {
        provider: m.provider,
        model: m.id,
        enabled,
        autoProgress,
        intervalSeconds: interval,
        maxWorkers,
        preferences,
        rules,
      });

    });
  return (
    <div className="controller-page">
      <div className="page-heading controller-heading">
        <div className="heading-title">
          <h1>主控 Agent</h1>
          <span className="badge">{c?.phase === "running" ? "整理中" : s.paused ? "工作台已暂停" : c?.phase === "error" ? c.enabled ? "等待自动重试" : "整理未完成" : c?.enabled ? "定时整理已启用" : "已暂停 / 待配置"}</span>
        </div>
        <div className="action-group">
          {p?.chatSessionId && <button onClick={() => window.parent.postMessage({type:"amr-test-work/open-session",sessionId:p.chatSessionId},window.location.origin)}>打开主控对话</button>}
          {p && <button onClick={onChannelSettings}>通道设置</button>}
          <button className="primary" disabled={!selectedModel || c?.phase === "running"} onClick={save}>保存配置</button>
        </div>
      </div>
      {c?.error && (
        <p className="inline-error">
          {c.error}。{s.paused ? "工作台已暂停，恢复后继续整理。" : c.enabled ? `将按 ${c.intervalSeconds} 秒整理间隔自动重试，无需重新保存配置。` : "自动整理已关闭，启用后继续。"}
        </p>
      )}
      {c?.noticeError && <p className="section-description">整理结果已保存，进展通知未送达：{c.noticeError}。可在待办事项中查看结果。</p>}
      <div className="settings-grid controller-settings">
          <section className="settings-card">
            <h2>扫描与记忆</h2>
            <p className="section-description">优先整理私聊与 @ 我的消息，结合近 15 天历史完善待办。</p>
            <label>
              模型
              <select value={selectedModel} onChange={(e) => setModel(e.target.value)}>
                {model && !catalog.models.some(m=>modelKey(m.provider,m.id)===model) && <option value={model}>{p?.assistant.model}（暂不可用）</option>}
                {catalog.models.map((m, i) => (
                  <option value={modelKey(m.provider,m.id)} key={i}>
                    {m.name} · {m.provider}
                  </option>
                ))}
              </select>
            </label>
            <div className="controller-limits">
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
            </div>
            <p className="section-description">单次请求最多等待 20 分钟。每轮结束后开始计算整理间隔；处理中不会重复触发，失败后按间隔自动重试。</p>
            <label className="check-label controller-toggle">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
              />
              定时整理所有新消息
            </label>
            <label>高匹配度自动推进
              <select value={autoProgress} onChange={e=>setAutoProgress(e.target.value as "off" | "investigate" | "execute")}>
                <option value="off">关闭，保留已有派发规则</option>
                <option value="investigate">自动进入项目只读调查</option>
                <option value="execute">自动调查并执行明确的本地工作</option>
              </select>
            </label>
            <p className="section-description">仅匹配插件中已添加且当前打开的本地项目。评分至少 90%，领先第二候选至少 15 个百分点；缺少信息时先调查，再集中提问。自动执行包含本地修改与测试，部署和对外发信仍需单独确认。</p>
            <label>
              我的工作习惯
              <textarea
                rows={4}
                value={preferences}
                onChange={(e) => setPreferences(e.target.value)}
                placeholder="常用项目、处理顺序、汇报习惯"
              />
            </label>
            <details>
              <summary>已记住的习惯（{memories.length}）</summary>
              {memories.map((m, i) => <p key={m.id ?? i} title={m.messageIds.join(", ")}>{m.fact}</p>)}
              <p className="section-description">可以在主控对话中纠正习惯、指定适用项目或要求停止使用某条记忆。</p>
              <details><summary>记忆变更与来源</summary>
                {c?.memories.map((m,i) => <p key={m.id ?? i} style={{overflowWrap:"anywhere"}}>
                  {m.fact} · {m.status === "superseded" ? "已替代" : m.status === "forgotten" ? "已停用" : m.expiresAt && m.expiresAt <= Date.now() ? "已过期" : "有效"}
                  <br/><small>来源：{m.messageIds.join("、")} {m.replacedBy ? `· 后续记录：${m.replacedBy}` : ""}</small>
                </p>)}
              </details>
            </details>
            {!!c?.context?.sessions.length && <details>
              <summary>历史会话与交接</summary>
              <p className="section-description">每段原始对话均保留；当前工作状态和有效记忆会随新对话继续提供。</p>
              {c.context.maintenanceError && <p className="inline-error">续接待重试：{c.context.maintenanceError}</p>}
              {c.context.checkpoint && <blockquote style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>
                {c.context.checkpoint.summary}
                <p className="section-description">总结来源：{c.context.checkpoint.sourceIds.length} 条记录 · {new Date(c.context.checkpoint.createdAt).toLocaleString()}</p>
              </blockquote>}
              {c.context.sessions.map((session,i)=><p key={session.id}><button onClick={()=>window.parent.postMessage({type:"amr-test-work/open-session",sessionId:session.id},window.location.origin)}>
                {session.id === p?.chatSessionId ? "当前会话" : `历史会话 ${i+1}`}
              </button> <small>{new Date(session.startedAt).toLocaleString()}</small></p>)}
            </details>}
          </section>
          <section className="settings-card">
            <h2>自动派发规则</h2>
            <p className="section-description">仅对已授权且全部匹配的事项生效。其他事项在待办中确认。</p>
            {!rules.length && <div className="rules-empty"><b>暂未配置自动派发</b><p>高匹配度事项按左侧自动推进设置处理；其他事项保留推荐，等待确认。</p></div>}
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
                <div className="action-group">
                <button className="primary">加入配置</button>
                <button type="button" onClick={() => setDraft(undefined)}>
                  取消
                </button>
                </div>
              </form>
            )}
            <p className="muted">
              编辑规则后，点击右上方“保存配置”生效。
            </p>
          </section>
        </div>
    </div>
  );
}

export function ControllerTodo({
  todo: t,
  s,
  run,
}: {
  todo: Todo;
  s: Snapshot;
  run: RunAction;
}) {
  const [targetProjectId, setTarget] = useState(s.projects.some(p=>p.id===t.projectId && !p.controller) ? t.projectId! : t.recommendedProjectId ?? "");
  const targets = s.projects.filter((p) => !p.controller),
    result = s.runs.find((r) => r.id === t.runId);
  return (
    <details className="controller-turn">
      <TodoSummary todo={t} messages={s.messages}>
        {s.projects.find((p) => p.id === t.projectId && !p.controller)?.name}
      </TodoSummary>
      <p>{t.detail}</p>
      <TodoProgression todo={t} projects={s.projects} run={run}/>
      <details className="todo-guidance">
        <summary>{t.needsClarification ? "待澄清 · 处理建议" : "处理建议与步骤"}</summary>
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
      </details>
      <details className="todo-evidence">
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
          className="todo-dispatch"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              await api("controller/dispatch", { id: t.id, targetProjectId });
            });
          }}
        >
          <label>
            执行项目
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
            {t.recommendedProjectId && <small className="muted">主控推荐：{targets.find(p=>p.id===t.recommendedProjectId)?.name ?? "项目已不可用"} · 可修改</small>}
          </label>
          <div className="action-group">
          <button type="button" disabled={!targetProjectId} onClick={()=>run(async()=>{await api("controller/associate",{id:t.id,targetProjectId});})}>关联目标项目</button>
          <button className="primary" disabled={!targetProjectId}>确认派发并执行</button>
          <button
            className="quiet-button"
            type="button"
            onClick={() =>
              run(async () => {
                await api("dismiss", { ids: [t.id] });
              })
            }
          >
            忽略
          </button>
          </div>
        </form>
      )}
    </details>
  );
}
