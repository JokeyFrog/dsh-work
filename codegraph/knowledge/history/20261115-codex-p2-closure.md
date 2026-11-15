---
status: historical
updated: 2026-11-15
---
# Codex 剩余两项 P2 收敛

用户要求修正并收敛[落地复查](../../../docs/verification/2026-11-15-codex-landing-audit.md)的两项 P2。从 develop `16acf93f11e91fa99c7fcf5539ca935bfc42d258` 建立 `codex/codex-p2-closure-20261115`；完整证据见[验收记录](../../../docs/verification/2026-11-15-codex-p2-closure.md)。

省略 isOther 按原生默认 false 处理，客户端和宿主一致，显式 true 和无选项文本仍可用。任意 schema 的 openai/form 统一用完整 JSON 输入，按原 schema 校验；普通 MCP 类型表单保持。新增回归先复现两项失败，修正后边界 8/8、完整 943 项及构建/文案通过。实际原生组件验证封闭选项、秘密清理、表单报错修正和 accept 全流程；原生 CLI/SDK 工具、skills/MCP、会话、终端、Steer、审批、子线程合约通过。

只修改问题编码与答案适配，不改 CLI/app-server、工具循环、relay 或权限策略。两项 P2 在当前协议和组件验证范围内关闭，普通 MCP 未端到端触发 openai/form 的边界保留。未部署桌面、联调真实第三方网关或发送消息；历史审查报告保持原文，当前契约与摘要指向本轮收敛。
