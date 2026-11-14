/** Present Codex-owned decisions through DSH; do not replace Codex permission policy. */
export async function codexInteraction(agent: any, method: string, params: any, signal: AbortSignal) {
  const questions = agent.ctx.userQuestions;
  if (!questions) throw Error("当前 DSH 缺少原生交互服务");
  const ask = async (items: any[]) => {
    const result = await questions.ask({ agent, questions: items, signal });
    return result.answers as { id: string; selected: string[]; custom?: string }[];
  };
  if (method === "item/tool/requestUserInput" || method === "tool/requestUserInput") {
    const answers = await ask(params.questions.map((q: any) => ({
      id: q.id, header: q.header, question: q.question,
      ...(q.options ? { options: q.options.map((o: any) => ({ label: o.label, description: o.description })) } : {}),
    })));
    return { answers: Object.fromEntries(answers.map(a => [a.id, { answers: [...a.selected, ...(a.custom ? [a.custom] : [])] }])) };
  }
  if (["item/commandExecution/requestApproval", "item/fileChange/requestApproval"].includes(method)) {
    const decisions: unknown[] = params.availableDecisions ?? ["accept", "acceptForSession", "decline", "cancel"];
    const labels: Record<string, string> = { accept: "允许一次", acceptForSession: "本会话允许", decline: "拒绝此次操作", cancel: "拒绝并结束本轮" };
    const options = decisions.map((value, index) => ({ label: typeof value === "string" ? labels[value] ?? value : "应用规则 " + (index + 1), description: typeof value === "string" ? undefined : JSON.stringify(value) }));
    const answers = await ask([{ id: "decision", question: params.reason ?? "Codex 请求批准以下操作", detail: [params.command, params.cwd, params.grantRoot].filter(Boolean).join("\n"), options }]);
    const selected = answers.find(a => a.id === "decision")?.selected[0];
    const index = options.findIndex(o => o.label === selected);
    return { decision: index >= 0 ? decisions[index] : "cancel" };
  }
  if (method === "item/permissions/requestApproval") {
    const answers=await ask([{id:"permissions",question:params.reason??"Codex 请求额外权限",detail:JSON.stringify({cwd:params.cwd,permissions:params.permissions},null,2),options:[{label:"允许本轮"},{label:"本会话允许"},{label:"拒绝"}]}]);
    const choice=answers[0]?.selected[0];
    return {permissions:choice==="允许本轮"||choice==="本会话允许"?params.permissions:{},scope:choice==="本会话允许"?"session":"turn"};
  }
  if (method === "mcpServer/elicitation/request") {
    if (params._meta?.codex_approval_kind === "mcp_tool_call") {
      const scopes: Record<string,string>={"本会话允许":"session","始终允许":"always"};
      const options=[{label:"允许一次"},...Object.entries(scopes).filter(([,scope])=>params._meta.persist?.includes(scope)).map(([label])=>({label})),{label:"拒绝"}];
      const answers = await ask([{id:"mcp-approval",question:params.message,detail:JSON.stringify({description:params._meta.tool_description,arguments:params._meta.tool_params},null,2),options}]);
      const selected=answers[0]?.selected[0];
      return {action:selected==="允许一次"||selected&&scopes[selected]?"accept":"decline",content:{},...(selected&&scopes[selected]?{_meta:{persist:scopes[selected]}}:{})};
    }
    if (params.mode === "url") {
      const answers = await ask([{ id: "elicitation", question: params.message ?? "请完成 MCP 服务的授权", detail: params.url, options: [{ label: "已完成" }, { label: "拒绝" }] }]);
      return { action: answers[0]?.selected.includes("已完成") ? "accept" : "decline", content: null };
    }
    const schema = params.requestedSchema;
    const fields = Object.entries(schema?.properties ?? {});
    if (fields.length) {
      const answers = await ask(fields.map(([id, raw]) => {
        const field = raw as any;
        return { id, question: field.title ?? id, detail: field.description, ...(field.enum ? { options: field.enum.map((value: unknown) => ({ label: String(value) })) } : {}) };
      }));
      const content: Record<string, unknown> = {};
      for (const [id, raw] of fields) {
        const field = raw as any, answer = answers.find(a => a.id === id);
        const value = answer?.custom ?? answer?.selected[0];
        if (value === undefined) continue;
        content[id] = field.type === "number" || field.type === "integer" ? Number(value) : field.type === "boolean" ? value === "true" : value;
      }
      return { action: "accept", content };
    }
    const answers = await ask([{id:"elicitation",question:params.message??"MCP 服务请求确认",options:[{label:"确认"},{label:"拒绝"}]}]);
    return {action:answers[0]?.selected.includes("确认")?"accept":"decline",content:{}};
  }
  // Keep new/structured CLI requests usable without guessing their response protocol.
  const answers = await ask([{ id: "response", question: "Codex 需要结构化确认，请填写响应 JSON", detail: JSON.stringify({ method, request: params }, null, 2) }]);
  const raw = answers.find(a => a.id === "response")?.custom;
  if (!raw) throw Error("Codex 交互已取消");
  return JSON.parse(raw);
}
