---
status: evidence
updated: 2026-11-18
---
# 工作台 0.3.9 发布验收

[Release 0.3.9](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/workbench-v0.3.9) 于 2026-11-18 发布，指向 develop 合入提交 `d7c8aac994a67eea2b415559a2c323cf06d619f6`。包为 58,473,294 字节，SHA-256 为 `def39bf45f3b4e99a40b9ddb2e4639691917914984f1530b87de13a4adbd6240`。ZIP 和清单按 8000 kbit/s 上传并完整回读，Release 引用的提交、清单和 ZIP 一致。包声明 macOS 与 Windows 的 x64、ARM64 四个目标。

0.3.9 汇集主控进展冷恢复、暂停启动后首轮记忆查询及 Codex 回复持久化三项修复。构建、1158 项自动测试、文案、DSH SDK 和原生 Codex CLI 契约通过。发布包经过生产更新器的隔离安装、插件加载、配置和数据保留、主控答复默认值、Windows 投屏摘要及 Mac 双架构辅助程序校验。更新器还从真实 GitLab Release 发现 0.3.9，并在独立临时 profile 下载、校验及安装至待重启状态。

本机上一次实际加载的是包含这些修复的 0.3.8 源码提交 `baedd4b1d845`。该源码版的真实主控目录查询、Codex 原线程续聊和旧会话修复见[历史验收](2026-11-18-controller-session-recovery.md)。本次发布后核对其安装入口仍指向该提交，工作台同步处于开启状态。

已损坏的旧历史需要在备份后单独恢复。本机受影响历史已在此前完成修复。Windows 桌面实机验收未执行。发布过程、安装契约和远端更新隔离验证的原始记录位于本次 worktree 的 `.runtime/verification/`，ZIP、清单和发布回执位于 `.runtime/plugin-releases/0.3.9/`。


## 本机安装验收

按用户要求，本机由生产更新器从已发布的 0.3.9 下载并安装，安装入口指向 `~/.dsh/hikwork/updates/release-0.3.9-1794982187929`。正常启动后，工作台显示 0.3.9，DSH 注册为唯一启用实例。安装文件与发布 ZIP 逐项对照，9518 个文件均一致。

切换前暂停同步，等待后台整理退出。停机时原 Codex 会话追加了一条 `session/end-seed`，重新复制并核对停机备份后才安装。暂停使当时一轮后台取证取消，恢复同步后主控重新运行。账号、凭据、其他配置、项目、事项、执行、待发送草稿及已发记录与停机备份核对保留。3967 份原会话文件的内容保留在当前文件前缀中，主控、Codex 及 AWS 会话经宿主持久化读取器冷恢复，原 Codex 对话在界面可见，模型和只读权限保持。恢复同步后 4 条到期消息移入归档，与备份逐条一致。

同步已恢复且账号状态 verified。原 0.3.8 构建、运行中备份和停机备份均保留，部署锁已释放。备份及原始验证记录位于本次任务工作区的 `.runtime/environment-operations/backup/` 与 `.runtime/verification/`。
