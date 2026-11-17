---
status: evidence
updated: 2026-11-17
---
# 工作台 0.3.6 发布

用户要求发布已合入的 Codex 纯驱动及 DSH 接入展示修复，并更新重载本机插件。Codex 对话由用户自行验证，本轮不代发测试消息。

版本准备基于 develop `a8f070361fed16faf262797939b3535d323abcdb`，包含 [MR !146](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/146) 的五项修复。源代码、真实 CLI/DSH SDK 的合成联调、1153 项测试及浏览器回放见[修复验证](2026-11-17-codex-native-boundaries.md)。本版仅更新版本号、锁文件及发布记录；实际发布、安装与重载结果以随后记录的回执为准。

## 发布与本机验收

版本准备经 [MR !147](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/147) 合入 develop。[Release 0.3.6](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/workbench-v0.3.6) 与标签指向源码 `3f832fb1e3ef735ebd44fdc188f1f5d92e232fc1`，包含 !146 的全部修复。ZIP 为 58,445,904 字节，SHA-256 `e97b672fe31d9ff2082ec5e9acb07a4455aa5c4c40d0ada0c727e3028c0e7b10`，清单声明 macOS x64/ARM64 及 Windows x64/ARM64。按 8000 kbit/s 限速上传，ZIP 与清单远端回读、Release 提交核对通过。

发布构建执行 1153 项测试、构建与文案检查；已安装 DSH SDK 的插件识别、主控和通道隔离契约通过。生产更新器在隔离 profile 实际发现、下载并安装远端 0.3.6，保留测试数据及其他配置。

本机从 0.3.4 正常退出并完整停机备份后，用生产更新器发现和校验 0.3.6，再重启 DSH。工作台实际显示 `v0.3.6`，原生插件管理读取到唯一、已安装且启用的条目；加载链接指向对应发布目录，9512 个包内文件与发布 ZIP 逐项一致。DSH 新进程恢复工作台和消息同步。

停机前后账号、desktop profile 其他配置、9 个项目、235 个事项、101 条执行、77 条回复、19 条发送记录及 3200 个会话文件内容前缀核对保留。三个超过 15 天的旧消息在同步时从活动记录移入归档，已与停机备份中的原记录逐条核对一致；没有人为删除数据。原 0.3.4 安装目录、回滚链接和完整备份保留。备份大小 4,049,174,528 字节，SHA-256 `df45da68b6493c49f311909a5b6b654c13a9f9453d606da744efd8af429ff208`，校验和归档结构均已验证。原始记录在 Git 忽略的 `.runtime/environment-operations/workbench-release-036-20261117/`。

本机未代发 Codex 测试消息；按用户明确要求，真实 Codex 对话及其展示交由用户自行验证。Windows 实机、真实多代理与图片生成服务未由本轮 macOS 发布验收覆盖。此前合成 CLI/SDK 与浏览器事件回放只证明各自记录的范围。
