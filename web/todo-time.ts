import type { Message, Todo } from "../src/types.js";

export const DAY = 86400000;
export const todoAgeOptions = [
  ["all", "全部时间"], ["recent", "近 3 天"], ["week", "3～7 天"],
  ["fortnight", "7～14 天"], ["older", "14 天以上"], ["unknown", "时间未知"],
] as const;
export type TodoAge = typeof todoAgeOptions[number][0];

export function todoSourceTime(todo: Todo, messages: Pick<Message, "id" | "chatId" | "time">[]): number | undefined {
  const sources = new Set(todo.messageIds);
  let time: number | undefined;
  for (const message of messages) {
    if (message.chatId === todo.chatId && sources.has(message.id) && message.time > 0 && Number.isFinite(new Date(message.time).getTime())) {
      time = Math.min(time ?? message.time, message.time);
    }
  }
  return time ?? ((todo.gamePath || todo.gameLibraryOrigin) ? todo.createdAt : undefined);
}

export function todoAge(time: number | undefined, now: number): Exclude<TodoAge, "all"> {
  if (time === undefined) return "unknown";
  const days = (now - time) / DAY;
  return days <= 3 ? "recent" : days <= 7 ? "week" : days <= 14 ? "fortnight" : "older";
}
