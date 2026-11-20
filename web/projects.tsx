import { newRequestId } from "./request-id.js";
import { ProjectMemory } from "./todo-progression.js";
import { useModelChoice } from "./model-choice.js";
import { useEffect, useState } from "react";
import { FolderOpen, Cloud, SlidersHorizontal, BookOpen } from "lucide-react";
import type { WorkProject, Target, Harness } from "../src/types.js";
import type { CloudCatalog } from "../src/cloud.js";
import { api, type Snapshot, type Catalog, type RunAction } from "./ui.js";

const projectSections = [
  { label: "常规", Icon: SlidersHorizontal },
  { label: "项目记忆", Icon: BookOpen },
] as const;

function HarnessChoice({ value, onChange }: { value: Harness; onChange: (value: Harness) => void }) {
  return <label>执行底座
    <select aria-label="执行底座" value={value} onChange={e => onChange(e.target.value as Harness)}>
      <option value="dsh">DSH（默认）</option>
      <option value="codex">Codex CLI</option>
    </select>
  </label>;
}

const executionModels = (catalog: Catalog, harness: Harness) => harness === "codex"
  ? catalog.models.filter(model => model.harnesses?.includes("codex")) : catalog.models;

export function ProjectSettings({ p, catalog, run }: {
  p: WorkProject;
  catalog: Catalog;
  run: RunAction;
}) {
  const [section, setSection] = useState<(typeof projectSections)[number]["label"]>("常规");
  const [harness, setHarness] = useState<Harness>(p.harness ?? "dsh");
  useEffect(() => setHarness(p.harness ?? "dsh"), [p.id, p.harness]);
  const models = executionModels(catalog, harness);
  const { fields, selection } = useModelChoice(models, p.assistant);
  const modelChanged = selection && (selection.provider !== p.assistant.provider ||
    selection.model !== p.assistant.model || selection.reasoningEffort !== p.assistant.reasoningEffort || harness !== (p.harness ?? "dsh"));
  return (
    <div className="project-preferences">
      <nav aria-label="项目设置分类" className="project-preference-nav">
        {projectSections.map(({ label, Icon }) => <button key={label}
          aria-current={section === label ? "page" : undefined} onClick={() => setSection(label)}>
          <Icon size={16} aria-hidden="true" />{label}
        </button>)}
      </nav>
      <div className="project-preference-panel">
        {section === "常规" && <>
          <section className="project-preference-group">
            <form onSubmit={e => {
              e.preventDefault();
              if (selection) run(async () => {
                await api("projects/assistant", { id: p.id, name: p.assistant.name, ...selection, harness });
              });
            }}>
              <header className="section-title">
                <h2>执行模型</h2>
                <button disabled={!modelChanged}>保存执行模型</button>
              </header>
              {p.target.kind === "local" && <HarnessChoice value={harness} onChange={setHarness} />}
              {harness === "codex" && <p className="muted">任务执行和项目工作对话使用 Codex CLI，复用 DSH 的 Responses 协议模型与凭据。</p>}
              {fields}
              {harness === "codex" && !models.length && <p role="status" className="inline-error">暂无 Responses 协议模型，请先在 DSH 模型设置中配置。</p>}
            </form>
          </section>
          <section className="project-preference-group">
            <h2>项目信息</h2>
            <dl className="project-facts">
              <dt>执行目标</dt>
              <dd>{p.target.name}{p.target.kind === "local" && <small className="target-path">{p.target.path}</small>}</dd>
            </dl>
          </section>
        </>}
        {section === "项目记忆" && <ProjectMemory project={p} run={run} />}
      </div>
    </div>
  );
}

