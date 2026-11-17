---
status: evidence
updated: 2026-11-17
---
# Windows Codex 环境与原生运行统计

基线为实际远端 develop `ab6c9f6e38e6c49b165766939980eb67761b9e4d`；分支 `codex/codex-windows-runtime-metrics-20261117`。用户提供 DSH 插件 0.3.3、Codex CLI 0.169.0 的 Windows session 日志，要求实施检查建议、补齐原生运行参数显示，并支持自动发现和手动选择 PowerShell。

## 附件证据

`dsh-session-session-0bb9f439-d97a-4e04-abf5-cd39f76511e4.zip` 内 session.v4.jsonl 有 538 行、54 次 commandExecution 开始、53 次完成，其中 7 次 exit 1、46 次 exit 0。外层 54 次使用 WindowsApps 的 pwsh.exe；第 523 行是模型生成的旧 powershell 子调用报 ParserError，第 530 行切到 pwsh 后截至导出尚无完成回执。不能据此判断 CLI 崩溃。官方 0.169.0 [shell_detect.rs](https://github.com/openai/codex/blob/rust-v0.169.0/codex-rs/shell-command/src/shell_detect.rs)按 PATH 查 pwsh，不能等同于 Windows Terminal 默认配置或最新版本排序。

另见 apply_patch 管道/批处理参数转义失败、Python GBK 解码失败、串行校验被最后成功命令覆盖退出码，以及长期服务输出被 Out-String 缓冲。插件新增环境选择与 UTF-8 子进程环境；其余以每轮 Windows 运行提示约束，保持 Codex 原生执行，不对模型工具或命令做代理改写。恢复历史、已有 developer instructions、权限和原生工具能力保留。

## 实现与验证

- [环境服务](../../src/codex-runtime.ts)：版本比较、WindowsApps 别名解析、稳定版优先、手动路径验证/原子保存、失败保留及子进程 PATH/UTF-8；[设置页](../../web/codex-runtime.tsx)支持重新检测、手动路径和刷新后恢复。
- [原生适配器](../../src/codex-harness.ts)：下一轮 Shell 变更重建进程并 resume 同一线程；不终止在途回合；记录所选模型/effort、CLI userAgent、Shell 和权限。恢复期间旧 tokenUsage 的回归先失败（2 条旧通知进入新轮），加入原生 turn 边界后通过。
- [统计采集](../../src/codex-metrics.ts)和[桥接器](../../src/dsh-codex-bridge.ts)：累加同轮全部请求、去重、恢复/分支前缀隔离、子线程延后归属；旁路 SSE 计时不包含工具等待。请求/响应原字节及请求头在观察器抛错时仍保持，bounded frame 缓冲不会保留无界输出。
- 实际 Codex 0.169.0、安装 DSH SDK 0.2.2-rc.2、Node 24.15.0、macOS arm64 配合回环合成 Responses 完成两次原生请求：DSH 最终 usage 与持久投影均为 **720 token**（原实现仅最后一次 360），1 轮 2 步。上下文由 CLI 返回 **124518**（模型配置 131072 的 95%），当前使用 360；读取文件、原生 Skill、权限映射、Steer、取消、附件与续聊原有契约一并通过。此为真实 CLI/SDK、合成模型，不是业务 API 实测。
- 浏览器统一入口在 **1920×1080** 使用实际安装的 ActivityPill/UsagePill/ContextMeter：真实 driver 日志重放显示 720 tok；合成样例验证 6 轮 88 步、32 tok/s、7.7M tok、89% 缓存、26% 上下文、详细/紧凑偏好、弹窗及切回原生读数。设置自动/手动切换、保存/重载、坏路径保留、重新检测通过。另复验聊天 verbose/standard 的 live、settled、closed、replay 顺序与最终回答去重。
- 实际 Cordis 通道契约注册真实 session projection 服务，校验新设置接口 owner/guest 权限、无效配置拒绝及插件生命周期；通过。

最终 `pnpm test` 为 **1147/1147**，`pnpm build`（含类型检查与宿主、客户端、页面、Windows 验收入口）通过；CodeGraph bootstrap、严格 audit 和 export 通过。原生聊天审查入口的计划/MCP 进度、图片、秘密问题及表单交互复验通过。原始执行日志归档在忽略的 `.runtime/verification/codex-runtime/`，原生回执在 `.runtime/native-chat-compat/native-evidence.json`；截图与浏览器结果在 `.runtime/verification/work-surface/`。原生速率数值来自合成 provider 的本机时序，仅用于确认测量链路，不是模型吞吐基准。

## 适用边界

Windows 版本枚举、路径与环境由可执行回归覆盖，当前机器是 macOS，尚未重新在 Windows 10 / DSH 0.2.2-rc.3 桌面加载本次代码。已更新 `node scripts/verify-windows.mjs --full-access`：临时项目实际核对原生 Shell 的版本/路径/UTF-8、手动设置、同线程续聊及文件回执；此入口没有在本轮冒充实机通过。PowerShell 自动模式只发现已安装版本，不下载软件。旧日志缺少解码时间无法补算速率；Windows 提示是模型行为指导，不能保证旧项目脚本自身兼容或所有模型命令都正确。

本轮源码交付，不发布 Release、不安装/重启用户桌面、不改系统 Shell/全局 Codex 配置，也不发送业务消息。

实现提交为 `bae7daa07c6c0b4b82c5d80b3ca6df4ae6513360`，任务分支已推送；交付入口为 [MR !138](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/138)，目标 develop。MR 关联后的变更仅补充文档与导出快照。
