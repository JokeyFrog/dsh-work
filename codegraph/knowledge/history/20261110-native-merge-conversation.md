---
status: history
updated: 2026-11-10
---
# 确认合入改用 DSH 项目对话

用户指出“确认合入”应在 DSH 已打开的项目下新建对话，而非由工作台直接发送仓库合入命令，并要求在确认时简要说明分支改动。原直接合入路径收到 HTTP 405；用创建会话次数的回归断言复现为 0。

删除直接平台合入写函数和对应 API 写入用例，将其变为只读版本检查。队列通过现有 Host.start 使用项目 workspaceId 和项目模型创建对话，携带完整获批目标，要求遵循项目约定并在写入前复核。持久化会话 ID/状态及结束时间，启动结果不明或重启不重发；跨版本也等待原会话结束。合入结果仍以平台提交和独立本地验证为准。

确认窗口读取与当前源 SHA 同次获得的 PR/MR 标题、描述摘录；最多五行、700 字符，缺失不编造，版本变化即失效。记录中展示会话编号。

验证：`pnpm build`、`pnpm typecheck`、`pnpm test`（455 项）及现有浏览器入口 `--merge-confirmation-only` 通过；详见[验收记录](../../../docs/verification/2026-11-10-native-merge-conversation.md)。首次全量执行有既有 core 测试目录清理瞬态失败，复跑通过；浏览器筛选定位更新后通过。没有重载真实 DSH、执行业务合入或发信。

实现提交：本记录所属提交，分支 `codex/controller-closure`；通过 `git log -- codegraph/knowledge/history/20261110-native-merge-conversation.md` 可追溯。当前规则见[合入契约](../../../docs/controller-progression.md#人工确认合入与合入后验证)和[当前摘要](../current/controller-progression.md)。