export function ProjectBinding({ s, catalog, onClose, onComplete, localOnly = false }: {
  localOnly?: boolean;
  s: Snapshot;
  catalog: Catalog;
  onClose: () => void;
  onComplete: (id: string) => Promise<void>;
}) {
  const [id] = useState(() => newRequestId());
  const [kind, setKind] = useState<"local" | "cloud">("local");
  const [local, setLocal] = useState("");
  const [cloud, setCloud] = useState<CloudCatalog>();
  const [project, setProject] = useState("");
  const [agent, setAgent] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [created, setCreated] = useState(false);
  const [harness, setHarness] = useState<Harness>("dsh");
  const effectiveHarness = kind === "local" ? harness : "dsh";
  const models = executionModels(catalog, effectiveHarness);
  const { fields, selection } = useModelChoice(models, undefined, "项目执行模型");
  useEffect(() => {
    if (kind !== "cloud") return;
    let active = true;
    setError("");
    void api<CloudCatalog>("cloud/catalog")
      .then(next => { if (active) setCloud(next); })
      .catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [kind]);
  const localProject = catalog.projects.find(p => p.id === local);
  const cloudProject = cloud?.projects.find(p => p.id === project);
  const save = async () => {
    setSaving(true);
    setError("");
    try {
      if (!created) {
        let target: Target;
        const cloudAgent = cloud?.agents.find(a => a.id === agent);
        if (kind === "local" && localProject) {
          target = { kind: "local", workspaceId: localProject.id, path: localProject.path, name: localProject.name };
        } else if (kind === "cloud" && cloudProject && cloudAgent) {
          target = { kind: "cloud", projectId: cloudProject.id, agentId: cloudAgent.id, modelId: cloudAgent.modelId,
            name: cloudProject.name + " / " + cloudAgent.name };
        } else {
          throw new Error("请选择执行项目和功能 Agent");
        }
        if (!selection) throw new Error("请选择项目执行模型");
        await api("projects/create", { id, target, ...selection, harness: effectiveHarness });
        setCreated(true);
      }
      await onComplete(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "创建项目失败");
    } finally {
      setSaving(false);
    }
  };
  return (
    <form className="modal-body" onSubmit={e => { e.preventDefault(); void save(); }}>
      {error && <p role="alert" className="inline-error">{created ? "项目已创建，打开失败：" : ""}{error}</p>}
      <fieldset disabled={saving || created}>
        {!localOnly && <div className="segmented">
          <button type="button" className={kind === "local" ? "active" : ""} onClick={() => { setKind("local"); setError(""); }}>
            <FolderOpen size={14} aria-hidden="true" /> DSH 本地
          </button>
          <button type="button" className={kind === "cloud" ? "active" : ""} onClick={() => setKind("cloud")}>
            <Cloud size={14} aria-hidden="true" /> 云端 Agent
          </button>
        </div>}
        {kind === "local" ? <>
          <HarnessChoice value={harness} onChange={setHarness} />
          <label>已打开的项目
            <select required value={local} onChange={e => setLocal(e.target.value)}>
              <option value="">选择 DSH 中已打开的项目</option>
              {catalog.projects.filter(p => !s.projects.some(x => x.assistant.workspaceId === p.id)).map(p => (
                <option key={p.id} value={p.id}>{p.name} · {p.path}</option>
              ))}
            </select>
          </label>
        </> : <>
          <label>云端项目
            <select required value={project} onChange={e => setProject(e.target.value)}>
              <option value="">选择项目</option>
              {cloud?.projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label>功能 Agent
            <select required value={agent} onChange={e => setAgent(e.target.value)}>
              <option value="">选择功能 Agent</option>
              {cloud?.agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
        </>}
        {fields}
        {effectiveHarness === "codex" && <p className="muted">复用 DSH 的 Responses 协议模型与凭据，DSH 运行主机需安装 Codex CLI。</p>}
        {effectiveHarness === "codex" && !models.length && <p role="status" className="inline-error">暂无 Responses 协议模型，请先在 DSH 模型设置中配置。</p>}
      </fieldset>
      <div className="modal-actions">
        <button type="button" disabled={saving} onClick={onClose}>{created ? "关闭" : "取消"}</button>
        <button className="primary" disabled={saving}>{saving ? "正在处理…" : created ? "重试打开" : "创建项目"}</button>
      </div>
    </form>
  );
}
