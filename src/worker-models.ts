import type {Harness} from "./harness-options.js";
import type {State, Host, WorkProject} from "./types.js";

export type ModelIssue = {projectId:string; provider:string; model:string; reason:string; count:number};
type Check = {key:string; until:number; reason?:string; pending?:Promise<void>; ids:Set<string>};

function keyFor(state:State, project:WorkProject) {
  const {provider,model,reasoningEffort} = project.assistant;
  return JSON.stringify([state.account?.username,project.id,project.target,provider,model,reasoningEffort,project.harness]);
}

// Local availability is deliberately separate from durable task evidence and model selection.
export class WorkerModels {
  private checks = new WeakMap<WorkProject,Map<Harness,Check>>();
  async ready(host:Host, state:State, project:WorkProject, harness:Harness, ids:string[], signal:AbortSignal) {
    if (!host.checkWorkerModel) return true;
    signal.throwIfAborted();
    const key = keyFor(state,project);
    let routes = this.checks.get(project);
    if (!routes) this.checks.set(project,routes=new Map());
    let entry = routes.get(harness);
    if (!entry || entry.key !== key || !entry.pending && entry.until <= Date.now()) {
      const check:Check = {key,until:0, ids:entry?.key===key && entry.reason ? entry.ids : new Set()};
      entry = check;
      routes.set(harness,check);
      const deadline = AbortSignal.any([signal,AbortSignal.timeout(10000)]);
      const model = host.checkWorkerModel({...project.assistant},harness,deadline);
      // Some DSH adapters finish resolving after their signal has been cancelled.
      let abort!: () => void;
      const timeout = new Promise<never>((_, reject) => {
        abort = () => reject(deadline.reason);
        deadline.addEventListener("abort", abort, {once:true});
        if (deadline.aborted) abort();
      });
      check.pending = Promise.race([model,timeout])
        .then(reason=>{check.reason=reason;})
        .catch(()=>{check.reason="暂时无法核对模型，稍后自动重试";})
        .finally(()=>{
          deadline.removeEventListener("abort", abort);
          check.until = signal.aborted ? 0 : Date.now() + (check.reason ? 30000 : 5000);
          check.pending = undefined;
          if (!check.reason) check.ids.clear();
        });
    }
    await entry.pending;
    signal.throwIfAborted();
    if (entry.key !== keyFor(state,project) || routes.get(harness) !== entry) return false;
    if (entry.reason) for (const id of ids) entry.ids.add(id);
    return !entry.reason;
  }

  issues(state: State): ModelIssue[] {
    const result: ModelIssue[] = [];
    for (const project of state.projects) {
      const entry = this.checks.get(project)?.get(project.harness ?? "dsh");
      if (!entry?.reason || entry.key !== keyFor(state, project) || Date.now() > entry.until + 60_000) continue;
      const count = state.todos.filter(t => entry.ids.has(t.id) && t.state === "pending" && !t.consolidatedInto &&
        (!t.projectId || t.projectId === project.id || t.controllerId === t.projectId)).length;
      if (count) result.push({projectId: project.id, provider: project.assistant.provider, model: project.assistant.model, reason: entry.reason, count});
    }
    return result;
  }
}
