---
status: evidence
updated: 2026-11-09
---
# 对话内待回复草稿与用户画像验收

结论：PASS（实现与本地验收）。版本 0.2.0，开发基线 18f2278；当前 GitLab 没有开放 Issue，以用户本次需求及追加的画像要求为验收依据。

## 实现与验收范围

- “反馈会话”悬停入口切换消息页待回复筛选，清空搜索；按会话去重并包含没有近期收件箱条目的反馈来源。列表及当前对话显示剩余草稿数。澄清、Bot、屏蔽群、已发送及结果不明反馈不计入这一人工回复列表。
- 空编辑框以浅色建议展示回复，实际 value 为空；发送按钮、快捷键与直接表单提交均不能发送建议。Tab 或“采用草稿”后才成为普通正文；Shift+Tab 正常导航。同一会话可选择多条草稿，已有修改在切换会话、异步准备失败及重试时保留。
- 普通执行反馈使用 preferences 与有效 communicationStyle 润色，画像或原文变化时缓存失效；原始事实草稿与建议正文分别保存，准备过程不改发送校验快照。自动答复指令明确使用同一画像，事实复核保持独立。
- 实际发送文字、原收件人和原会话保留。成功后反馈状态、计数及对话列表更新，主控原生输入和后续消息回合可读取实际发送记录。发送期间的旧取证结果失效。超时持久记为 unknown，重复请求去重、重启不恢复待发送状态；来源变化和跨会话提交被拒绝。
- 用户实际改写且确认送达的正文成为表达学习候选；未改写建议、模型生成内容及未确认送达的编辑不作为本人新样本。学习沿用三条不同观察样本、明确纠正优先、稳定来源和已检查样本去重。

## 实际检查

| 命令 | 结果 |
|---|---|
| `pnpm build` | PASS：类型检查、宿主与网页构建 |
| `pnpm test` | PASS：448 项测试，0 失败 |
| `node scripts/codegraph/knowledge.mjs audit --strict-all` | PASS：阻断引用缺口 0 |
| `node scripts/codegraph/bootstrap.mjs` 与 `node scripts/codegraph/knowledge.mjs export` | PASS：代码索引及文档图已刷新 |
| `FIXTURE_PORT=4339 FIXTURE_REPLY_SUGGESTIONS=1 pnpm test:browser` 配合 `.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4339 --reply-suggestions-only` | 本地合成服务，待回复完整流程、准备失败重试、桌面/390px/深色主题与截图复核；浏览器异常 0 |
| `FIXTURE_PORT=4340 pnpm test:browser` 配合 `.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4340 --composer-only` | 原有文本、图片、文件队列；粘贴、拖放、串行回执、网络/HTTP/未知结果停止及人工重试回归 |

原始结果与截图位于 Git 忽略的 `.runtime/verification/`：`reply-suggestions-tests.log`、`reply-suggestions-build.log`、`reply-suggestions-browser.log`、`reply-composer-regression.log` 和 `work-surface/reply-*.png`。

## 本机画像只读核对

2026-11-09 19:46（Asia/Shanghai）读取现有本机持久状态：主控开启、未暂停、认证有效；5 条工作记忆中有 2 条有效观察型表达习惯，维度为语气与篇幅，来源各 3 条；已检查样本指纹 128 个，本地有最多 32 条新候选等待后续学习。两条风格记录同批建立，未观察到被替代的风格版本，所以这份运行证据证明已建立画像及存在增量处理记录，不能证明线上已多轮完善。脱敏统计保留在 `.runtime/verification/reply-style-profile.json`。

源码具有增量学习、明确纠正、停用与替代机制，本地回归覆盖其持久化行为；画像任务通常在没有新消息入口时运行，因此积压较多时新样本可能等待。此次未改变主控调度，也未手动改写真实画像。

## 验证边界

未重启或部署真实 DSH，未向真实联系人发送消息，未调用真实模型验收润色质量。UI 与发送使用本地合成服务；画像只读核对来自本机持久状态，二者分别记录。仓库指引提及的通用本地检查与集成标准文档当前缺失，沿用项目现有命令与消息/界面契约。

[回复契约](../controller.md) · [画像学习](../../src/communication-style.ts) · [草稿准备](../../src/reply-suggestion.ts) · [浏览器回归](../../tests/reply_suggestions_browser.py)
