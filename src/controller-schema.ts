import { z } from "zod";
import { draftSchema, policySchema } from "./validation.js";
import { communicationStyleSchema } from "./communication-style.js";
export const projectUnderstandingSchema = z.object({
  summary: z.string().trim().min(1).max(1000),
  responsibilities: z.array(z.string().trim().min(1).max(300)).max(12),
  keywords: z.array(z.string().trim().min(1).max(100)).max(20),
}).strict();
export const projectMatchSchema = z.object({
  projectId: z.uuid(), score: z.number().min(0).max(1),
  reason: z.string().trim().min(1).max(1000), messageIds: z.array(z.string()).min(1).max(10),
}).strict();
export const dispatchRuleSchema = policySchema
  .omit({ autoReply: true, autoExecute: true })
  .extend({
    id: z.uuid(),
    targetProjectId: z.uuid(),
    allowTools: z.boolean(),
  });
export const controllerResultSchema = z
  .object({
    answer: z.string().max(8000),
    communicationStyles: z.array(communicationStyleSchema).max(4).optional(),
    items: z
      .array(
        draftSchema.shape.items.element.extend({
          todoId: z.string().optional(),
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
export type ControllerResult = z.infer<typeof controllerResultSchema>;
export type DispatchRule = z.infer<typeof dispatchRuleSchema>;
