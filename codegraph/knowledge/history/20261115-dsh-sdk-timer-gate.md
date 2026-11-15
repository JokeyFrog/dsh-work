---
status: historical
updated: 2026-11-15
---
# DSH 发布前 SDK 生命周期验收同步

用户授权桌面重载并用 DSH 配置的 grok4.5 验证最近优化。准备 develop `83a2efc4ce279eabfff6c1e52070b033f0564f2c` 时，954 项及构建通过，但安装 SDK 的 `tests/dsh-channel-contract.mjs` 仍要求两个独立定时器。当前 Workbench 已新增持久通知投递，实际启动 synchronization、supervision、notificationDelivery 三个定时器，旧断言得到 3 !== 2。

只同步该 SDK 验收的启动数量及卸载说明，继续要求真实插件卸载清理全部已启动定时器；生产源码不变。修正后完整通道 SDK 合约通过，包括依赖准入、会话持久化、鉴权和释放。原失败及修正日志保存在本次部署运行目录，桌面重载与真实 API 结果另按最终部署记录验收。
