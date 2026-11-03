---
status: evidence
updated: 2026-11-03
---
# 消息范围、待办提醒与项目选择验证

结论：PASS（实现和本地验证）。适用工作台 0.2.0 / DSH 0.2.1-rc.5；基线 `28dd8cf`。范围来自本次用户四项要求；GitLab Issue 查询无结果，没有另行关联计划或待办 Issue。当前契约见 [主控](../controller.md)。

## 实现

1. [统一上下文](../../src/message-context.ts) 将消息处理范围定义为滚动 15 天，供 [消息同步](../../src/workbench.ts)、[收件箱](../../src/inbox.ts)、[待处理队列](../../src/work-progress.ts) 和 [主控](../../src/controller.ts) 共用。已引用旧消息继续保留，但不再进入新消息队列；被窗口过滤的消息仍推进成功读取区间的游标。
2. 主控原已有相关会话最近 200 条本地历史。保留排序、去除本批重复及已有待办上下文，补充 15 天过滤。普通项目与 HikBot 助理同样查询同会话最多 200 条背景，通过 [DSH 模型适配](../../src/dsh.ts) 单独提供 history；来源校验仍限制为本批消息，避免旧事项重新生成。直接 /task 指令不调用提取模型。
3. [状态类型](../../src/types.ts) 增加可选 seenTodoIds，按已有账号隔离机制保存；[查看接口](../../src/project-http.ts) 核对账号，只确认快照 ID，保留并发新增项。普通页面与宿主侧栏显示新增未查看数量，进入清零、停留自动确认、离开后恢复累计。未显示的宿主面板不保留后台 iframe 执行确认。
4. [宿主客户端](../../src/client.js) 拦截 Work 的 requestAddWorkspace 与添加快捷键，打开 [项目选择器](../../web/projects.tsx)；[页面](../../web/main.tsx) 每次打开刷新目录，支持 DSH 已打开项目或平台项目与功能 Agent，服务端仍复验目标。DSH 模式恢复原生添加目录动作。
5. 更新 [README](../../README.md)、主控文案及当前知识摘要，原生菜单保持字符串标签与现有布局，右侧独立数量角标。

## 验证命令与结果

- `pnpm typecheck`：通过。
- `pnpm test`：102 项通过，0 失败。覆盖滚动 15 天边界、保留的旧证据不重新处理、入库与收件箱过滤、历史排序及 200 条上限、普通助理历史参数、未查看数的并发确认/持久化/账号核对、原生添加入口和模式还原。
- `node scripts/build.mjs`：构建宿主、客户端、前端和本地登录程序通过。
- `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4330 pnpm test:browser`，配合 `.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4330`：生产前端和客户端适配器在本地合成服务中完成浏览器回归（51 项，0 页面异常）。覆盖 1920×1080、900、620、390 宽；新增角标累积、刷新、进入/离开、模式切换、项目及平台 Agent 选择，详见本地结果文件。
- `node scripts/codegraph/bootstrap.mjs`、`node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`：通过，文档图 44 篇 / 207 条关系，open_local_gaps=0，local_gap_gate=PASS。
- `git diff --check`：通过。

## 证据和边界

原始日志 `.runtime/message-optimizations-test.log`、`.runtime/message-optimizations-browser.log`；浏览器结果 `.runtime/verification/work-surface/results.json`，截图包括 `new-todo-badge.png`、`existing-project-picker.png`、`platform-project-agent-picker.png`，均为合成业务数据。

初次系统 Python 缺少 Playwright，改用仓库已有 `.runtime/ui-venv`；一次测试服务尚未监听造成连接失败，待启动完成后重跑。首次项目选择断言使用不匹配的 label 精确定位，改为定位实际包裹下拉框的标签后重跑。历史测试的 1970 年样本改为窗口内样本；计数测试改用独立主题，避免主控按既有规则归并同一事项。

读取本机 DSH 安装包验证 `requestAddWorkspace`、`useWorkspaceShortcuts`、`closeAddWorkspace` 及 PanelRow 插槽签名；没有修改安装包。真实 DSH 未安装/重启，真实平台目录与真实模型未联调，未执行真实发信、任务派发或远端部署。仓库缺少根指引提及的集成标准与 local-checks 文档，本轮使用当前主控契约及 package.json 检查入口。
