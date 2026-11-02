import { z } from "zod";
export const text = z.string().trim().min(1).max(500);
export const targetSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("local"),
      workspaceId: text,
      name: text,
      path: text,
    })
    .strict(),
  z
    .object({
      kind: z.literal("cloud"),
      projectId: z.uuid(),
      agentId: z.uuid(),
      modelId: z.uuid().optional(),
      name: text,
    })
    .strict(),
]);
export const policySchema = z
  .object({
    id: z.string().max(100),
    name: text,
    chatIds: z.array(text).min(1).max(50),
    senderIds: z.array(text).min(1).max(100),
    actions: z
      .array(z.enum(["answer", "summarize", "investigate", "test", "change"]))
      .min(1),
    keyword: z.string().trim().min(2).max(100),
    autoExecute: z.boolean(),
    autoReply: z.boolean(),
    expiresAt: z.number().int().positive(),
    enabled: z.boolean(),
  })
  .strict();
export const draftSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            title: z.string().min(1).max(160),
            detail: z.string().max(4000),
            action: z.enum([
              "answer",
              "summarize",
              "investigate",
              "test",
              "change",
            ]),
            messageIds: z.array(text).min(1).max(30),
          })
          .strict(),
      )
      .max(30),
  })
  .strict();
export function cloudBase(value: string) {
  const u = new URL(value);
  if (u.username || u.password || u.hash || u.search)
    throw new Error("云端地址不能包含凭据、查询参数或锚点");
  const internal = [
    "localhost",
    "127.0.0.1",
    "[::1]",
    "10.43.104.178",
  ].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && internal))
    throw new Error("云端地址需要 HTTPS；当前部署的内部 HTTP 入口已单独支持");
  return u.href.replace(/\/$/, "");
}
