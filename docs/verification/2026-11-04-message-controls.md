---
status: evidence
updated: 2026-11-04
---
# 消息控件布局与顶部尺寸验证

结论：PASS（源码、构建与本地浏览器）；真实 DSH 尚未重载本次调整。

基线：develop / `1b1162d0a0643012a5b15b3f87c0f4c1074a99c0`。适用 amr-test-work 0.2.0 / DSH 0.2.1-rc.5。用户提供消息栏截图，反馈搜索、全部会话及筛选控件拥挤；顶部模式 Tab 最终要求恢复上一版尺寸。`glab issue list --per-page 100` 无开放 Issue，以本轮请求为验收范围。根指引引用的本地检查文档在当前仓库缺失，采用现有构建、单元测试及本地浏览器入口。

## 设计与实现

- [消息页](../../web/messages.tsx)的搜索独占一行，完整保留占位提示；搜索和筛选相隔 8px。搜索具备独立可访问名称，三个筛选按钮使用 aria-pressed 表示选择，保留“全部 / @ 我或所有人 / 私聊”的原有范围。
- “全部会话”移至列表底部，采用整行 40px 的次级入口，数量靠右并附展开箭头；不再占用搜索宽度。顶部工具栏和底部入口不随列表内容滚走，继续打开原会话抽屉。
- [公共样式](../../web/theme.css)只为消息筛选收紧尺寸：按钮 28px、容器内边距 2px，总高 32px，原为 42px；字号仍为 14px，其余页面分段和项目页签保持原尺度。[页面样式](../../web/style.css)删除失去引用的旧搜索行布局及数量胶囊样式。
- [宿主客户端](../../src/client.js)的 DSH / Work 切换最终保持上一版：28px 标签、2px 内边距，总高 32px，在 48px 顶栏内上下各留 8px。14px 文字、固定 132px 等宽列、配色和切换行为沿用现有约定；客户端文件最终无差异。
- [浏览器入口](../../tests/work_surface_browser.py)补存窄屏消息截图，顶部沿用已有 32px 尺寸断言；没有新增独立测试运行器。

## 验收与证据

风险关联范围为消息搜索/筛选、会话抽屉、列表与详情排布、窄屏、公共控件优先级及宿主模式切换。所有检查在本地执行，使用明确隔离的合成数据服务，不调用真实 HikLink、DSH 模型或业务服务。

| 命令 | 结果 |
|---|---|
| `pnpm build` | PASS，包含 TypeScript 检查、宿主、客户端、页面及本地登录程序构建 |
| `pnpm test` | PASS，228 项，0 失败 |
| `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4354 pnpm test:browser` | 独立样式检查服务 |
| `.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4354 --styles-only --native-theme-css .runtime/ui-style/native-theme.css --native-controls-css .runtime/ui-style/native/dsh/node_modules/@deepseek-ai/dsh-web-frontend/dist/assets/index-BNyAYEM7.css` | PASS，31 项，0 页面异常，`nativeCssCompared: true` |
| `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4355 pnpm test:browser` | 与样式检查分离的完整回归服务 |
| `.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4355` | PASS，79 项，0 页面异常 |
| `node scripts/codegraph/bootstrap.mjs` | PASS，代码图刷新 |
| `node scripts/codegraph/knowledge.mjs audit --strict-all` | PASS，0 本地引用缺口，0 阻断 |
| `node scripts/codegraph/knowledge.mjs export` | PASS，文档图刷新 |
| `git diff --check` | PASS |

桌面视口 1920×1080；窄屏补测 900×900、620×900、390×844。人工复核桌面、390px 消息页及宿主模式切换截图：搜索提示和筛选文字完整，列表底部入口清楚可见，消息正文及编辑区保持原排布。样式专项覆盖十个页面字号、明暗主题、键盘聚焦和顶部尺寸；顶部总高 32px、顶距 8px，模式往返三次坐标稳定。主按钮计算样式与本机 DSH 原生 CSS 参照一致。完整回归覆盖消息提及与广播筛选、会话抽屉、群屏蔽及解除、消息编辑区和页面导航等既有流程。顶部恢复上一版后重新构建，重跑 228 项单元测试、31 项原生样式专项和 79 项完整浏览器回归，结果均通过。

原始日志和调整前截图位于 `.runtime/message-controls/`；样式截图与结果位于 `.runtime/verification/ui-style/`，包括 `style-messages.png`、`style-messages-900.png`、`style-messages-620.png`、`style-messages-390.png`、`style-compact-mode-tabs.png` 和 `style-results.json`。完整回归截图与结果位于 `.runtime/verification/work-surface/`。这些原始证据均为 Git 忽略文件。

## 修改文件与边界

运行代码：`web/messages.tsx`、`web/style.css`、`web/theme.css`；验证入口：`tests/work_surface_browser.py`；文档：本记录、[界面规范](../ui-style.md)、[Work 摘要](../../codegraph/knowledge/current/work-surface.md)、[来源映射](../../codegraph/knowledge/sources/project-source-map.md)、[开发记录](../../codegraph/knowledge/history/20261104-message-controls.md)及文档图导出。

未安装、重启或重载真实 DSH，未执行真实发信、任务派发或部署。现有真实窗口中的消息页仍需刷新加载本次布局；顶部宿主控件沿用上一版。隔离宿主替身的验收不代表真实页面已生效。没有剩余本地验收失败。
