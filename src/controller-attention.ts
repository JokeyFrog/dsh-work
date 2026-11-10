import type { Workbench } from './workbench.js';
import type { WorkProject } from './types.js';
import type { ControllerResult } from './controller-schema.js';
import { ownerAttentionReviewSchema } from './controller-schema.js';

export async function checkOwnerAttention(w: Workbench, p: WorkProject, result: ControllerResult, context: unknown, signal: AbortSignal) {
  const review = result.lifecycleReview;
  let attention = result.ownerAttention;
  if (!attention && review?.followup?.kind === 'clarify' && review.followup.questions?.length) {
    const todo = w.s.todos.find(t => t.id === review.todoId);
    if (todo) attention = { summary: `“${todo.title}”还有问题待确认。`, counterpart: todo.senderName || todo.senderId || '待确认',
      need: todo.title, recommendation: [review.nextStep], action: review.followup.questions.join('\n'), reason: review.summary };
  }
  if (!attention) return;
  result.ownerAttention = undefined;
  if (!w.host.reviewOwnerAttention) return;
  const previousNotices = (w.s.channelNotices ?? []).filter(n =>
    n.projectId === p.id && n.generation === p.bot?.generation && !n.native && !n.mergeReview &&
    n.state !== 'cancelled' && Date.now() - n.createdAt < 7 * 86400000
  ).slice(-8).map(({ text, state, createdAt }) => ({ text: text.slice(0, 4000), state, createdAt }));
  const verdict = ownerAttentionReviewSchema.parse(await w.host.reviewOwnerAttention(p.assistant,
    JSON.stringify({ attention, context, previousNotices }), AbortSignal.any([signal, AbortSignal.timeout(180000)])));
  if (!verdict.withinScope) throw Error('本人提醒超出原事项或混入其他话题：' + verdict.reason);
  if (verdict.needed) result.ownerAttention = attention;
  return verdict;
}
