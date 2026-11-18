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
  failureKind?: 'format' | 'evidence' | 'transient';
  recoveryVersion?: string;
}

// Identifies the repair capability for earlier controller failures.
const RECOVERY_VERSION = 'wiki-resolution-v12';
const roundDeadline = (message: string | undefined) => /^主控回合取证超过 \d+ 分钟，入口保留待处理$/.test(message ?? '');

function formatFailure(error: unknown) {
  if (error instanceof ZodError || error instanceof SyntaxError) return true;
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (/(?:Expected|Unexpected|Unterminated|invalid).*JSON|JSON.*(?:position|input)|ZodError/i.test(message)) return true;
  try {
    const issues: unknown = JSON.parse(message);
    return Array.isArray(issues) && issues.length > 0 && issues.every(issue =>
      issue && typeof issue.code === 'string' && Array.isArray(issue.path));
  } catch { return false; }
}

// Resume old formatting suspensions and failures that the new reader can repair.
// Start one bounded window while preserving the cumulative attempt history.
export function resumeRecoverableRetry(retry: { blocked?: boolean; error?: string; nextAttemptAt: number; failureKind?: EvidenceRetry['failureKind']; recoveryVersion?: string; sameVersionAttempts?: number }, now = Date.now(), lifecycle = false, correctingResolution = false) {
  // Earlier releases froze repeated transport deadlines as missing evidence.
  // Repair that specific legacy state once; retain cumulative attempts and all
  // other evidence freezes. A new transient failure keeps its normal backoff.
  if (retry.blocked && roundDeadline(retry.error)) {
    retry.blocked = false;
    retry.failureKind = 'transient';
    retry.sameVersionAttempts = 0;
    retry.recoveryVersion = RECOVERY_VERSION;
    retry.nextAttemptAt = now;
    return true;
  }
  const format = retry.failureKind === 'format' || !retry.failureKind && formatFailure(retry.error);
  const previousReaderCanRetry = retry.recoveryVersion !== 'decision-evidence-v8' ||
    !!retry.blocked && /推进引用了未读取的项目记录|事项复核缺少当前事实依据|事项复核超出原范围/.test(retry.error ?? '');
  const optionalReply = lifecycle && retry.blocked &&
    /自动答复来源无效|自动答复会话无效|进展答复必须关联原事项和有效对话对方|进展答复缺少已读取的项目或执行证据|自动答复引用了未读取的证据/.test(retry.error ?? '');
  const snapshotCorrection = correctingResolution && retry.blocked && /事项复核超出原范围|事项复核缺少当前事实依据/.test(retry.error ?? '');
  const wikiResolution = lifecycle && retry.blocked &&
    /问题消解必须引用当前问题和本轮已读取的事实或平台授权|coverage\.\w+ 引用了未读取的来源：[^\n]*memory:/.test(retry.error ?? '');
  const legacyRead = retry.recoveryVersion !== 'decision-evidence-v11' && (snapshotCorrection ||
    retry.recoveryVersion !== 'decision-evidence-v10' && (optionalReply ||
    retry.recoveryVersion !== 'decision-evidence-v9' && previousReaderCanRetry &&
    /推进引用了未读取的项目记录|coverage\.execution 引用了未读取的来源|问题消解必须引用当前问题和本轮已读取|后续推进缺少原事项参与者证据|进展答复必须关联原事项|答复的项目证据已变化|进展答复未通过复核|澄清问题缺少当前事实依据|回复独立复核超时|回复独立复核未完成|事项复核缺少当前事实依据|事项复核超出原范围/.test(retry.error ?? '')));
  const upgradedRead = retry.recoveryVersion !== RECOVERY_VERSION && (wikiResolution || legacyRead);
  if (!retry.blocked && !upgradedRead) return false;
  if (!format && !upgradedRead) return false;
  retry.blocked = false;
  retry.failureKind = format ? 'format' : /回复独立复核超时|回复独立复核未完成/.test(retry.error ?? '') ? 'transient' : 'evidence';
  retry.recoveryVersion = RECOVERY_VERSION;
  retry.sameVersionAttempts = 0;
  retry.nextAttemptAt = now;
  return true;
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
  const failureKind = formatFailure(error) ? 'format' :
    roundDeadline(message) ? 'transient' :
    /取证|未读取|来源无效|来源覆盖|来源会话|缺少.*证据|问题消解|参与者证据|进展答复必须关联原事项|尚未完整读取|格式无效|本人提醒超出原事项|事项复核超出原范围/.test(message) ? 'evidence' : 'transient';
  const delay = failureKind === 'format' && sameVersionAttempts >= 3
    ? 30 * 60000 * 2 ** Math.min(sameVersionAttempts - 3, 6)
    : 30000 * 2 ** Math.min((failureKind !== 'transient' ? sameVersionAttempts : attempts) - 1, 7);
  return { attempts, version, sameVersionAttempts, error: message,
    failureKind, recoveryVersion: RECOVERY_VERSION, nextAttemptAt: Date.now() + Math.min(failureKind === 'format' ? 3600000 : ceiling, delay),
    blocked: failureKind === 'evidence' && sameVersionAttempts >= 3 };
}
