---
status: evidence
updated: 2026-11-11
---
# Work 中性聚焦样式验收

结论：PASS（源码、构建、本地隔离浏览器）；真实 DSH 未部署或重载。

## 范围与实现

用户要求全面清除编辑框及其他控件选中时的蓝色矩形增强效果。本次没有关联的计划或待办 Issue；`glab issue list --per-page 40` 返回无开放 Issue。以用户截图、当前样式规范及当前源码定界。

- 公共主题清除聚焦外轮廓，包括浏览器为可聚焦滚动区域提供的默认框。输入、搜索与编辑区使用现有中性边框；键盘按钮使用中性背景，链接使用下划线，保留焦点及操作逻辑。
- 宿主的 Work / DSH 切换、项目侧栏、账号区、主控历史及投屏弹窗清除蓝色聚焦框与聚焦阴影。Work 模式下也覆盖宿主原生按钮等控件，退出 Work 后退出整页覆盖。选择器使用插件自身的模式标记，不依赖宿主私有样式类。
- 待办勾选改用统一中性选中底色；普通消息和引用消息取消定位蓝边。删除不再用于样式的 `focused` 类，保留 `data-focused` 驱动现有滚动定位。
- 页面层内失效的搜索、编辑区和折叠摘要外框规则全部删除，聚焦入口统一到公共主题。

涉及源码：[公共主题](../../web/theme.css)、[页面样式](../../web/style.css)、[消息页](../../web/messages.tsx)、[宿主客户端](../../src/client.js)。浏览器检查沿用[现有入口](../../tests/work_surface_browser.py)及[草稿回归](../../tests/reply_suggestions_browser.py)。

## 验证命令与结果

在本机 Node.js v24.15.0、现有 `.runtime/ui-venv/bin/python` 与 Chromium 下验证。所有浏览器服务均是隔离合成 fixture；默认窗口为 1920×1080。

| 实际入口 | 结果 |
|---|---|
| `pnpm build` | PASS，含类型检查、前端与宿主构建 |
| `node --import tsx --test tests/client.test.mjs tests/cast-client.test.mjs` | PASS，28 项 |
| `tests/work_surface_browser.py --base-url http://127.0.0.1:4374 --styles-only --native-theme-css .runtime/ui-style/native-theme.css --native-controls-css .runtime/ui-style/native/dsh/node_modules/@deepseek-ai/dsh-web-frontend/dist/assets/index-BNyAYEM7.css` | PASS，32 组，0 页面异常；303 次页面控件聚焦；宿主原生 CSS 对比通过 |
| `tests/work_surface_browser.py --base-url http://127.0.0.1:4375 --reply-suggestions-only` | PASS，8 组；Tab 采用、清空恢复、明暗主题等原有流程 |
| `tests/work_surface_browser.py --base-url http://127.0.0.1:4376 --cast-only` | PASS，7 组；初始焦点、Tab / Shift+Tab、Escape 与中性下划线提示 |
| `tests/work_surface_browser.py --base-url http://127.0.0.1:4377 --message-scroll-only` | PASS，8 组；消息定位及阅读位置保持 |

服务启动均通过 `.runtime/ui-venv/bin/python .agents/skills/webapp-testing/scripts/with_server.py --server 'node --import tsx tests/browser-fixture.ts' --port <端口> -- .runtime/ui-venv/bin/python <上述浏览器入口>` 管理；样式、投屏、滚动分别设置 `FIXTURE_CONTROLLER=1 FIXTURE_PORT=<端口>`，草稿设置 `FIXTURE_REPLY_SUGGESTIONS=1 FIXTURE_PORT=4375`。

样式检查覆盖消息、主控、待办、执行记录、项目、日历、云文档、HikBot、设置及项目设置；明暗主题下逐一聚焦可用控件并检查自身和父容器没有外轮廓，实际点击搜索及编辑区并输入文字。另检查宿主页面、键盘返回按钮、状态弹层、批量弹窗及上传入口；900、620、390 像素宽度下检查排布。人工复核明暗输入、编辑区、项目侧栏及窄屏截图，无蓝色矩形、布局溢出或文字裁切。

原始日志位于 `.runtime/verification/focus-{build,client-tests,styles,replies,cast,scroll}.log`。截图和结构化结果位于 `.runtime/verification/ui-style/`、`.runtime/verification/work-surface/` 及 `.runtime/verification/cast-client/`，均为 Git 忽略的本地证据。

补充检查：`git diff --check`、`node scripts/codegraph/bootstrap.mjs`、`node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`。全部 PASS；知识审计为 0 阻断引用、0 本地缺口，文档图已刷新。

## 修改文件

- `web/theme.css`、`web/style.css`、`web/messages.tsx`、`src/client.js`。
- `tests/work_surface_browser.py`、`tests/reply_suggestions_browser.py`。
- `docs/ui-style.md`、本验收记录。
- `codegraph/knowledge/current/work-surface.md`、`codegraph/knowledge/sources/project-source-map.md`、`codegraph/knowledge/history/20261111-neutral-focus.md`、`codegraph/snapshots/documents.jsonl`。

## 边界

回归范围为共享视觉状态、宿主导航、弹窗、消息输入及定位。本次没有修改服务端、协议和业务处理逻辑，未重复运行全部服务端单元测试。真实环境未部署、重载或对外发送消息；运行中的 DSH 需后续按环境契约加载新版后才生效。


## 同步最新 develop 的合入复核

用户随后授权合入 develop。本次同步基线为 `71f6c5c`，原实现提交为 `ca42a40`；此前引用消息提交已经由 MR !24 合入，不重复作为本次变更。仅项目源映射和生成文档图产生冲突，源映射保留双方条目，生成文档图按合并后的全部源文件重新导出，业务代码无冲突。

- `pnpm build`：PASS。
- `pnpm test`：PASS，732 项，0 失败。
- 原 `--styles-only` 命令在合并树上重新执行：PASS，32 组，0 页面异常，已复核搜索和待办截图。代码图 bootstrap、文档严格审计、导出及差异检查全部 PASS。
- 原始日志：`.runtime/verification/focus-merge-{build,tests,styles,bootstrap}.log`。

本轮仍未部署或重载真实 DSH。
