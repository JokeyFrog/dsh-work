import { codexRequestHandler, UnsupportedCodexRequest } from "./codex-client-request.js";
import type { CurrentTimeReadResponse } from "./codex-protocol.generated.js";
import { Ajv } from "ajv";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Ajv2019 } from "ajv/dist/2019.js";
import addFormats from "ajv-formats";
import { codexQuestionId } from "./codex-question.js";

function singleChoice(answers: {id:string;selected:string[]}[], id: string, labels: string[]) {
  const matching=answers.filter(answer=>answer.id===id);
  const selected=matching.length===1 && Array.isArray(matching[0]!.selected) ? matching[0]!.selected : [];
  return selected.length===1 && labels.includes(selected[0]!) ? selected[0] : undefined;
}

/** Present Codex-owned decisions through DSH; do not replace Codex permission policy. */
export async function codexInteraction(agent: any, method: string, params: any, signal: AbortSignal) {
  signal.throwIfAborted();
  if (codexRequestHandler(method) === "clock")
    return { currentTimeAt: Math.floor(Date.now() / 1000) } satisfies CurrentTimeReadResponse;
  if (method === "mcpServer/elicitation/request" && !["form", "openai/form", "openaiForm", "url"].includes(params.mode))
    throw new UnsupportedCodexRequest(params.mode === "openai/userVerification"
      ? "此 MCP 操作需要在已绑定的设备上验证身份。当前 DSH 客户端无法提供设备签名。"
      : "当前 DSH 客户端无法处理此 MCP 交互类型。");
  const ctx = agent.ctx;
  const questions = typeof ctx?.get === "function" ? ctx.get("userQuestions") : ctx?.userQuestions;
  if (typeof questions?.ask !== "function") throw Object.assign(Error("当前 DSH 缺少原生交互服务"), {code:"NO_PROVIDER"});
  const ask = async (items: any[]) => {
    signal.throwIfAborted();
    const result = await questions.ask({ agent, questions: items, signal });
    signal.throwIfAborted();
    return result.answers as { id: string; selected: string[]; custom?: string }[];
  };
  if (method === "item/tool/requestUserInput") {
    const answers = await ask(params.questions.map((q: any) => ({
      id: codexQuestionId(q), ...(q.header != null ? { header: q.header } : {}), question: q.question,
      ...(q.options ? { options: q.options.map((o: any) => ({ label: o.label, ...(o.description != null ? { description: o.description } : {}) })) } : {}),
    })));
    if (new Set(answers.map(a => a.id)).size !== answers.length || answers.length !== params.questions.length)
      throw Error("Codex 问题与回答数量不一致");
    return { answers: Object.fromEntries(answers.map(a => {
      const question = params.questions.find((q: any) => codexQuestionId(q) === a.id);
      if (!question || !Array.isArray(a.selected) || a.selected.some(label => !question.options?.some((o: any) => o.label === label)) ||
          question.options?.length && question.isOther !== true && a.custom) throw Error("Codex 回答不符合允许的选项");
      return [question.id, { answers: [...a.selected, ...(a.custom ? [a.custom] : [])] }];
    })) };
  }
  if (["item/commandExecution/requestApproval", "item/fileChange/requestApproval"].includes(method)) {
    const decisions: unknown[] = params.availableDecisions ?? ["accept", "acceptForSession", "decline", "cancel"];
    const labels: Record<string, string> = { accept: "允许一次", acceptForSession: "本会话允许", decline: "拒绝此次操作", cancel: "拒绝并结束本轮" };
    const options = decisions.map((value, index) => typeof value === "string"
      ? { label: labels[value] ?? value }
      : { label: "应用规则 " + (index + 1), description: JSON.stringify(value) });
    const answers = await ask([{ id: "decision", question: params.reason ?? "Codex 请求批准以下操作", detail: JSON.stringify({command:params.command,cwd:params.cwd,grantRoot:params.grantRoot,networkApprovalContext:params.networkApprovalContext,additionalPermissions:params.additionalPermissions},null,2), options }]);
    const selected = singleChoice(answers,"decision",options.map(option=>option.label));
    const index = options.findIndex(o => o.label === selected);
    return { decision: index >= 0 ? decisions[index] : "cancel" };
  }
  if (method === "item/permissions/requestApproval") {
    const answers=await ask([{id:"permissions",question:params.reason??"Codex 请求额外权限",detail:JSON.stringify({cwd:params.cwd,permissions:params.permissions},null,2),options:[{label:"允许本轮"},{label:"本会话允许"},{label:"拒绝"}]}]);
    const choice=singleChoice(answers,"permissions",["允许本轮","本会话允许","拒绝"]);
    return {permissions:choice==="允许本轮"||choice==="本会话允许"?params.permissions:{},scope:choice==="本会话允许"?"session":"turn"};
  }
  if (method === "mcpServer/elicitation/request") {
    if (params.mode === "form" && params._meta?.codex_approval_kind === "mcp_tool_call") {
      const scopes: Record<string,string>={"本会话允许":"session","始终允许":"always"};
      const options=[{label:"允许一次"},...Object.entries(scopes).filter(([,scope])=>params._meta.persist?.includes(scope)).map(([label])=>({label})),{label:"拒绝"}];
      const answers = await ask([{id:"mcp-approval",question:params.message,detail:JSON.stringify({description:params._meta.tool_description,arguments:params._meta.tool_params},null,2),options}]);
      const selected=singleChoice(answers,"mcp-approval",options.map(option=>option.label));
      return {action:selected==="允许一次"||selected&&scopes[selected]?"accept":"decline",content:{},...(selected&&scopes[selected]?{_meta:{persist:scopes[selected]}}:{})};
    }
    if (params.mode === "url") {
      const answers = await ask([{ id: "elicitation", question: params.message ?? "请完成 MCP 服务的授权", detail: params.url, options: [{ label: "已完成" }, { label: "拒绝" }] }]);
      return { action: singleChoice(answers,"elicitation",["已完成","拒绝"]) === "已完成" ? "accept" : "decline", content: null };
    }
    const schema = params.requestedSchema;
    const fields = Object.entries(schema?.properties ?? {});
    if (schema !== undefined) return mcpForm(ask,params,fields);
    throw Error("MCP 表单缺少 requestedSchema");
  }
  throw Error("缺少 Codex 问答处理器");
}

