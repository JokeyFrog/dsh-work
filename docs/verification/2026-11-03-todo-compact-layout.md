---
status: evidence
updated: 2026-11-03
---
# 待办对齐与紧凑布局验证

结论：PASS（实现与本地浏览器验证）。适用工作台 0.2.0；基线 `b72e172`。范围来自用户截图及要求：修正第一行选择框偏上，压缩行间距、单行宽度与留白。`glab issue list` 没有开放 Issue，无关联计划。根指引中的 local-checks 文档缺失，采用 package.json 已有本地入口。

## 原因与实现

- 原 `.todo-card:has(details[open])` 对任意层级展开区生效。子详情保留 open 时，即使外层收起，卡片仍顶部对齐，选择框与标题中心相差约 10.5px；展开卡片同样偏上。
- [待办样式](../../web/style.css) 将选择框、箭头、标题与时间锚定到摘要首行。普通及主控待办共用 28px 标题行高，折叠、展开及长标题换行均不再由详情高度决定选择框位置。删除无引用的旧主控直挂列表样式及摘要覆盖。
- 单行卡片从 70px 缩至 46px，内边距从 16px 缩至上下 8px、左右 12px；条目间距从 12px 缩至 6px。[待办页](../../web/main.tsx) 将页头、工具栏和列表统一限制为最多 1120px。标题保留 14px 字号，窄屏自动换行并将时间移到下方。

## 命令及结果

- `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4335 pnpm test:browser`：启动既有隔离模拟服务，使用生产前端产物。
- `.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4335`：修改前准确复现 10.50625px 偏差；修改后 79 项通过、0 页面异常。覆盖普通/主控待办、隐藏的展开子详情、轮询保持、长标题、键盘选择和展开、批量执行/忽略及相关页面回归。视口为 1920×1080，并覆盖 900、620、390 宽度。
- `pnpm typecheck`：通过。
- `node scripts/build.mjs`：通过。
- `node scripts/codegraph/bootstrap.mjs`、`node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`：通过；本地引用缺口为 0。
- `git diff --check`：通过。

## 证据与边界

日志：`.runtime/todo-layout-before.log`、`.runtime/todo-layout-browser.log`、`.runtime/todo-layout-typecheck.log`、`.runtime/todo-layout-codegraph.log`。浏览器截图及结果：`.runtime/verification/work-surface/`，已视觉复核 `todos-collapsed-desktop.png`、`todos-nested-collapsed-desktop.png`、`todos-long-390.png` 和 `todos-390.png`。

本次仅修改页面结构和样式，未运行服务端全量单测；由现有真实浏览器回归覆盖交互影响。未重启或操作真实 DSH 业务数据，当前已打开的真实页面尚需重新加载。本地检查时发现 `src/dsh.ts` 与 `tests/dsh-image-contract.mjs` 有其他并行改动，不纳入本次提交。
