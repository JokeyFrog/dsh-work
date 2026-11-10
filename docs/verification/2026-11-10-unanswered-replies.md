---
status: evidence
updated: 2026-11-10
---
# 未回复消息独立复核与草稿加载验收

结论：PASS（实现与本地验收）。版本 0.2.0，开发基线 2e2b4b7。GitLab 当前没有开放 Issue，本次以用户要求为验收依据：尽量覆盖未回复消息，独立于历史消息/事项整理并行工作，可靠内容自动回复，其他内容提供推荐，同时优化启动后的草稿展示与采用按钮。

## 实现

- [独立复核通道](../../src/unanswered-replies.ts)从已同步消息中扫描，覆盖已整理来源，不修改 triaged、不创建待办或学习记忆。沿用近15天私聊、近7天群提及、屏蔽及解除后起点、Bot 排除规则；新消息静默30秒后参与后台补充。每轮最多8条同会话同发起人来源，每次最多8轮，优先尚未扫描来源，并在三次近期来源后给予最老来源机会；模型逐条返回需答复或无需答复的判断，覆盖不完整则整批退避。来源检查进度和失败重试按账号持久保存。
- 后台请求不进入主控历史/事项队列、不维护或轮换原生主控会话。即时消息或事项复核取得同会话优先权并取消后台旧结果；其他会话继续处理。来源、上下文、本人发送回执、账号、配置和暂停状态变化时丢弃迟到结果。
- 可靠的新近消息复用现有99%策略阈值、独立事实复核、助理标识和串行持久发送路径。超过24小时的历史问题、上下文/附件缺口、低置信度、缺少复核能力或复核调用失败均保留人工推荐；复核确认已答复或应等待时不补发。这里的置信度是证据策略评分，不代表统计准确率。
- 即时通道和后台通道共用来源去重：人工采用后、已发送或发送不明均阻止同源普通自动答复。本人普通发送尚未同步或结果待核对时也暂停相应旧来源的自动回复。发送前重新校验草稿与上下文快照；未知结果不重试。自动接管旧推荐时清除人工草稿绑定。
- [待回复选择器](../../src/reply-feedback.ts)排除新消息/发送状态变化、源正文或附件版本变化后的旧推荐。背景原地变化也会在下一次扫描重新生成。发送使用完整上下文摘要再次校验。刷新和重启复用已保存推荐与扫描进度。
- [编辑框](../../web/composer.tsx)立即展示已保存的有效润色缓存或原草稿，后台再润色，不以模型请求阻挡首次可用内容；失败保留原稿。建议尚未采用时输入值仍为空，发送按钮和快捷键不能直接发送；Tab/按钮采用及已有输入保护保持有效。
- 采用按钮改用主题中性填充、细边框、返回箭头和Tab键帽，补充聚焦、暗色对比度与触摸布局。

## 实际验证

| 命令/入口 | 结果 |
|---|---|
| `pnpm build` | PASS：类型检查及宿主/前端构建 |
| `pnpm test` | PASS：475项，0失败 |
| `node --import tsx --test --test-name-pattern='unanswered\|immediate replies preempt\|manual adoption\|failed independent\|changed source recommendations\|continuous traffic\|unbound manual\|immediate automatic takeover' tests/controller.test.ts` | PASS：17项；包括历史来源、跨会话并行、同会话抢占、同源去重、发送不明、状态变更拒发与恢复、160条活跃大对话覆盖、重启保留及复核失败回退 |
| `FIXTURE_PORT=4339 FIXTURE_REPLY_SUGGESTIONS=1 pnpm test:browser`，配合 `.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4339 --reply-suggestions-only` | PASS：慢请求时立即采用、缓存命中、后台晚到保护、失败重试、多草稿、状态失效、暗色与390px；8项流程检查、浏览器异常0 |
| `FIXTURE_PORT=4340 pnpm test:browser`，配合 `.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4340 --composer-only` | PASS：原有文本、图片、文件发送队列与未知结果回归 |
| `git diff --check` | PASS |
| `node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/bootstrap.mjs`、`node scripts/codegraph/knowledge.mjs export` | 见下方收尾结果 |

