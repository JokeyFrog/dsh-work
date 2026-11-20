---
status: historical
updated: 2026-11-20
---
# 工作台 0.3.15 发布与本机升级

本版加入侧栏对话拖拽引用、工作台刷新与主控历史同步优化，以及 HikLink 分块读取中文消息的解码修复。发布源码为 develop 的 `beed400aba133c2b4b77db01913dd417c07be95d`。[发布合并请求 !186](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/186)

ZIP 共 58,520,939 字节，SHA-256 为 `1df3a392c9a7ca6a8ba74cca0f80e1575d4bd765e0e5413f91132d1198c293e0`。ZIP 和清单按 8000 kbit/s 上限上传并回读一致。构建、类型和文案检查、单元测试、DSH 主控与通道及插件和会话引用契约、对话拖拽浏览器回归、发布包隔离安装通过。[GitLab Release](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/workbench-v0.3.15)

本机 macOS 的 DeepSeek Harness 0.2.2-rc.5 从原 0.3.14 开发构建（`3df1204`）切换到正式发布包。停机备份后通过工作台更新器安装。正常重启后，Work 侧栏显示 0.3.15，待办页已加载，插件唯一启用，原账号已验证并完成同步。9,524 个安装文件与 ZIP 逐项一致。原 9 个项目、280 个待办、140 条执行记录、5,419 条消息及 35 条回复的标识全部保留，原 6,155 个会话文件的字节前缀一致。

旧安装目录、回滚入口、停机备份与详细验收结果保存在本机。发布工作区中的验收记录为 `.runtime/environment-operations/workbench-0315/acceptance.json`。Windows 桌面实机待验。
