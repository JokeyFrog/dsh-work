import { useModelChoice } from "./model-choice.js";
import React, { useEffect, useState } from "react";
import type { Snapshot, Catalog, RunAction } from "./ui.js";
import { api } from "./ui.js";
import type { DispatchRule } from "../src/controller-schema.js";
import type { Action } from "../src/types.js";

function HistorySegments({owner,projectId,activeSessionId,total,checkpoint}:{owner:string;projectId:string;activeSessionId?:string;total:number;checkpoint?:{summary:string;sourceIds:string[];createdAt:number}}) {
  const [open,setOpen]=useState(false),[before,setBefore]=useState<string>();
  const [page,setPage]=useState<Awaited<ReturnType<typeof import("../src/controller-transcript.js").controllerSegments>>>();
  const [error,setError]=useState(""),[loading,setLoading]=useState(false);
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    if(!open)return;
    let disposed=false;
    setLoading(true);setError("");
    void api("controller/segments",{before}).then(next=>{
      if(!disposed && next.owner===owner && next.projectId===projectId)setPage(next);
    }).catch(e=>{if(!disposed)setError(e.message);}).finally(()=>{if(!disposed)setLoading(false);});
    return ()=>{disposed=true;};
  },[open,before,total,owner,projectId,retry]);
  const currentPage=page?.owner===owner && page.projectId===projectId ? page : undefined;
  return <details onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>历史会话与交接</summary>
    <p className="section-description">共 {total} 段，原始对话完整保留，按页查看。</p>
    {checkpoint && <blockquote style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{checkpoint.summary}<p className="section-description">总结来源：{checkpoint.sourceIds.length} 条记录 · {new Date(checkpoint.createdAt).toLocaleString()}</p></blockquote>}
    {loading && <p role="status">正在读取历史目录…</p>}
    {error && <p role="alert">{error}<button onClick={()=>setRetry(value=>value+1)}>重试</button></p>}
    {currentPage?.sessions.map(session=><p key={session.id}><button onClick={()=>window.parent.postMessage({type:"amr-test-work/open-session",sessionId:session.id},window.location.origin)}>
      {session.id===activeSessionId ? "当前会话" : `历史会话 ${session.ordinal}`}
    </button> <small>{new Date(session.startedAt).toLocaleString()}</small></p>)}
    {before && <button disabled={loading} onClick={()=>setBefore(undefined)}>回到最新</button>}
    {currentPage?.nextBefore && <button disabled={loading} onClick={()=>setBefore(currentPage.nextBefore)}>加载较早会话</button>}
  </details>;
}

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
  const settings = c?.pendingConfiguration ?? c;
  const first = catalog.models[0];
  const { fields, selection } = useModelChoice(catalog.models, c?.pendingConfiguration ?? p?.assistant ??
    (first && { provider: first.provider, model: first.id }));
  const [enabled, setEnabled] = useState(settings?.enabled ?? true),
    [interval, setInterval] = useState(settings?.intervalSeconds ?? 60);
  const [messageConcurrency, setMessageConcurrency] = useState(settings?.messageConcurrency ?? 1);
  const [reviewConcurrency, setReviewConcurrency] = useState(settings?.reviewConcurrency ?? settings?.maxWorkers ?? 3);
  const [maxWorkers, setMaxWorkers] = useState(settings?.maxWorkers ?? 3);
  const [replyConcurrency, setReplyConcurrency] = useState(settings?.replyConcurrency ?? 3);
  const [preferences, setPreferences] = useState(settings?.preferences ?? ""),
    [rules, setRules] = useState<DispatchRule[]>(settings?.rules ?? []);
  const [saving, setSaving] = useState(false), [saved, setSaved] = useState(false);
  const [draft, setDraft] = useState<DispatchRule>();
  const memories = c?.memories.filter(m => (!m.status || m.status === "active") && (!m.expiresAt || m.expiresAt > Date.now())) ?? [];
  const targets = s.projects.filter((x) => !x.controller);
  const save = () =>
    run(async () => {
      if (!selection) throw new Error("请选择模型");
      setSaving(true); setSaved(false);
      try {
        await api("controller/configure", {
          ...selection,
          enabled,
          autoProgress: enabled ? "investigate" : "off",
          intervalSeconds: interval,
          maxWorkers,
          messageConcurrency,
          reviewConcurrency,
          replyConcurrency,
          preferences,
          rules,
        });
        setSaved(true);
      } finally { setSaving(false); }
    });
  return (
    <div className="controller-page">
      <div className="page-heading controller-heading">
        <span className="badge">{c?.phase === "running" ? "整理中" : s.paused ? "工作台已暂停" : c?.phase === "error" ? c.enabled ? "等待自动重试" : "整理未完成" : c?.enabled ? "定时整理已启用" : "已暂停 / 待配置"}</span>
        <div className="action-group">
          {p?.chatSessionId && <button onClick={() => window.parent.postMessage({type:"amr-test-work/open-controller"},window.location.origin)}>打开主控对话</button>}
          {p && <button onClick={onChannelSettings}>通道设置</button>}
          <button className="primary" disabled={!selection || saving} onClick={save}>{saving ? "正在保存…" : "保存配置"}</button>
        </div>
      </div>
      <p className="section-description" role={saved || c?.pendingConfiguration ? "status" : undefined}>
        {c?.pendingConfiguration ? `配置已保存，将从下一次任务开始使用 ${catalog.models.find(m => m.provider === c.pendingConfiguration!.provider && m.id === c.pendingConfiguration!.model)?.name ?? c.pendingConfiguration.model}；当前任务继续使用原配置。` : saved ? "配置已保存，后续任务使用新配置。" : "整理中也可修改并保存配置，从下一次任务开始生效。"}
      </p>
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
            {fields}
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
              任务执行并行上限
              <input
                type="number"
                min={1}
                max={10}
                value={maxWorkers}
                onChange={(e) => setMaxWorkers(Number(e.target.value))}
              />
            </label>
            <label>
              消息处理并行上限
              <input type="number" min={1} max={10} value={messageConcurrency}
                onChange={e => setMessageConcurrency(Number(e.target.value))} />
            </label>
            <label>
              待办复核并行上限
              <input type="number" min={1} max={10} value={reviewConcurrency}
                onChange={e => setReviewConcurrency(Number(e.target.value))} />
            </label>
            <label>
              推荐回复并发数
              <input type="number" min={1} max={10} value={replyConcurrency} onChange={e=>setReplyConcurrency(Number(e.target.value))}/>
            </label>
            </div>
            <p className="section-description">推荐回复默认同时处理3个会话，可设1–10；每会话只处理近七天的最新事项，依据不足时不生成。</p>
            <p className="section-description">单次请求最多等待 30 分钟。每轮结束后开始计算整理间隔；处理中不会重复触发，失败后按间隔自动重试。</p>
            <label className="check-label controller-toggle">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
              />
              定时整理所有新消息
            </label>
            <p className="section-description">主控默认匹配已打开项目并只读调查。需要联系来源或实际修改时，在待办中一键“交给主控跟进”，支持批量交办；不需要配置匹配阈值或发信规则。归属不清时手动指派，当前事项之外的行动再确认。</p>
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
            {c?.context?.maintenanceError && <p className="inline-error">续接待重试：{c.context.maintenanceError}</p>}
            {!!s.controllerHistoryCount && p && <HistorySegments owner={s.account!.username} projectId={p.id} activeSessionId={p.chatSessionId} total={s.controllerHistoryCount} checkpoint={c?.context?.checkpoint}/>}
          </section>
          <section className="settings-card">
            <h2>自动派发规则</h2>
            <p className="section-description">仅对已授权且全部匹配的事项生效。其他事项在待办中确认。</p>
            {!rules.length && <div className="rules-empty"><b>暂未配置自动派发</b><p>主控会先准备，交办后按当前事项跟进；这里的规则只用于已有特殊执行场景。</p></div>}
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
