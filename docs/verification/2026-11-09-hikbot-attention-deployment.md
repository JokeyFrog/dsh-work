---
status: evidence
updated: 2026-11-09
---
# HikBot 关注提醒合入与本机部署

用户要求合入 develop 并部署插件。已将 `d66ae74` 合入 develop，部署来源为包含合并结果的 `fa3f42b0fa476d38f564066da4d08fe2c195dd92`。源码工作区和发布工作区分离。合并冲突仅涉及生成的文档图，核对合并后的文件与认证组件后重新导出。

## 本地验证

| 检查 | 结果 |
| --- | --- |
| 合并后 `pnpm test` | 435 项通过 |
| 合并后及独立发布目录 `pnpm build` | 通过，包含类型检查 |
| 已安装 Electron 运行 `tests/dsh-channel-contract.mjs`、`tests/dsh-controller-contract.mjs`、`tests/dsh-plugin-contract.mjs` | 通过；覆盖通道、主控上下文及插件注册的隔离契约 |
| 发布目录认证组件摘要、可执行权限和 `getVendorBinaryPath()` / `execVendor(['login', '--help'])` | 通过 |
| `node scripts/codegraph/knowledge.mjs audit --strict-all` 和 `export` | 通过 |

公司 npm 镜像连接重置，未从镜像完成 `npm ci`。改用本机上一个已安装发布目录的依赖，核对两份 `package-lock.json` 摘要一致，并以 `npm ls --depth=0 --offline` 核对顶层版本。发布目录单独构建，宿主产物摘要与合并验证构建一致。

## 本机验收

旧版插件从 `8536409386ed` 切换至独立发布目录 `fa3f42b0fa47`。退出前无 queued/running/unknown worker；主控正在处理后台消息。正常退出后备份插件构建、DSH profile、工作台数据和会话，之后通过安装脚本切换，确认 profile 只有安装路径发生预期变化。重启后原生插件列表显示 `dsh-amr-test-work` 已启用，Work 页面可用，HikBot 显示在线，主控继续处理后台消息且未显示处理错误或通知错误。

停机备份与重启后记录按 ID 对照，6 个项目、156 项待办、31 条运行和 4,785 条消息全部保留，账号、主控、会话和暂停设置保留。发布清单中 23 个文件摘要与实际安装目录一致，旧版进展通知无待发条目。备份、构建记录、安装记录和脱敏验收存放于 Git 忽略目录 `.runtime/environment-operations/hikbot-attention-20261109/`，依赖和合并检查日志存放于 `.runtime/hikbot-attention/`。

后台真实消息轮次与 HikLink 客户端内的新提醒格式尚未单独验收；合成场景和离线窄屏格式验证见[关注提醒验收](2026-11-09-hikbot-attention.md)。
