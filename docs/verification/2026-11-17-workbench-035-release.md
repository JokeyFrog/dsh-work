---
status: evidence
updated: 2026-11-17
---
# 工作台 0.3.5 发布

用户要求发布包含 Codex 原生输入边界修正的插件。任务以远端 develop `67eff0a7cde715d82154b562ec9541745b95d7c7` 为基线，已发布稳定版为 0.3.4；本次同步 package.json 与 npm 锁文件至 0.3.5。

本版包含 [MR !142](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/142) 的输入边界修正：DSH 转交用户输入及附件，项目规则、技能、MCP 和会话历史由原生 Codex 管理。之前通过 1149 项测试、构建及真实 CLI/DSH SDK 与合成模型的验证，具体边界见[输入验证](2026-11-17-codex-native-input.md)。Home 的多项目 MCP 配置独立接入，不包含在本插件包中。

## 发布与验证回执

版本准备经 [MR !143](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/143) 合入 develop。[Release 0.3.5](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/workbench-v0.3.5) 与标签指向源码 `6ff3c1d7998d40956134c93c4380edfb74f24e7b`；ZIP 为 58,428,868 字节，SHA-256 `35ed1ebbb18cccf16bb1cafa003e1f9df2a7bd49a4a99d65f462755e0806f65b`。清单声明 Windows x64/ARM64 和 macOS x64/ARM64。

发布前 1149/1149 项测试、构建、文案和 CodeGraph 严格审计通过；`release:prepare` 在最终干净提交重新执行测试、构建和文案检查。实际 ZIP 经生产更新器隔离安装，模拟数据和配置保留，随包 Windows 投屏程序摘要、macOS 双架构登录组件及 Windows 验证入口通过。上传限速 8000 kbit/s，远端 ZIP 和清单逐字节回读，Release 源提交一致。

使用生产更新器实际从远端发现 0.3.5，并从模拟 0.3.4 profile 下载和安装，数据及模型配置保留。该测试在 macOS 上以 win32-x64 目标校验清单兼容，不代表 Windows 实机运行。日志和回执保存在忽略目录 `.runtime/release-035/`，发布包和 `published.json` 在 `.runtime/plugin-releases/0.3.5/`。

运行中的桌面不会因发布自动重载。Windows 桌面及真实业务模型的本版验收尚未执行。
