---
status: historical
updated: 2026-11-04
---
# 2026-11-04 修复进展通知缺失宿主依赖

用户要求修复进展通知的服务注入错误并部署验证，禁止向真实联系人发消息。已安装 DSH 0.2.1-rc.5 的 Cordis 插件测试连续复现 `cannot get property "sessions" without inject`；普通对象模拟无法覆盖依赖检查，是旧测试未发现问题的原因。

生产插件补充 sessions 注入声明，继续使用既有原生记录追加、flush、稳定 rpcId 去重及通知队列恢复。测试改为真实 Cordis sibling provider/consumer，验证缺依赖的负对照、已追加记录恢复、旧上下文卸载拒绝及新上下文重载，不引入缓存服务或绕过依赖门禁。

209 项测试、类型检查、完整构建及两项已安装 SDK 契约通过。当前插件备份安装重启后，6 条隔离调查进展记录全部恢复，持久日志每个 ID 恰好一条，错误清空；原数据和 profile 保留，普通联系人发信记录未变化。完整证据及边界见[本机验证](../../../docs/verification/2026-11-04-notice-injection.md)，当前契约见[平台网关与主控同步](../../../docs/hikbot-platform-gateway.md)。