/** Preserve the typed values in the CLI's MCP elicitation schema. */
async function mcpForm(ask: (items:any[])=>Promise<{id:string;selected:string[];custom?:string}[]>, params:any, fields:[string,unknown][]) {
  const schema=params.requestedSchema;
  // Compile the original schema; flattening it would discard combinators and nested constraints.
  const dialect=schema?.$schema??"https://json-schema.org/draft/2020-12/schema";
  const Constructor=dialect.includes("draft-07")?Ajv:dialect.includes("2019-09")?Ajv2019:Ajv2020;
  const validator=new Constructor({strict:false,strictSchema:true,allErrors:true,validateFormats:true});
  validator.addKeyword("enumNames");
  (addFormats as unknown as (ajv: Ajv) => void)(validator);
  const validate=validator.compile(schema);
  // The native openai/form mode permits arbitrary schemas, including properties
  // outside `properties`. Keep a complete JSON answer rather than guessing its fields.
  const structured=["openai/form","openaiForm"].includes(params.mode) || !fields.length || ["allOf","anyOf","oneOf","$ref","if","dependentSchemas"].some(key=>key in schema);
  const choices=(field:any):{label:string;value:unknown}[] => {
    if(field.type==="boolean")return [{label:"是",value:true},{label:"否",value:false}];
    const source=field.type==="array"?field.items:field;
    const options=source?.oneOf??source?.anyOf;
    if(options)return options.map((option:any)=>({label:option.title?`${option.title} (${option.const})`:String(option.const),value:option.const}));
    return (source?.enum??[]).map((value:unknown,index:number)=>({label:source.enumNames?.[index]?`${source.enumNames[index]} (${value})`:String(value),value}));
  };
  let error="";
  for (;;) {
    const answers=await ask(structured ? [{id:"elicitation",question:params.message??"请填写 JSON",detail:[JSON.stringify(schema,null,2),error].filter(Boolean).join("\n")}] : fields.map(([id,raw],index)=>{
      const field=raw as any,options=choices(field);
      return {id,question:field.title??id,detail:[index===0?params.message:undefined,field.description,error].filter(Boolean).join("\n"),...(field.type==="array"?{multiSelect:true}:{}),...(options.length?{options:options.map(({label})=>({label}))}:{})};
    }));
    try {
      const content:Record<string,unknown>=structured?JSON.parse(answers.find(a=>a.id==="elicitation")?.custom??""):{};
      for(const [id,raw]of structured?[]:fields){
        const field=raw as any,answer=answers.find(a=>a.id===id),options=choices(field);
        const selected=(answer?.selected??[]).map(label=>options.find(option=>option.label===label)?.value);
        const custom=answer?.custom;
        if(field.type==="array") {
          const extra=custom===undefined||custom===""?[]:JSON.parse(custom);
          if(!Array.isArray(extra))throw Error(`${id}: 请输入 JSON 数组`);
          if(selected.length||extra.length||custom!==undefined)content[id]=[...selected,...extra];
          else if(field.default!==undefined&&field.default!==null)content[id]=field.default;
          else if(schema.required?.includes(id))content[id]=[];
        } else if(custom!==undefined) content[id]=field.type==="number"||field.type==="integer"?custom.trim()===""?undefined:Number(custom):field.type==="boolean"||field.type==="object"||field.type==="null"||!field.type||Array.isArray(field.type)?JSON.parse(custom):custom;
        else if(selected.length)content[id]=selected[0];
        if(content[id]===undefined&&field.default!==undefined&&field.default!==null)content[id]=field.default;
      }
      if(validate(content))return {action:"accept",content};
      error=validator.errorsText(validate.errors);
    } catch(cause) { error=cause instanceof Error?cause.message:"MCP 表单格式无效"; }
    await new Promise<void>(resolve=>setTimeout(resolve,0));
  }
}
