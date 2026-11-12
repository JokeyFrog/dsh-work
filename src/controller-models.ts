import type { Assistant, ControllerWork, WorkProject } from "./types.js";

// Keep workspace identity and paths shared; model choices belong to each work lane.
export function controllerAssistant(project: WorkProject, work: ControllerWork): Assistant {
  const model = project.controller?.workModels?.[work];
  return model ? { ...project.assistant, ...model, reasoningEffort: model.reasoningEffort } : project.assistant;
}
