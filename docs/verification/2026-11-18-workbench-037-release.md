---
status: evidence
updated: 2026-11-18
---
# 工作台 0.3.7 发布与本机更新

用户要求发布上一轮已合入的记忆中心与 Codex、DSH 会话隔离修复，并更新本机 DeepSeek Harness。发布内容及功能验证见[会话隔离验证](2026-11-18-harness-memory-isolation.md)。

[Release 0.3.7](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/workbench-v0.3.7) 对应 develop 提交 `68ba58562c1c599942a4614061cd996fb32c45de`。发布 ZIP 为 58,464,470 字节，SHA-256 `b2dbcf7b2a843b292bcdf6be0c44246039ffce353d0b4659c73598c989f82fc9`。发布脚本按 8000 kbit/s 上传并回读 ZIP、清单及 Release 源码提交。包声明 macOS 与 Windows 的 x64、ARM64 四个目标。

发布门禁包括 1,158 项自动测试、类型检查、构建、文案检查，以及真实 DSH SDK 和 Codex CLI 的合成对接。发布前修正了打包验收对新增会话投影的识别，实际发布包的加载、默认答复配置与草稿保留检查通过。生产更新器从远端 Release 完成隔离 profile 下载、校验和安装，合成数据及其他配置保留。

本机先暂停同步。暂停使当时一轮正在进行的主控整理结束为暂停相关错误，恢复同步后主控重新开始处理。确认无运行或排队的项目执行后，正常退出 DSH 并完成停机备份。备份与原始状态、凭据文件、profile 关键配置及 3,888 个会话文件摘要一致。

通过生产更新器安装并重新启动后，工作台界面显示 0.3.7，原生插件管理确认唯一实例已安装并启用。发布 ZIP 的 9,515 个文件与安装目录逐项校验一致。账号、profile 其他配置、9 个项目、244 个事项、120 条执行、81 条回复、22 条发送记录、94 个聊天及全部已核对会话前缀保留。恢复同步后，核对时有 65 条到期消息从活动集合移入归档，均与备份逐条核对完整一致。同步已恢复，主控重新进入处理状态。工作台回滚入口和原 0.3.6 目录保留。

原始校验和备份位于本次 worktree 的 Git 忽略目录 `.runtime/release-037/` 与 `.runtime/environment-operations/workbench-release-037-20261118/`。本轮未向真实对话发送验收消息。Windows 桌面实机与真实项目安装对话未在本机发布验收中执行。
