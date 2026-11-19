import { z } from "zod";
import { draftSchema, policySchema } from "./validation.js";
import { communicationStyleSchema } from "./communication-style.js";
import { controllerMemoryQuerySchema } from "./controller-memory.js";
export const projectUnderstandingSchema = z.object({
  summary: z.string().trim().min(1).max(1000),
  responsibilities: z.array(z.string().trim().min(1).max(300)).max(12),
  keywords: z.array(z.string().trim().min(1).max(100)).max(20),
}).strict();
export const projectMatchSchema = z.object({
  projectId: z.uuid(), score: z.number().min(0).max(1),
  reason: z.string().trim().min(1).max(1000), messageIds: z.array(z.string()).min(1).max(10),
}).strict();
export const catalogSlotsSchema = z.object({
  reviews: z.array(z.object({
    todo: z.number().int().nonnegative(),
    matches: z.array(z.object({
      project: z.number().int().nonnegative(), score: projectMatchSchema.shape.score,
      reason: projectMatchSchema.shape.reason, sources: z.array(z.number().int().nonnegative()).min(1).max(6),
    }).strict()).max(10),
  }).strict()).min(1).max(8),
}).strict();
export const catalogReviewSchema = z.object({
  reviews: z.array(z.object({
    todoId: z.string().min(1),
    matches: z.array(projectMatchSchema).max(10),
  }).strict()).min(1).max(8),
}).strict();
export const dispatchRuleSchema = policySchema
  .omit({ autoReply: true, autoExecute: true })
  .extend({
    id: z.uuid(),
    targetProjectId: z.uuid(),
    allowTools: z.boolean(),
  });
