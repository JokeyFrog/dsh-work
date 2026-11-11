---
status: evidence
updated: 2026-11-11
---
# 待办状态数量与项目页签验收

结论：PASS（源码、构建与隔离浏览器）；未部署、重载真实 DSH。

## 范围

用户在蓝色聚焦框清理合入期间补充三项界面调整：待处理和执行中显示数量、时间下拉框删除前置“事项时间”、项目页签左侧删除项目名。当前无关联开放 Issue，以用户截图和[现有样式规范](../ui-style.md#待办状态数量与项目页签2026-11-11)定界，继续将两次界面调整共同合入 develop。

[待办页](../../web/main.tsx)直接复用 `isPendingTodo` / `isRunningTodo` 统计当前项目范围内的事项；未选项目时统计全部项目，已归并事项不重复计入，零值显示。与“需我处理”一致，按钮数量是该范围全部时间的总数，时间下拉框仍控制列表结果。无需更改后端接口或持久状态。

时间范围控件保留 `aria-label="按事项时间筛选"`，删除可见前置标签和不再使用的包装布局。三个项目页面仅删除顶部重复名称及其样式，不改变项目范围、切换入口或行内项目/来源时间。

## 修改文件

- `web/main.tsx`、`web/theme.css`、`web/style.css`。
- `tests/work_surface_browser.py`：更新带数量按钮的匹配及已删除标题的断言，沿用既有入口补充项目范围、零值、动态数量和三页切换检查。
- `docs/ui-style.md`、本验收记录、`codegraph/knowledge/current/work-surface.md`、`codegraph/knowledge/sources/project-source-map.md`、`codegraph/knowledge/history/20261111-todo-toolbar.md`、`codegraph/snapshots/documents.jsonl`。

## 本地验证

- `pnpm build`：PASS，含类型检查与前后端构建。
- `node --import tsx --test tests/todo-actions.test.ts tests/todo-status.test.ts tests/client.test.mjs`：PASS，40 项。
- `.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4378 --todo-default-only`：PASS。检查待处理 5/执行中 1，数据更新后的待处理 2、项目范围内待处理 1/执行中 0、空列表双零、与时间筛选的既有口径、三个项目页面切换、桌面/390px 及明暗截图。
- 同一浏览器入口 `--base-url http://127.0.0.1:4379 --todo-age-only`：PASS。滚动时间边界、与状态取交集、清空选择、键盘恢复焦点及窄屏不回退。
- 同一浏览器入口 `--base-url http://127.0.0.1:4380 --styles-only --native-theme-css .runtime/ui-style/native-theme.css --native-controls-css .runtime/ui-style/native/dsh/node_modules/@deepseek-ai/dsh-web-frontend/dist/assets/index-BNyAYEM7.css`：PASS，32 组，0 页面异常；十页聚焦样式及宿主原生控件对比通过，前一轮蓝框清理保持有效。

三个浏览器服务均以 `FIXTURE_CONTROLLER=1 FIXTURE_PORT=<端口>`、现有 `with_server.py --server 'node --import tsx tests/browser-fixture.ts' --port <端口> -- <浏览器命令>` 启动隔离合成服务，不接触真实 IM 或 DSH 数据。主窗口 1920×1080，窄屏 390×844。人工复核 `project-tabs-counts-{desktop,dark,mobile}.png`，三个页签前无项目名，下拉框前无可见标签，状态数量正常，页面无横向溢出。

日志：`.runtime/verification/todo-toolbar-{build,tests,default,age,styles}.log`。截图：`.runtime/verification/todo-default/`；公共样式结果：`.runtime/verification/ui-style/`。均为忽略的临时证据。

`pnpm test` 全部 732 项通过，0 失败；原始日志为 `.runtime/verification/todo-toolbar-full-tests.log`。`git diff --check`、代码图 bootstrap、文档严格审计及导出均通过，0 阻断引用、0 本地缺口。本次复用已经有效的消息草稿、投屏与消息滚动验收，没有修改这些业务路径。
