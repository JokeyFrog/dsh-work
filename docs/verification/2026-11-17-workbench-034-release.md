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

## 发布回执

版本准备 [MR !139](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/139) 与包验证 [MR !140](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/140) 已合入 develop。[Release 0.3.4](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/workbench-v0.3.4) 指向固定源码 `eb29712e94fb02b4ab32c76fde53f887ee3c4fe7`；ZIP 为 58,426,108 字节，SHA-256 `1873bd558ca8c8aab19125bf8f52ae6769fc935d23ede84f35f505b63bd42c42`，清单覆盖 win32 x64/arm64 和 darwin x64/arm64。

最终干净提交的 `pnpm run release:prepare` 再次通过项目测试、构建和文案检查；实际 ZIP 经生产更新器在隔离 profile 安装通过，宿主默认设置、原模拟数据和模型配置保留，Mac 双架构登录组件和 Windows 随包投屏程序摘要核对通过。`release:publish` 以 8000 kbit/s 上传，远端 ZIP 与清单逐字节回读，Release 源提交匹配。

真实更新发现及远端下载再通过生产更新器在隔离 profile 验证：0.3.3 发现 0.3.4，下载、解压、导入和切换至预期源码成功，模拟数据与配置保留。该检查在 macOS 进行，指定 win32 目标仅校验清单兼容，不能替代 Windows 运行和桌面验收。原始日志及远端回执位于本工作树忽略的 `.runtime/release-034/`，最终包和 `published.json` 位于 `.runtime/plugin-releases/0.3.4/`。