export const contextRequestSchema = z.discriminatedUnion("kind", [
  controllerMemoryQuerySchema.extend({ kind: z.literal("memory") }),
  z.object({ kind: z.literal("around"), messageId: z.string().min(1), before: z.number().int().min(0).max(30), after: z.number().int().min(0).max(15) }).strict(),
  z.object({ kind: z.literal("search"), scope: z.enum(["messages", "todos", "projects", "rounds", "memories"]), query: z.string().trim().min(2).max(200), chatId: z.string().optional(), offset: z.number().int().min(0).max(100).optional() }).strict(),
  z.object({ kind: z.literal("todo"), id: z.string().min(1) }).strict(),
  z.object({ kind: z.literal("closureHistory"), id:z.string().min(1) }).strict(),
  z.object({ kind: z.literal("project"), id: z.string().min(1), offset:z.number().int().min(0).max(1000).optional() }).strict(),
  z.object({ kind:z.literal("projectEvidence"),projectId:z.string().min(1),evidenceId:z.string().min(1).max(1000),file:z.string().min(1).max(500).optional(),offset:z.number().int().min(0).max(100000).optional(),query:z.string().trim().min(1).max(80).optional() }).strict(),
  z.object({ kind:z.literal("run"),id:z.string().min(1) }).strict(),
  z.object({ kind: z.literal("mergeDiff"), projectId:z.string().min(1), candidateId:z.string().min(1).max(1000) }).strict(),
  z.object({ kind: z.literal("mergeHistory"), projectId:z.string().min(1), query:z.string().trim().min(1).max(200).optional(), offset:z.number().int().min(0).max(5000).multipleOf(50).optional() }).strict(),
]);
export type ContextRequest = z.infer<typeof contextRequestSchema>;
export const evidenceAspects = ["conversation", "history", "todos", "projects", "execution", "preferences", "attachments", "conflicts"] as const;
const evidenceCheckSchema = z.object({
  status: z.enum(["checked", "not_needed", "needs_clarification"]),
  reason: z.string().trim().min(1).max(500),
  sourceIds: z.array(z.string().min(1)).max(20).default([]),
}).strict();
export const evidenceCoverageSchema = z.object(Object.fromEntries(evidenceAspects.map(key => [key, evidenceCheckSchema])) as Record<typeof evidenceAspects[number], typeof evidenceCheckSchema>).strict();
const messageQuote = z.object({messageId: z.string().min(1), quote: z.string().trim().min(1).max(500)}).strict();
export const automaticReplySchema = z.object({
  purpose: z.literal("clarification").optional(),
  delivery: z.enum(["automatic", "draft"]).optional(),
  textOnly: z.boolean().optional(),
  deploymentEvidenceId: z.string().min(1).optional(),
  messageIds: z.array(z.string().min(1)).min(1).max(8), text: z.string().trim().min(1).max(2000),
  confidence: z.number().min(0).max(1),
  claims: z.array(z.object({text:z.string().min(1).max(500),sourceIds:z.array(z.string()).min(1).max(8)}).strict()).min(1).max(8),
}).strict();
export const replyVerificationSchema = z.object({
  clarificationOnly: z.boolean().optional(),
  clarificationAppropriate: z.boolean().optional(),
  confidence:z.number().min(0).max(1), supported:z.boolean(), lowRisk:z.boolean(),
  alreadyAnswered:z.boolean(), waitRequested:z.boolean(), recipientClear:z.boolean(), reason:z.string().min(1).max(1000),
}).strict();
export const ownerAttentionReviewSchema = z.object({
  needed: z.boolean(), withinScope: z.boolean(), questionsSupported: z.boolean(), reviewSupported:z.boolean(), reason: z.string().trim().min(1).max(1000),
}).strict();
export const followupSchema = z.object({
  kind:z.enum(["investigate","wait","execute","clarify","finish","implement"]),
  approvalId: z.string().min(1).optional(),
  implementationCriteria: z.array(z.string().trim().min(1).max(500)).min(1).max(12).optional(),
  projectEvidenceIds: z.array(z.string().min(1).max(180)).max(8).optional(),
  messageIds:z.array(z.string()).max(30), detail:z.string().min(1).max(6000).optional(),
  questions:z.array(z.string().min(1).max(500)).max(8).optional(),
  resolvedQuestions:z.array(z.object({text:z.string().min(1).max(500),reason:z.string().min(1).max(1000),sourceIds:z.array(z.string().min(1)).min(1).max(8),correctsAt:z.number().int().positive().optional()}).strict()).max(8).optional(),
}).strict();
export const closureReviewSchema = z.object({
  decision: z.enum(["close", "continue"]),
  reason: z.string().trim().min(1).max(700),
  resolutionSeq: z.number().int().optional(),
  confirmationSeq: z.number().int().optional(),
}).strict();
export const todoTransitionSchema = z.object({
  todoId: z.string().min(1), kind: z.enum(["close", "reopen"]),
  reason: z.string().trim().min(1).max(1000),
  messageIds: z.array(z.string().min(1)).min(1).max(30),
  resolutionMessageId: z.string().min(1).optional(),
  confirmationMessageId: z.string().min(1).optional(),
  projectMerge: z.object({
    diffId:z.string().min(1),
    criteria:z.array(z.object({text:z.string().min(1).max(1000),reason:z.string().min(1).max(1000),sourceIds:z.array(z.string().min(1)).min(1).max(8)}).strict()).min(1).max(20),
  }).strict().optional(),
}).strict();
export const controllerResultSchema = z
  .object({
    replyReview: z.array(z.object({
      messageIds: z.array(z.string().min(1)).min(1).max(8),
      text: z.string().trim().min(1).max(2000).optional(),
      reason: z.string().trim().min(1).max(1000),
      confidence: z.number().min(0).max(1),
      claims: automaticReplySchema.shape.claims.optional(),
      textOnly: z.boolean().optional(),
    }).strict()).max(8).optional(),
    answer: z.string().max(8000),
    ownerAttention: z.object({
      summary: z.string().trim().min(1).max(80),
      counterpart: z.string().trim().min(1).max(100),
      need: z.string().trim().min(1).max(160),
      recommendation: z.array(z.string().trim().min(1).max(160)).min(1).max(3),
      action: z.string().trim().min(1).max(200),
      reason: z.string().trim().min(1).max(240),
    }).strict().optional(),
    todoTransitions: z.array(todoTransitionSchema).max(30).optional(),
    automaticReply: automaticReplySchema.optional(),
    lifecycleReview: z.object({
      todoId: z.string().min(1), summary: z.string().trim().min(1).max(1200),
      nextStep: z.string().trim().min(1).max(1000), needsAttention: z.boolean(),
      followup: followupSchema.optional(),
      deploymentNotice: messageQuote.optional(),
      deploymentAlreadyNotified: messageQuote.optional(),
      deploymentNoticeWithdrawn: messageQuote.optional(),
      projectMatches: z.array(projectMatchSchema).max(10).optional(),
    }).strict().optional(),
    contextRequests: z.array(contextRequestSchema).max(3).optional(),
    handoff: z.string().trim().min(1).max(1200).optional(),
    deferred: z.boolean().optional(),
    coverage: evidenceCoverageSchema.optional(),
    messageDecisions: z.array(z.object({
      messageId: z.string().min(1), status: z.enum(["handled", "no_action", "deferred"]), reason: z.string().trim().min(1).max(300),
      noAction: z.discriminatedUnion("kind", [
        z.object({kind: z.literal("informational")}).strict(),
        messageQuote.extend({kind: z.literal("resolved")}),
        z.object({kind: z.literal("tracked"), todoId: z.string().min(1)}).strict(),
      ]).optional(),
    }).strict()).max(8).optional(),
    communicationStyles: z.array(communicationStyleSchema).max(4).optional(),
    items: z
      .array(
        draftSchema.shape.items.element.extend({
          todoId: z.string().optional(),
          deploymentNotice: messageQuote.optional(),
          recommendedProjectId: z.uuid().optional(),
          projectMatches: z.array(projectMatchSchema).max(10).optional(),
          contextComplexity: z.enum(["simple", "standard", "deep"]).optional(),
          questions: z.array(z.string().trim().min(1).max(500)).max(8).optional(),
          acceptance: z.array(z.string().trim().min(1).max(500)).max(12).optional(),
          topic: z.string().min(1).max(160),
          steps: z.array(z.string().min(1).max(500)).max(12),
          suggestion: z.string().max(2000),
          needsClarification: z.boolean(),
        }),
      )
      .max(30),
    memories: z
      .array(
        z.object({
          fact: z.string().min(1).max(500),
          key: z.string().min(1).max(120).optional(),
          scope: z.string().min(1).max(100).optional(),
          replaces: z.array(z.string().min(1)).max(20).optional(),
          forget: z.boolean().optional(),
          expiresAt: z.number().int().positive().optional(),
          messageIds: z.array(z.string()).min(1).max(10),
        }),
      )
      .max(10),
  })
  .strict();
