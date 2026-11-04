---
status: history
updated: 2026-11-04
---
# DSH 本地插件进入原生插件列表

用户反馈本项目已安装且 Work 可见，但原生插件列表没有项目卡片；随后明确授权修复、本机重装和重启，要求保留数据与配置。

在 DeepSeek Harness 0.2.1-rc.5 的真实 `listBundles()` 逻辑复现：原包缺少 `dsh.bundle.patch`，profile 仅登记依赖及直接加载块。新增包内 bundle 补丁，安装脚本迁移为 profile bundle 选择，卸载移除该选择。精确迁移已知旧块，拒绝覆盖自定义旧块，不建立第二条运行路径。

基线提交 `0f3546f`，修复分支 `codex/fix-dsh-plugin-list`。214 项本地测试、构建、真实 SDK 安装/卸载/列表/唯一实例契约和既有主控/通道契约通过；停机备份后安装并正常重启，原生列表卡片可见且启用。4 个项目、128 条待办、3 条执行记录和 74 份会话内容保留。

已存在的登录过期、暂停及主控连接错误未修改，不能将列表修复写成业务同步恢复。详见 [验证记录](../../../docs/verification/2026-11-04-plugin-list.md) 和 [本机部署契约](../../../docs/environments/local-dsh.md)。
