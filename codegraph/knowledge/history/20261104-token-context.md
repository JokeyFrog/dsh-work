---
status: historical
updated: 2026-11-04
---
# 2026-11-04 统一 token 与调查预算

用户要求后台按 token 计量，不再把项目调查资料限制为 85KB，主控自行根据模型容量及问题复杂度分配。实现将后台、原生注入、描述裁剪、摘要分批与轮换接入 DSH tokenMeter；新增复杂度建议和证据驱动扩容。调查策略持久保存，每步核对当前模型容量，重启与切小模型均覆盖。

本地 203 项测试、类型检查、完整构建及已安装 DSH 两项 SDK 契约通过。保留状态部署重启后，真实后台记录已经使用 tokens；用户将耗尽额度的 Grok 切换为 Gemini 后，后台自动重算为 100 万窗口对应额度。真实 Gemini 自动重试后以 95% 匹配进入隔离项目，完整读取 142KB / 1200 条合成记录并正确定位唯一异常，仅 glob/read，原两项暂停待办及 11 条 outgoingMessages 保持不变。完整验收与限制以[验证记录](../../../docs/verification/2026-11-04-token-context.md)为准。

当前权威：[上下文契约](../../../docs/controller-context.md)、[当前摘要](../current/controller-context.md)。本次不授权向真实联系人发消息；容量变化不改变交办、暂停或消息来源边界。
