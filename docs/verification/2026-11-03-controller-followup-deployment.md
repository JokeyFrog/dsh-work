# 后续回复修复本机升级

2026-11-03，用户明确要求“升级到本地 dsh”。部署源码 develop / 35bbe6b，目标 macOS arm64 / DeepSeek Harness 0.2.1-rc.5。插件版本仍为 0.2.0，按源码和构建摘要识别此次修复。

## 升级与保留

旧应用 PID 19885、后台 19909 正常退出；新应用 PID 80228、后台 80258 启动。安装链接仍指向本仓库。重新构建 lib/index.js、lib/client.js、dist 及本机登录组件，agent 使用所选源码。宿主应用与 SDK 保留。主控工作区 AGENTS.md 与 controller-chat.md 一致；结构化整理按当前安装根目录读取 controller.md。

构建前备份旧 lib/dist/agent，退出后备份 hikwork、sessions 和 desktop profile。备份与校验记录存于忽略目录 `.runtime/environment-operations/followup-35bbe6b/`，持久数据备份目录 0700、文件 0600。初次退出检查发现进程仍在收尾，后续确认完全退出后才备份数据、安装并重启；未覆盖运行态数据。

profile 的 package.json、cordis.patch.yml 与备份逐字一致。原项目、124 项待办、执行记录保持；66 份原会话文件的原始字节前缀全部保留。未启动 worker、未手工修改待办或触发群内发送。原有自动整理与通道配置继续运行。

## 验证

- `pnpm test`：171/171 通过。
- `pnpm build`：类型检查和宿主、客户端、页面构建通过。
- `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-controller-contract.mjs`：通过，安装 SDK 与合成模型契约。
- 同一入口执行 `tests/dsh-channel-contract.mjs`：通过，真实 Session 记录与恢复契约。
- `pnpm run install:dsh`：通过，链接与配置核对一致。
- 真实 Work 待办页可打开，截图中的原事项及其 ID 保留。
- 重启后主控自动从 idle 进入 running，error/noticeError 均为空；退出期间遗留的通知错误已在新一轮清除。

## 验收边界

安装、重启、数据保留与页面检查通过。记录时主控仍在处理新批次，截图待办尚未吸收后续回复；真实模型的原位更新结果尚未验收，不将本地回归和运行中状态当成该结果已完成。未再次触发强制压缩、轮换或人工验收消息，以免影响正常队列；这些能力本轮由安装 SDK 契约验证。未回滚或清理备份。
