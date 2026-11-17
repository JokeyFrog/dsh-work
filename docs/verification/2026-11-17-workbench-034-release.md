---
status: evidence
updated: 2026-11-17
---
# 工作台 0.3.4 发布

用户要求发布包含上一轮 Windows Codex 运行环境和原生统计改进的新版本。任务从已确认包含 [MR !138](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/138) 的远端 develop `c3f819f6844f741012579a20ed18815374eca184` 建立分支 `codex/release-workbench-034-20261117`。已发布稳定版是 0.3.3，新版本使用 0.3.4；版本号与 npm 锁文件同步。

本版包含 PowerShell 自动发现和手动路径选择、Codex 原生统计，以及此前合入的附件下载及点击打开功能；运行细节和上轮 CLI/SDK、浏览器及 1147 项验证见[运行环境与统计验收](2026-11-17-codex-runtime-metrics.md)。

版本候选在 macOS arm64、Node 24.15.0 下通过 1147/1147 项测试、构建和文案检查；CodeGraph 索引及文档图检查通过。Windows 投屏随包资源已按清单字节数与 SHA-256 核对。

完整包预验发现旧 `controller-reply-package-contract.mjs` 的测试上下文未提供本版新增的 `sessionProjections` 服务，故先报服务缺失；真实 DSH Cordis 服务已在[原生通道验证](2026-11-17-codex-runtime-metrics.md)通过。修正测试替身并断言统计投影注册，新增 `tests/plugin-package-contract.mjs` 用生产更新器在隔离 profile 安装真实 ZIP，再检查随包 host 默认设置、依赖、数据保留、Mac 通用登录组件、Windows 投屏摘要及验收入口。第一份候选包已通过此检查，最终包重新构建后仍须复验。

发布脚本使用干净且已进入远端 develop 的固定提交，执行完整测试、构建、文案检查并生成含生产依赖和四个声明目标的包；上传限速为 8000 kbit/s，并回读核验 ZIP、清单和 Release 提交。实际版本、摘要与发布结果以忽略目录 `.runtime/plugin-releases/0.3.4/` 中的 manifest 和 published.json 为准。发布与桌面安装、重启相互独立。

Windows 桌面的实际安装、PowerShell 路径与原生统计仍待实机验收；本次发布不改动运行中的桌面、业务数据或全局 Shell 配置。发布前的 macOS 及合成环境验证不能替代 Windows 实机验收。
