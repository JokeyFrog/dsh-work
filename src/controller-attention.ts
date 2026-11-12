import { controllerAssistant } from "./controller-models.js";
import type { Workbench } from './workbench.js';
import type { WorkProject } from './types.js';
import type { ControllerResult } from './controller-schema.js';
import { ownerAttentionReviewSchema } from './controller-schema.js';

export async function checkOwnerAttention(w: Workbench, p: WorkProject, result: ControllerResult, context: unknown, signal: AbortSignal, reviewedQuestions?: string[]) {
  const review = result.lifecycleReview;
  const questions=reviewedQuestions ?? result.items.flatMap(item=>item.needsClarification ? item.questions ?? [] : []);
  let attention = result.ownerAttention;
  if (!attention && review && questions.length) {
    const todo = w.s.todos.find(t => t.id === review.todoId);
    if (todo) attention = { summary: `“${todo.title}”还有问题待确认。`, counterpart: todo.senderName || todo.senderId || '待确认',
      need: todo.title, recommendation: [review.nextStep], action: questions.join('\n'), reason: review.summary };
  }
  if (!attention && !questions.length && !review) return;
  result.ownerAttention = undefined;
  if (!w.host.reviewOwnerAttention) {
    if(review)throw Error('缺少事项独立复核能力，尚未保存判断');
    return;
  }
  const previousNotices = (w.s.channelNotices ?? []).filter(n =>
    n.projectId === p.id && n.generation === p.bot?.generation && !n.native && !n.mergeReview &&
    n.state !== 'cancelled' && Date.now() - n.createdAt < 7 * 86400000
  ).slice(-8).map(({ text, state, createdAt }) => ({ text: text.slice(0, 4000), state, createdAt }));
  const verdict = ownerAttentionReviewSchema.parse(await w.host.reviewOwnerAttention(controllerAssistant(p, review ? "review" : "messages"),
    JSON.stringify({ attention, questions, context, previousNotices }), AbortSignal.any([signal, AbortSignal.timeout(review?600000:180000)])));
  if (!verdict.withinScope) throw Error((review?'事项复核超出原范围或混入其他话题：':'本人提醒超出原事项或混入其他话题：') + verdict.reason);
  if(review && !verdict.reviewSupported)throw Error('事项复核缺少当前事实依据，先继续取证或更正旧结论：'+verdict.reason);
  if(questions.length && !verdict.questionsSupported)throw Error('澄清问题缺少当前事实依据，先继续取证：'+verdict.reason);
  if (verdict.needed && attention) result.ownerAttention = attention;
  return verdict;
}
