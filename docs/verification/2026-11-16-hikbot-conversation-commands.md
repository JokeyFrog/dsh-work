---
status: evidence
updated: 2026-11-16
---
# 项目通道对话关联与切换

## 需求与实现

用户要求在项目设置已有四条通道命令中增加对话关联和切换，并明确仅在当前项目内切换。基线为从远端 `origin/develop` 建立的任务分支 `codex/hikbot-conversation-commands-20261116`，初始提交 `102bad7`。

普通项目通道此前由项目助理整理或答复，未绑定具体原生对话；主控通道进入主控原生对话。本次增加 `/bind [对话编号]`、`/switch [对话编号]` 和解除参数 `/bind off`，保留待办命令。设置展示六条命令、当前对话及路由说明。原生续聊沿用对话模型、工具、CLI 与历史，只同步本次输入的最终答复；稳定原生请求与持久回执避免重复投递改投新对话。

实现提交为 `f4faa9986d339c04a61e4eb84af2a94e7ddc1111`；后续验收记录提交仅补充这一提交引用及重新导出的文档图。

## 验证

原始输出、SDK 摘取和浏览器截图保存于本工作区忽略的 `.runtime/channel-commands/`、`.runtime/verification/work-surface/`。

| 检查 | 实际结果 |
| --- | --- |
| `pnpm test` | 999/999 通过；新增关联、切换、解除、持久恢复、身份与项目边界、原待办命令、主控分流、重复与中断恢复、迟到输出、原生模型和工具保持、忙碌拒绝、可取消等待及流式事件开销回归。 |
| `pnpm run build` | 类型检查、宿主与客户端构建通过。 |
| `pnpm run test:copy` | 1 项通过。 |
| 安装的 DSH / Electron 执行 `tests/dsh-channel-contract.mjs` | 通过；真实 SDK Session、Cordis 注入及隔离原生对话续聊和稳定请求恢复，原生模型、工具未被替换。 |
| 安装的 DSH / Electron 执行 `tests/dsh-controller-contract.mjs` | 通过；既有主控压缩、持久回放、上下文与模型接口保持。 |
| 既有浏览器入口 `tests/work_surface_browser.py --channel-commands-only` | 在 1920×1080 视口通过 9 项检查，页面错误为零；保留四条命令、增加两条命令、键盘展开、命令保持单行、未关联说明、当前对话、解除说明、云端保持和无横向溢出。 |
| Home 工作区绑定检查 | `python3 scripts/check_projects.py --checkout worktrees/workbench/hikbot-conversation-commands` 通过。 |
| CodeGraph 重建、`audit --strict-all`、文档图导出 | 通过，当前本地引用缺口为零。 |
| `git diff --check` | 通过。 |

用户补充截图指出命令在右侧仍有空白时换行。原 `.command-list` 将命令列固定为 100px；现改为 `max-content minmax(0, 1fr)` 并保持命令单行，沿用原主题、字号和行距。最终截图 `channel-conversation-commands.png`、`channel-conversation-selected.png` 已目视复核。

## 运行边界

本轮不重载正在运行的 DSH，不发送真实 HikBot 消息，不对既有业务对话提交测试输入。安装 SDK 使用隔离的内存会话和合成答复；浏览器使用项目既有 fixture 服务。实际通道收发及真实模型续聊待插件正常重载后验证。