原始日志位于 Git 忽略的 `.runtime/`：`unanswered-targeted.log`、`unanswered-build.log`、`unanswered-tests.log`；浏览器证据为 `.runtime/verification/reply-loading-{build,browser,composer-regression}.log`。桌面、暗色、窄屏及按钮细节截图位于 `.runtime/verification/work-surface/reply-{ghost-desktop,ghost-dark,ghost-mobile,composer-detail}.png`，均已目视复核。测试服务已停止。

## 边界

未安装、部署或重载真实 DSH，未向真实联系人发信，未调用真实模型做历史回复语义质量验收。后台扫描只能覆盖 HikLink 接口可发现且已同步的本地消息；不是立即覆盖账号全部历史的承诺。真实模型质量及大账号实际扫描耗时仍待实机观察。集成标准及通用本地检查文档在当前仓库缺失，沿用当前主控、消息和界面契约。

## 收尾结果

最终 `pnpm build`、`pnpm test`（475项，0失败）、`git diff --check` 和知识严格审计均PASS；审计阻断引用缺口0。代码索引与文档图刷新均PASS，日志位于 `.runtime/unanswered-codegraph-bootstrap.log` 与 `.runtime/unanswered-knowledge-export.log`。

## 修改文件

- 后台：`src/unanswered-replies.ts`、`src/controller.ts`、`src/automatic-reply.ts`、`src/reply-feedback.ts`、`src/controller-schema.ts`、`src/types.ts`、`src/workbench.ts`。
- 页面：`web/composer.tsx`、`web/style.css`、`web/theme.css`。
- 回归：`tests/controller.test.ts`、`tests/reply_suggestions_browser.py`。
- 契约与证据：`docs/controller.md`、本验收文档、`codegraph/knowledge/current/work-surface.md`、`codegraph/knowledge/sources/project-source-map.md`、`codegraph/knowledge/history/20261110-unanswered-replies.md`、导出的`codegraph/snapshots/documents.jsonl`。

## 合入 develop 的验证（2026-11-10）

用户授权合入 develop。目标基线 `df7fa4d`，来源 `709ecc4`；在隔离工作树 `codex/merge-unanswered-develop-20261110` 合并，保留 develop 已有的独立消息/事项并行调度、反馈事项边界和经核验的 recommendation 发送方式。

冲突适配：同会话即时占用改为引用计数，并覆盖并行消息、事项复核和初始化的复核入口；一条复核结束不会提前释放另一条复核的保护。来源去重同时识别 develop 的 recommendation；复用 `recordPreparedReply` 并清除旧人工推荐元数据。后台对超过24小时来源直接生成待确认建议，保持 develop 普通自动答复入口对历史问题的原抑制行为，避免给被动等待复测的事项补发答复。保留双方知识记录，重建文档图，不用旧导出覆盖 develop 事实。

合入树 `pnpm build` 与 `pnpm test` PASS（515项，0失败），新增并行同会话引用计数及既有 recommendation 去重两项回归。待回复流程在端口4351的隔离服务验证通过，8项检查、浏览器异常0；采用按钮截图已目视复核。原有发送流程在端口4352回归PASS，浏览器异常0；`git diff --check`、CodeGraph bootstrap、严格知识审计和文档图导出均PASS，阻断引用缺口0。两个隔离服务已停止。所有验证本地完成，未安装或重载真实DSH，未向真实联系人发信。

本次合入原始日志保留在主工作树的 `.runtime/unanswered-merge-{typecheck,build,tests,browser,composer}.log`；隔离工作树截图位于其 `.runtime/verification/work-surface/`。

隔离worktree初始缺少Git忽略的官方认证程序，知识审计据此报告来源缺口；从主工作树补入两项官方文件并逐项核对 `vendor/PROVENANCE.md` 摘要后复查通过，二进制未提交，未执行真实登录。
