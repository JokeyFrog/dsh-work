import { useState } from "react";
import { BookOpen } from "lucide-react";
import { GameLibrary } from "./game-library.js";
import { useStudioRead, type GameProjectData, type StudioModel } from "./game-studio-data.js";
import { BindLocalProjectModal, StudioHeader, useStudioProjects, type StudioSection } from "./studio-shared.js";
import "./game-studio.css";

function ProjectLibrary({
  id, model, onTodos, onController, onReloadProjects,
}: {
  id: string;
  model: StudioModel;
  onTodos: () => void;
  onController: () => void;
  onReloadProjects: () => void;
}) {
  const route = "game-library/projects/" + encodeURIComponent(id);
  const detail = useStudioRead<GameProjectData>(route);
  return <>
    {detail.loading && <p role="status" className="studio-note">正在读取项目资料…</p>}
    {detail.error && <div className="studio-warning" role="alert">
      <strong>无法读取这个项目的资料</strong>
      <p>{detail.error}</p>
      <div className="studio-buttons">
        <button onClick={() => void detail.refresh()}>重试读取</button>
        <button onClick={onReloadProjects}>刷新项目列表</button>
      </div>
    </div>}
    {detail.value && detail.value.projectId === id && <GameLibrary
      data={detail.value}
      route={route}
      model={model}
      disabled={detail.loading || !!detail.error}
      onData={detail.replace}
      onRefresh={() => void detail.refresh()}
      onTodos={onTodos}
      onController={onController}
    />}
  </>;
}

export function GameResearchPage({
  projectId,
  onSelectProject,
  onNavigate,
  onOpenController,
}: {
  projectId?: string;
  onSelectProject: (id: string | undefined) => void;
  onNavigate: (view: StudioSection, projectId?: string) => void;
  onOpenController: () => void;
}) {
  const { query, rows, project, select } = useStudioProjects(projectId, onSelectProject);
  const [binding, setBinding] = useState(false);

  return <div className="game-studio">
    <StudioHeader
      section="research"
      title="灵感素材"
      subtitle="收集案例、素材与动态，由主控 AI 拆解为可验证的开发待办"
      rows={rows}
      project={project}
      loading={query.loading}
      onSelectProject={select}
      onRefreshProjects={() => void query.refresh()}
      onBindProject={() => setBinding(true)}
      onNavigate={onNavigate}
      onOpenController={onOpenController}
    />

    {query.loading && <p role="status" className="studio-note">正在读取本地项目…</p>}
    {query.error && <div className="studio-warning" role="alert">
      <strong>无法读取本地项目列表</strong>
      <p>{query.error}</p>
      <button onClick={() => void query.refresh()}>重试读取</button>
    </div>}

    {!query.error && project && query.value ? (
      <ProjectLibrary
        key={project.id}
        id={project.id}
        model={query.value.model}
        onTodos={() => onNavigate("todos", project.id)}
        onController={() => onNavigate("controller")}
        onReloadProjects={() => void query.refresh()}
      />
    ) : !query.loading && !query.error && (
      <section className="studio-welcome">
        <BookOpen size={28} aria-hidden="true" />
        <h2>{projectId && !project ? "原项目已不可用" : rows.length ? "先选择一个本地项目" : "从绑定本地项目开始"}</h2>
        <p>{projectId && !project
          ? "项目可能已移除，或不是可用的本地业务项目。请从上方重新选择项目，或绑定本地项目。"
          : rows.length
            ? "从右上方选择项目，记录该项目的案例、素材、新闻并交给主控分析。"
            : "先绑定一个本地游戏目录，即可开始沉淀参考资料并生成协作待办；也可先去游戏工坊试玩内置样例。"}</p>
        <div className="studio-buttons">
          <button className="primary" onClick={() => setBinding(true)}>绑定本地项目</button>
          <button onClick={() => onNavigate("studio", project?.id)}>前往游戏工坊</button>
        </div>
      </section>
    )}

    {binding && <BindLocalProjectModal
      onClose={() => setBinding(false)}
      onComplete={async newId => {
        onSelectProject(newId);
        setBinding(false);
        await query.refresh();
      }}
    />}
  </div>;
}