// Return only the failing fields of the real protocol in a correction prompt.
export function controllerFormatFeedback(error: z.ZodError) {
  const issues = error.issues.slice(0,8);
  const schema = z.toJSONSchema(controllerResultSchema,{io:"input"});
  const properties = schema.properties ?? {};
  const keys = new Set(issues.map(issue => String(issue.path[0] ?? "")));
  const noticeMisplaced = issues.some(issue => issue.code === "unrecognized_keys" && !issue.path.length && issue.keys.includes("deploymentNotice"));
  const fields = Object.fromEntries([...keys].filter(key => Object.hasOwn(properties,key)).map(key => [key,properties[key]]));
  return [...issues.map(issue => issue.path.join(".") + "：" + issue.message),
    ...(noticeMisplaced ? ["不要在顶层输出 deploymentNotice。仅原发起人要求上线后通知自己时，在有来源的 items 项或当前 lifecycleReview 内填写 {messageId,quote}；与业务自动推送有关的需求写在事项正文。"] : []),
    Object.keys(fields).length ? "涉及字段的协议：" + JSON.stringify(fields) : "允许的顶层字段：" + Object.keys(properties).join("、")];
}
export type ControllerResult = z.infer<typeof controllerResultSchema>;
export type DispatchRule = z.infer<typeof dispatchRuleSchema>;

export const todoIdentityReviewSchema = z.object({
  sameTodo: z.boolean(), reason: z.string().min(1).max(1200),
}).strict();

// Normalize empty optional recommendation fields and unique field placement.
// Conflicting or ambiguous routing and incomplete substantive replies stay invalid.
export function controllerResultCandidate(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  let candidate = value as Record<string,unknown>;
  if(Array.isArray(candidate.replyReview))candidate={...candidate,replyReview:candidate.replyReview.map(row=>{
    if(!row || typeof row!=="object" || Array.isArray(row) || typeof row.text!=="string" || row.text.trim())return row;
    const {text:_,...rest}=row;
    if(Array.isArray(rest.claims) && !rest.claims.length){const {claims:__,...empty}=rest;return empty;}
    return rest;
  })};
  for(const field of ['ownerAttention','automaticReply'] as const){
    const review = candidate.lifecycleReview;
    if (review && typeof review === "object" && !Array.isArray(review) && Object.hasOwn(review, field)) {
      const { [field]: nested, ...rest } = review as Record<string, unknown>;
      const parsed = controllerResultSchema.shape[field].safeParse(nested);
      if (parsed.success && (candidate[field] === undefined || JSON.stringify(candidate[field]) === JSON.stringify(nested)))
        candidate = { ...candidate, [field]:nested, lifecycleReview: rest };
    }
  }
  if (Object.hasOwn(candidate,"deploymentNotice") && !candidate.lifecycleReview && Array.isArray(candidate.items)) {
    const notice = messageQuote.safeParse(candidate.deploymentNotice);
    if (notice.success) {
      const items = candidate.items;
      const targets = items.filter(item => Array.isArray(item?.messageIds) && item.messageIds.includes(notice.data.messageId));
      const target = targets[0];
      if (targets.length === 1) {
        const nested = messageQuote.safeParse(target.deploymentNotice);
        if (target.deploymentNotice === undefined || nested.success &&
            nested.data.messageId === notice.data.messageId && nested.data.quote === notice.data.quote) {
          const {deploymentNotice, ...rest} = candidate;
          candidate = {...rest,items:items.map(item => item === target ? {...item,deploymentNotice} : item)};
        }
      }
    }
  }
  if (!Object.hasOwn(candidate,"projectMatches") || candidate.lifecycleReview || !Array.isArray(candidate.items)) return candidate;
  const matches = z.array(projectMatchSchema).max(10).safeParse(candidate.projectMatches);
  if (!matches.success) return value;
  const items = candidate.items;
  if (items.some(item => !item || typeof item !== "object" || Array.isArray(item))) return value;
  const {projectMatches:_,...rest} = candidate;
  if (!matches.data.length && items.every(item => item.projectMatches === undefined || Array.isArray(item.projectMatches) && !item.projectMatches.length)) return rest;
  if (items.length !== 1) return value;
  const item = items[0];
  if (item.projectMatches === undefined) return {...rest,items:[{...item,projectMatches:matches.data}]};
  const nested = z.array(projectMatchSchema).max(10).safeParse(item.projectMatches);
  return nested.success && JSON.stringify(nested.data) === JSON.stringify(matches.data) ? rest : value;
}
