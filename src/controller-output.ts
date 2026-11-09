import type { ControllerResult } from "./controller-schema.js";

function noticeLine(text: string) {
  return text.trim().replace(/\s+/gu, " ");
}

export function attentionNotice({ summary, counterpart, action, reason }: NonNullable<ControllerResult["ownerAttention"]>) {
  const heading = noticeLine(summary).replace(/[\\`*_{}\[\]<>]/g, "\\$&");
  return `**${heading}**\n\n对接用户：${noticeLine(counterpart)}\n\n${noticeLine(reason)}\n\n**待你决策**\n\n${noticeLine(action)}`;
}

export function newTodoNotice(titles: string[]) {
  const list = titles.slice(0, 3).map(title => "- " + noticeLine(title)).join("\n");
  const more = titles.length > 3 ? `\n\n其余 ${titles.length - 3} 项见工作台「待办事项」。` : "";
  return `**新增待办（${titles.length} 项）**\n\n${list}${more}`;
}

/** Small Markdown blocks shared by automatic progress notifications. */
export function progressNotice(title: string, status: string, summary?: string, nextStep?: string, questions: string[] = []) {
  const heading = title.replace(/\s+/g, " ").replace(/[\\`*_{}\[\]<>]/g, "\\$&");
  return [
    `**${heading}**`,
    `- 状态：${status}`,
    summary?.trim(),
    questions.length ? "**需要确认**\n\n" + questions.map(q => `- ${q.trim()}`).join("\n") : undefined,
    nextStep?.trim() ? `**下一步：** ${nextStep.trim()}` : undefined,
  ].filter(Boolean).join("\n\n");
}

/** The upstream gateway splits at 3500 characters. Stay below it and preserve
 * paragraph boundaries and fenced code across messages without losing content. */
export function channelChunks(text: string) {
  const chunks: { offset: number; text: string }[] = [];
  let offset = 0, fence: { marker: string; opening: string } | undefined;
  while (offset < text.length) {
    const prefix = fence ? fence.opening + "\n" : "";
    let end = Math.min(text.length, offset + 3000 - prefix.length - 100);
    if (end < text.length) {
      const paragraph = text.lastIndexOf("\n\n", end - 1), line = text.lastIndexOf("\n", end - 1);
      if (paragraph > offset + 1000) end = paragraph + 2;
      else if (line > offset + 1000) end = line + 1;
      if (/[\uD800-\uDBFF]/.test(text[end - 1]!)) end--;
    }
    const body = text.slice(offset, end);
    for (const line of body.split("\n")) {
      const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (!match) continue;
      if (!fence && line.length < 100) fence = { marker: match[1]!, opening: line };
      else if (fence && match[1]![0] === fence.marker[0] && match[1]!.length >= fence.marker.length && !match[2]!.trim()) fence = undefined;
    }
    const suffix = fence && end < text.length ? "\n" + fence.marker : "";
    chunks.push({ offset, text: prefix + body + suffix });
    offset = end;
  }
  return chunks;
}
