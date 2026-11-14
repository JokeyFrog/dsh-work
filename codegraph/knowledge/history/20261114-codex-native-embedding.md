---
status: historical
updated: 2026-11-14
---
# Codex 原生嵌入与兼容修复

用户要求在插件中完成前次六类聊天缺口的适配，并明确选择“完整保留 Codex 原生能力，DSH 负责界面、会话与模型路由”。据此退出 DSH/PTC 混合执行，采用官方 app-server 原生工具和审批，不过滤 Responses 或原生工具目录，保留正常 Codex 配置与 live thread。

实现持久进程、thread/resume 和安全 checkpoint fork、原生 Steer/interrupt、DSH 附件句柄与增量图片投影，以及公开插件记录驱动的原生 UI。展示记录失败与子线程事件不干扰父回合。原生审批和 MCP elicitation 通过 DSH userQuestions 呈现，决策返回 CLI。

任务分支 `codex/codex-native-chat-compat-20261114`，基线 `d52b27f42abf472433852569a3ad74c6bed43465`。提交和 MR 由 Git 追溯。[当前契约](../../../docs/project-harness.md)、[验证记录](../../../docs/verification/2026-11-14-codex-native-embedding.md)及[当前摘要](../current/project-harness.md)同步更新。真实 CLI、安装 SDK driver、原生聊天组件与工具目录对照均使用合成模型和临时项目；未重载 DSH、未调用业务模型、未发送消息。

旧审查报告中的源码行号在 reference-policy 中固定至其审查提交；不把旧行号指向当前重写后的代码，也不修改历史发现。

两轴复核后补齐 MCP 数组/枚举表单类型与校验、Steer 回执后的原子准入和最终流式块的去重窗口。真实 CLI 探针确认容量不能热改，因此在调用前提示新建对话并保留线程；默认 effort 通过保持完整 collaborationMode 的原生设置接口恢复。927 项单测与真实 CLI/SDK 合约通过。
