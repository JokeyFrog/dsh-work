import { Cloud, Monitor, MessagesSquare, SlidersHorizontal, Play, Square } from "lucide-react";
import { ControllerMemory, HabitText } from "./controller-memory.js";
import { newRequestId } from "./request-id.js";
import { controllerConcurrency, MAX_CONTROLLER_CONCURRENCY } from "../src/controller-concurrency.js";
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
    <p className="section-description">共 {total} 段</p>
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
  const baseModel = c?.pendingConfiguration ?? p?.assistant ?? (first && { provider: first.provider, model: first.id });
  const messageModel = useModelChoice(catalog.models, settings?.workModels?.messages ?? baseModel, "消息整理模型", "消息整理思考等级");
  const reviewModel = useModelChoice(catalog.models, settings?.workModels?.review ?? baseModel, "事项回顾模型", "事项回顾思考等级");
  const replyModel = useModelChoice(catalog.models, settings?.workModels?.replies ?? baseModel, "推荐回复模型", "推荐回复思考等级");
  const ready = messageModel.selection && reviewModel.selection && replyModel.selection;
  const [enabled, setEnabled] = useState(settings?.enabled ?? true),
    [interval, setInterval] = useState(settings?.intervalSeconds ?? 60);
  const [messageConcurrency, setMessageConcurrency] = useState(controllerConcurrency(settings?.messageConcurrency));
  const [reviewConcurrency, setReviewConcurrency] = useState(controllerConcurrency(settings?.reviewConcurrency));
  const [maxWorkers, setMaxWorkers] = useState(settings?.maxWorkers ?? 3);
  const [replyConcurrency, setReplyConcurrency] = useState(controllerConcurrency(settings?.replyConcurrency));
  const [autoReplyEnabled, setAutoReplyEnabled] = useState(settings?.autoReplyEnabled === true);
  const [preferences, setPreferences] = useState(settings?.preferences ?? ""),
    [rules, setRules] = useState<DispatchRule[]>(settings?.rules ?? []);
  useEffect(()=>{setPreferences(settings?.preferences ?? "");},[settings?.preferences]);
  const [saving, setSaving] = useState(false), [saved, setSaved] = useState(false);
  const [section, setSection] = useState("消息整理");
  const [draft, setDraft] = useState<DispatchRule>();
  const memories = c?.memories.filter(m => (!m.status || m.status === "active") && (!m.expiresAt || m.expiresAt > Date.now())) ?? [];
  const targets = s.projects.filter((x) => !x.controller);
  const [showMemory, setShowMemory] = useState(false);
  const [acting, setActing] = useState(false);
  const cloud = s.handoff;
  const running = cloud?.phase === "running";
  const transitioning = cloud && ["waiting", "restoring", "stopping"].includes(cloud.phase);
  const phaseLabel = cloud && {
    standby: cloud.otherActive ? "其他终端持有主控权" : "本机主控已停止",
    waiting: "等待其他终端交接", restoring: "正在恢复云端记忆",
    running: "本机持有主控权", stopping: "正在保存并停止主控",
  }[cloud.phase];
  const scheduler = s.paused ? "工作台已暂停" : c?.phase === "running" ? "正在整理" :
    c?.phase === "error" ? c.enabled ? "等待自动重试" : "整理未完成" :
    !c ? "待配置" : c.enabled ? "定时整理已启用" : "定时整理已关闭";
  const control = () => run(async () => {
    setActing(true);
    try { await api(running ? "controller/stop" : "controller/start", {}); }
    finally { setActing(false); }
  });
  const invalidField = [
    { name: "整理间隔", value: interval, min: 30, max: 3600, section: "消息整理" },
    { name: "消息处理并行上限", value: messageConcurrency, min: 1, max: MAX_CONTROLLER_CONCURRENCY, section: "消息整理" },
    { name: "待办复核并行上限", value: reviewConcurrency, min: 1, max: MAX_CONTROLLER_CONCURRENCY, section: "事项回顾" },
    { name: "推荐回复并发数", value: replyConcurrency, min: 1, max: MAX_CONTROLLER_CONCURRENCY, section: "推荐回复" },
    { name: "任务执行并行上限", value: maxWorkers, min: 1, max: 10, section: "通用设置" },
  ].find(f => !Number.isInteger(f.value) || f.value < f.min || f.value > f.max);
  const save = () =>
    run(async () => {
      if (!ready) throw new Error("请为三类工作选择可用模型");
      setSaving(true); setSaved(false);
      try {
        await api("controller/configure", {
          ...messageModel.selection,
          workModels: { messages: messageModel.selection, review: reviewModel.selection, replies: replyModel.selection },
          enabled,
          autoReplyEnabled,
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
      {cloud && <section className="controller-overview" aria-label="跨终端主控">
        <div className="controller-overview-item">
          <div className="controller-fact">
            <Monitor size={17} aria-hidden="true"/><div><h2>主控运行</h2>
              <strong role="status" className="controller-phase" data-phase={cloud.phase}>{phaseLabel}</strong>
            </div>
          </div>
          <div className="controller-commands">
            <button className={running ? "" : "primary"} disabled={acting || !p || s.paused && !running || transitioning}
              onClick={control}>{running ? <Square size={13}/> : <Play size={14}/>}
              {running ? "停止本机主控" : transitioning ? phaseLabel : cloud.otherActive ? "接管到本机" : "在本机启动主控"}</button>
            {p?.chatSessionId && running && <button onClick={() => window.parent.postMessage({type:"amr-test-work/open-controller"},window.location.origin)}><MessagesSquare size={15}/>打开主控对话</button>}
          </div>
        </div>
        <div className="controller-overview-item">
          <div className="controller-fact"><Cloud size={17}/><div><h2>云端记忆</h2>
            <strong>{cloud.revision ? "云端版本 " + cloud.revision.toLocaleString("zh-CN") : "暂无已确认版本"}</strong></div></div>
          <button aria-haspopup="dialog" onClick={() => setShowMemory(true)}>查看云端记忆</button>
        </div>
        {cloud.otherActive && cloud.phase === "standby" && <p className="controller-note">接管后，其他终端的主控将停止。</p>}
        {(!p || s.paused) && !running && <p className="controller-note">{!p ? "保存主控配置后可启动。" : "工作台已暂停，恢复后可启动主控。"}</p>}
        {cloud.message && <p className="controller-note" role="status">{cloud.message}</p>}
      </section>}
      {showMemory && cloud && <ControllerMemory s={s} onClose={() => setShowMemory(false)}/>}
      <div className="controller-settings-heading">
        <h2>主控配置</h2>
        <div className="controller-commands">
          {!cloud && p?.chatSessionId && <button onClick={() => window.parent.postMessage({type:"amr-test-work/open-controller"},window.location.origin)}>打开主控对话</button>}
          {p && <button onClick={onChannelSettings}><SlidersHorizontal size={15}/>通道设置</button>}
          <button className="primary" disabled={!ready || saving || !!invalidField || !!draft} onClick={save}>{saving ? "正在保存…" : "保存配置"}</button>
        </div>
      </div>
      {(saved || c?.pendingConfiguration) && <p className="section-description" role="status">
        {c?.pendingConfiguration ? "已保存，主动答复开关立即生效，其他配置下次任务生效" : "配置已保存"}
      </p>}
      {invalidField && <p className="inline-error" role="alert">{invalidField.section}的{invalidField.name}须为 {invalidField.min} 至 {invalidField.max} 的整数。</p>}
      {draft && <p className="section-description">先将编辑中的派发规则加入配置，或取消编辑。</p>}
      {c?.error && <p className="inline-error" role="alert">{c.error}</p>}
      {c?.noticeError && <p className="section-description">通知未送达：{c.noticeError}</p>}
      <div className="project-preferences controller-settings" onChange={() => setSaved(false)}>
        <nav className="project-preference-nav" aria-label="主控配置分类">
          {["消息整理", "事项回顾", "推荐回复", "通用设置", "派发规则"].map(name=><button key={name}
            aria-current={section === name ? "page" : undefined} onClick={()=>setSection(name)}>{name}</button>)}
        </nav>
        <div className="project-preference-panel">
        {section === "消息整理" && <section className="project-preference-group" aria-label="消息整理">
          <div className="controller-config-group"><h2>模型配置</h2>{messageModel.fields}</div>
          <div className="controller-config-group"><div className="schedule-heading"><h2>工作配置</h2><small className="schedule-state">{scheduler}</small></div>
            <label>整理间隔（秒）<input type="number" min={30} max={3600} value={interval} onChange={e=>setInterval(Number(e.target.value))}/></label>
            <label>消息处理并行上限<input type="number" min={1} max={MAX_CONTROLLER_CONCURRENCY} value={messageConcurrency} onChange={e=>setMessageConcurrency(Number(e.target.value))}/></label>
            <label className="check-label controller-toggle">定时整理所有新消息<input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/></label>
          </div>
        </section>}
        {section === "事项回顾" && <section className="project-preference-group" aria-label="事项回顾">
          <div className="controller-config-group"><h2>模型配置</h2>{reviewModel.fields}</div>
          <div className="controller-config-group"><h2>工作配置</h2>
            <label>待办复核并行上限<input type="number" min={1} max={MAX_CONTROLLER_CONCURRENCY} value={reviewConcurrency} onChange={e=>setReviewConcurrency(Number(e.target.value))}/></label>
          </div>
        </section>}
        {section === "推荐回复" && <section className="project-preference-group" aria-label="推荐回复">
          <div className="controller-config-group"><h2>模型配置</h2>{replyModel.fields}</div>
          <div className="controller-config-group"><h2>工作配置</h2>
            <label>推荐回复并发数<input type="number" min={1} max={MAX_CONTROLLER_CONCURRENCY} value={replyConcurrency} onChange={e=>setReplyConcurrency(Number(e.target.value))}/></label>
          </div>
        </section>}
        {section === "通用设置" && <section className="project-preference-group" aria-label="通用设置">
            <h2>通用设置</h2>
            <label className="check-label controller-toggle">主动答复<input type="checkbox" checked={autoReplyEnabled} onChange={e=>setAutoReplyEnabled(e.target.checked)} aria-describedby="controller-auto-reply-description"/></label>
            <p id="controller-auto-reply-description" className="section-description">默认关闭。关闭后，澄清、即时答复、进展和结果反馈均生成推荐答复，由你确认发送。保存后立即生效。</p>
            <label>任务执行并行上限<input type="number" min={1} max={10} value={maxWorkers} onChange={e=>setMaxWorkers(Number(e.target.value))}/></label>
            <label>
              我的工作习惯
              <textarea
                rows={4}
                disabled={!!cloud && cloud.revision>0 && cloud.phase!=="running"}
                value={preferences}
                onChange={(e) => setPreferences(e.target.value)}
                placeholder="常用项目、处理顺序、汇报习惯"
              />
            </label>
            {cloud && cloud.revision > 0 && !running && <p className="section-description">接管到本机后可修改工作习惯。</p>}
            <details>
              <summary>已记住的习惯（{memories.length}）</summary>
              {memories.map((m, i) => <div className="controller-habit" key={m.id ?? i} title={m.messageIds.join(", ")}><HabitText text={m.fact}/></div>)}
              <details><summary>记忆变更与来源</summary>
                {c?.memories.map((m,i) => <p key={m.id ?? i} style={{overflowWrap:"anywhere"}}>
                  {m.fact} · {m.status === "superseded" ? "已替代" : m.status === "forgotten" ? "已停用" : m.expiresAt && m.expiresAt <= Date.now() ? "已过期" : "有效"}
                  <br/><small>来源：{m.messageIds.join("、")} {m.replacedBy ? `· 后续记录：${m.replacedBy}` : ""}</small>
                </p>)}
              </details>
            </details>
            {c?.context?.maintenanceError && <p className="inline-error">续接待重试：{c.context.maintenanceError}</p>}
            {!!s.controllerHistoryCount && p && <HistorySegments owner={s.account!.username} projectId={p.id} activeSessionId={p.chatSessionId} total={s.controllerHistoryCount} checkpoint={c?.context?.checkpoint}/>}
          </section>}
          {section === "派发规则" && <section className="project-preference-group" aria-label="派发规则">
            <h2>自动派发规则</h2>
            {!rules.length && <div className="rules-empty"><span>暂无规则</span></div>}
            {rules.map((r) => (
              <div className="linked-chat" key={r.id}>
                <div className="rule-identity"><strong>{r.name}</strong><small>{targets.find(p => p.id === r.targetProjectId)?.name ?? "目标项目不可用"} · {r.enabled ? "启用" : "停用"}</small></div>
                <button onClick={() => setDraft(structuredClone(r))}>
                  编辑
                </button>
                <button
                  onClick={() => { setRules(rules.filter(x => x.id !== r.id)); setSaved(false); }}
                >
                  移除
                </button>
              </div>
            ))}
            <button
              onClick={() =>
                setDraft({
                  id: newRequestId(),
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
                  setSaved(false);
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
          </section>}
        </div>
      </div>
    </div>
  );
}
