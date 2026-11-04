---
status: evidence
updated: 2026-11-04
---
# Work 菜单与主控图标验证

结论：PASS（本地实现、构建和浏览器验证）；真实 DSH 重载未执行。

基线 `692fac4`，分支 `develop`，amr-test-work 0.2.0 / DSH 0.2.1-rc.5。验收范围来自用户截图及两项要求：插件菜单名称前有与原生菜单一致的图标；项目区主控有专属简约图标，并与项目目录行对齐。`glab issue list --per-page 50` 无开放 Issue，无已关联计划。根指引引用的集成标准与本地检查文档缺失，采用当前源码、宿主公开组件及仓库现有本地验证入口。

## 实现

- 消息、待办和更多中的六个页面均使用宿主公开的 Regular 图标；更多使用原生 `MenuItemButton.icon`，常驻入口遵循宿主传入的 16 / 18 px 尺寸。折叠时以图标替代原来的两字占位，待办新增角标继续显示。
- 主控使用 `IconAgentPresetOutlineRegular`；34 px 行高、16 px 图标、6 px 间距及图标色与项目文件夹行一致，名称保留为“主控 Agent”。
- 切回 DSH 继续转发原生图标插槽。业务路由、状态格式、会话内容、派发和消息权限未调整。

## 验证命令及结果

| 命令或检查 | 结果 |
|---|---|
| `pnpm typecheck` | PASS |
| `pnpm test` | PASS，226 项，0 失败 |
| `node scripts/build.mjs` | PASS，宿主、客户端与前端产物构建完成 |
| 通过安装的 Electron 只读提取宿主前端 bundle，并核对客户端导入的图标导出 | PASS，13 个原生图标均存在，包括新增的 8 个图标 |
| `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4347 pnpm test:browser` | 隔离浏览器服务启动成功，无真实业务请求 |
| `.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4347 --sidebar-init-only` | PASS，6 项组合检查，0 页面异常，1920×1080 |
| `node scripts/codegraph/bootstrap.mjs` | PASS，代码图刷新完成 |
| `node scripts/codegraph/knowledge.mjs audit --strict-all` | PASS，0 本地引用缺口 |
| `node scripts/codegraph/knowledge.mjs export` | PASS，文档图已刷新 |
| `git diff --check` | PASS |

浏览器覆盖三次冷挂载、每次三次 DSH/Work 往返、消息页打开、两个常驻图标、六个更多菜单图标、主控设置与原生会话入口、主控图标和文件夹的横向位置及文字起点、34 px 行高、展开 16 px / 折叠 18 px 图标、待办角标和无横向溢出。人工复核展开、更多菜单、折叠截图。

首轮主控打开断言因隔离数据未提供 `chatSessionId` 失败；限定本用例的导航响应补入合成会话编号后通过，未改变运行代码。常规完整页面回归未重跑，本轮选择与侧栏改动直接相关的浏览器入口。

日志及截图保留在 Git 忽略的 `.runtime/sidebar-icons/`，截图保留原文件名：`sidebar-icons.png`、`sidebar-icons-more.png`、`sidebar-icons-collapsed.png`、`sidebar-initialization.png`。浏览器使用实际客户端适配器和构建页面，宿主组件与图标为契约替身，不能等同于真实 DSH 的视觉验收。本轮未安装、重启或重载真实应用；当前运行中的应用需重新加载客户端后生效。

## 修改文件

- 运行实现：`src/client.js`。
- 本地验证：`tests/browser-shell.tsx`、`tests/client.test.mjs`、`tests/work_surface_browser.py`。
- 验证与知识：本报告、`codegraph/knowledge/current/project-assistant.md`、`codegraph/knowledge/sources/project-source-map.md`、`codegraph/knowledge/history/20261104-sidebar-icons.md`、`codegraph/snapshots/documents.jsonl`。
