---
status: evidence
updated: 2026-11-10
---
# 最新事项推荐回复、并发配置与处理信息验收

结论：PASS（实现与本地验收）。工作台0.2.0、DSH0.2.1-rc.5。公司GitLab当前无开放Issue，本次以用户两条要求为验收依据：近一周、只推荐最近事项，取消多个历史回复草稿和下拉选项，提高上下文关联、依据充分性与即时性；主控配置可调推荐回复并发数，助理像素悬浮卡显示处理信息。

## 实现与验收范围

- [推荐通道](../../src/unanswered-replies.ts)每会话只选择最新消息作来源、读取滚动七天对话，不回退旧问题；前文用于辨别连续发言、更正、已答复和换话题。群聊保留结构化提及、屏蔽与恢复时间规则。新消息静默由30秒缩短为3秒；每次最多max(8, 推荐并发数)个会话，共用60秒构建/复核期限。历史整理与推荐处理独立，同会话即时处理可抢占。
- 生成时直接采用preferences与communicationStyle，加入当前来源关联的待办和已完成执行回执。正文/claims必须引用已读取证据；[独立复核](../../src/automatic-reply.ts)核对正文全部事实和建议、最新问题、接收人、已回答与等待情况。生成及复核策略评分均至少0.9才推荐，评分不是统计准确率。缺失claims、虚构引用、未读附件、上下文缺口、复核不可用或失败时不展示。自动发送仍保留原0.99门槛、24小时历史限制及已有权限。
- [选择器](../../src/reply-feedback.ts)只接纳绑定最新来源、通过新复核的推荐，每会话最多一条。源消息、完整上下文、关联待办/执行证据、发送状态变化或超过七天后立即退出待回复并拒绝绑定发送。旧版本草稿重新核对后才有机会进入。实际投递历史保留，未发送草稿不再进入模型replyHistory。新推荐清理同会话旧普通草稿，专用澄清与实际发送记录保留。
- 删除`src/reply-suggestion.ts`、`replies/prepare`、润色缓存与历史版本、编辑器选择状态和下拉样式。主控一次构建并验证后，编辑框立即展示可采用正文，无需等待二次模型润色。保留Tab/按钮采用、编辑、切换会话保留输入、迟到更新保护、发送去重与unknown不重发。
- [主控配置](../../web/controller.tsx)新增“推荐回复并发数”，默认3，接口限制整数1–10；独立于执行任务上限。不同会话可并行，同会话最多一个请求。保存时若已有推荐批次，保留旧配置运行至结束，再应用新设置。
- [实时状态](../../src/http.ts)和[助理悬浮卡](../../web/work-overview.tsx)展示处理中/等待会话数、并发上限、当前会话及来源摘要、构建回复/核对依据/保存结果阶段与耗时；仅真实活动才触发像素动画，空闲静止。状态由实际请求派生，退出、暂停、抢占后隐藏已取消任务。

## 本地验证

| 命令或入口 | 结果 |
|---|---|
| `pnpm build` | PASS：类型检查、宿主与前端构建 |
| `pnpm test` | PASS：493项，0失败 |
| `node --import tsx --test --test-name-pattern='reply configuration\|recommendation concurrency' tests/controller.test.ts` | PASS：5项，验证1/2/3/10并发上限、实际活动/等待数量、同会话隔离、保存后生效及非法输入 |
| `FIXTURE_PORT=4341 FIXTURE_REPLY_SUGGESTIONS=1 FIXTURE_CONTROLLER=1 pnpm test:browser`；`.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4341 --reply-suggestions-only` | PASS：7项浏览器流程、0页面异常；单推荐、无历史下拉与二次请求、不复活旧稿、编辑保护、unknown、设置保存、实时悬浮信息和390px布局 |
| `FIXTURE_PORT=4342 pnpm test:browser`；`.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4342 --composer-only` | PASS：文本/多附件、图片、剪贴板、串行发送回执、失败停止及不明状态回归 |
| `git diff --check` | PASS |
| `node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/bootstrap.mjs`、`node scripts/codegraph/knowledge.mjs export` | PASS：严格审计阻断0、代码索引和文档图刷新通过 |

493项回归包含七天边界、首次3秒静默期间不回退旧事项、生成/复核低分、无依据引用、未读图、收件人不明、等待、已答复、旧模型结果竞态、原发送去重、上下文和执行证据变化后的失效/重建。界面截图已目视复核，包括桌面/暗色/390px草稿、并发配置和助理悬浮卡。

原始证据在Git忽略的`.runtime/`：`latest-replies-{build,tests,browser,composer,concurrent,boundaries,targeted}.log`及`.runtime/verification/work-surface/reply-*.png`。截图使用合成业务数据，无真实联系人或凭据。

## 边界与取舍

未安装、部署或重载真实DSH，未向真实联系人发信，未调用真实模型进行语义质量或大账号耗时验收。本地检查证明候选、证据门槛、竞态与展示流程有效，不承诺模型绝不误判。来源最新一条只是事项锚点，话题承接仍由模型结合本周上下文判断；证据有缺口时宁缺推荐。可覆盖范围限HikLink接口可发现且已同步的本地消息，3秒是静默门槛，不是端到端响应时间承诺。原始消息同步/事项整理窗口保持原契约，七天约束专用于此次推荐入口。

此前[未回复扫描验收](2026-11-10-unanswered-replies.md)中的历史广泛补扫、失败保留未核实草稿与二次润色路径已被本次契约替代；历史验收原文保留用于追溯。已删除润色文件的历史引用通过引用策略登记退役。

## 修改文件

- 回复与证据：`src/unanswered-replies.ts`、`src/automatic-reply.ts`、`src/reply-feedback.ts`、`src/dsh.ts`、`src/communication-style.ts`、`src/workbench.ts`、`src/types.ts`；删除`src/reply-suggestion.ts`。
- 配置与状态：`src/controller.ts`、`src/project-http.ts`、`src/http.ts`。
- 界面：`web/composer.tsx`、`web/messages.tsx`、`web/controller.tsx`、`web/work-overview.tsx`、`web/ui.ts`、`web/style.css`。
- 测试：`tests/controller.test.ts`、`tests/work-progress.test.ts`、`tests/browser-fixture.ts`、`tests/reply_suggestions_browser.py`。
- 契约与知识：`docs/controller.md`、本验收文档、`codegraph/knowledge/current/work-surface.md`、`codegraph/knowledge/sources/project-source-map.md`、`codegraph/knowledge/history/20261110-latest-reply-recommendations.md`、`codegraph/reference-policy.json`及导出的`codegraph/snapshots/documents.jsonl`。
