import { ZodError } from 'zod';
import type { Message, State } from './types.js';
import { digest } from './digest.js';

export interface EvidenceRetry {
  attempts: number;
  nextAttemptAt: number;
  error: string;
  version?: string;
  sameVersionAttempts?: number;
  blocked?: boolean;
}

export function messageRetryVersion(s: State, m: Message) {
  const messages = s.messages.filter(row => row.chatId === m.chatId).sort((a, b) => b.seq - a.seq).slice(0, 15);
  const controllerInput = m.chatId.startsWith('bot:');
  const todos = s.todos.filter(t => controllerInput || t.chatId === m.chatId).map(t => ({
    id: t.id, state: t.state, messageIds: t.messageIds, questions: t.questions, closure: t.closure,
    phase: t.progression?.phase, runId: t.runId, requestTracking: t.requestTracking,
  }));
  return digest(['evidence-retry-v1', messages, todos, s.projects.map(p => [p.id, p.activity?.version])]);
}

export function evidenceRetry(error: unknown, previous: EvidenceRetry | undefined, version: string, ceiling: number): EvidenceRetry {
  const message = error instanceof Error ? error.message : '主控处理失败';
  const attempts = (previous?.attempts ?? 0) + 1;
  const sameVersionAttempts = previous?.version === version ? (previous.sameVersionAttempts ?? 0) + 1 : 1;
  const evidenceFailure = error instanceof ZodError || error instanceof SyntaxError ||
    /取证|未读取|来源无效|来源覆盖|来源会话|缺少.*证据|问题消解|参与者证据|尚未完整读取|格式无效|本人提醒超出原事项/.test(message);
  return { attempts, version, sameVersionAttempts, error: message,
    nextAttemptAt: Date.now() + Math.min(ceiling, 30000 * 2 ** Math.min((evidenceFailure ? sameVersionAttempts : attempts) - 1, 7)),
    blocked: evidenceFailure && sameVersionAttempts >= 3 };
}
