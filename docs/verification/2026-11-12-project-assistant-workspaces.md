---
status: evidence
updated: 2026-11-12
---
# 新建项目不再创建助理工作区

用户反馈 DSH 侧栏仍自动出现“项目名 · 助理”，要求清理不再需要的创建逻辑。范围为 amr-test-work 0.2.0；从已核对的远端 develop `f4a93eafed1b8a1d6d9bc69a634c60af0f472877` 建立 `codex/remove-project-assistant-workspaces-20261112`，实现随本记录提交。

## 实现

- 本地、云端普通项目创建不再调用宿主 openWorkspace，不复制助理指令。账号隔离的项目数据目录继续保存 MEMORY.md 及按需产生的 CHAT.json。
- 普通项目的消息整理及 Bot 问答改为已有的无工具模型接口，无需工作区或新建原生会话；继续校验结构化输出并保留问答历史。
- assistant.workspaceId 改为可选，旧状态格式 v2 和已有工作区关联兼容；旧助理名称同步、历史会话及主控工作区保留。本地新建对话仍使用目标项目，没有历史本地工作区的云端项目不显示本地新建按钮。

## 验证

| 检查 | 实际结果 |
| --- | --- |
| 新增行为断言在原实现运行 | 本地与云端创建均失败于调用 openWorkspace，复现用户报告。 |
| pnpm test | PASS，745/745；包含不创建工作区、项目记忆、模型更新、旧工作区兼容和无原生会话的消息整理与 Bot 问答。 |
| pnpm run build | PASS，含 TypeScript 检查、宿主、客户端及页面构建。 |
| 浏览器 | PASS；实际新增本地项目后确认无助理工作区关联，本地原生新建对话仍指向目标，云端无本地新建按钮，旧助理会话可打开。无页面异常，截图已核对。 |
| CodeGraph 严格审计、导出和重建 | PASS；代码索引已重建，文档引用缺口 0、阻断 0、导出完整性 ok。 |

原始测试及构建日志位于任务工作区忽略目录 `.runtime/verification/project-assistant/`。浏览器使用 `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4347 pnpm run test:browser` 启动既有 fixture 服务，再以 `.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4347 --project-assistant-only` 验证；截图及结果保留于 `.runtime/verification/work-surface/`，统一读取 Home 的 1920×1080 视口。云端界面通过合成导航记录验证，云端真实创建逻辑由服务端回归覆盖。

首次浏览器启动因新安装的 Playwright 1.65.1 对应 Chromium 未缓存而失败，随后在任务虚拟环境改用与本机缓存匹配的 Playwright 1.63.0 完成验证。知识严格审计首次发现工作树没有 Git 忽略的认证组件；从现有发布目录复制原认证二进制到任务工作树后重新验证，不修改真实安装、登录态或历史验收原文。

## 边界（源码阶段）

本轮只修改、验证和提交源码，未推送、合入、部署或重启真实 DSH。未移除截图中已有的助理工作区、历史目录或会话，未发送任何业务消息。真实模型服务和实际 DSH 新建项目未联调，不能由隔离回归推断通过。

## 合入前整合

用户随后明确要求“合入develop并重载dsh”。已整合远端 develop 的 `78d1ec47d2de26460047d47bc3988331945a7e57`，保留其近期推荐回复改动；知识源映射保留两边条目，文档图重新导出。整合版 760/760 项测试、含类型检查的构建、四项安装 DSH 0.2.2-rc.2 SDK 契约和既有浏览器入口的项目创建/本地对话/云端入口/旧助理会话检查全部通过。实际合入与运行验收另行记录。

后续已通过 !40 合入并从 develop 的 4bb5acef0559 完成真实 DSH 重载，见[发布验收](2026-11-12-project-assistant-workspaces-deployment.md)。上方“源码阶段”边界保留该阶段原始事实，不代表最新运行状态。
