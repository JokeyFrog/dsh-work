---
status: evidence
updated: 2026-11-03
---
# 项目原生交互与菜单收纳验证

结论：PASS（本地实现与浏览器回归；真实宿主重载后验收未执行）。

基线 `b3b5cc6`，分支 `develop`，工作台 0.2.0 / DSH 0.2.1-rc.5。需求来自用户本轮两次明确指令：项目原生交互、待办优先和悬停概览，以及移除重复项目管理、仅保留两个主入口。`glab issue list` 没有开放 Issue。仓库指引中的集成标准和本地检查文档仍缺失，采用当前源码、本机 DSH 原生接口与已有本地验证入口。

## 实现与边界

- 主菜单仅“消息 / 待办事项 / 更多”；更多中为主控 Agent、执行记录、日历与会议、云文档、HikBot、设置。沿用原生 SidebarRoot 的折叠入口及 PanelMoreMenu，内容通过原生 MenuItemButton 注入；切回 DSH 恢复原入口与偏好。
- 项目初始折叠，点击名称切换折叠并打开项目待办；箭头只折叠。右侧顺序为待办事项、执行记录、项目设置。
- ProjectRowItem 在 DSH 0.2.1-rc.5 中未公开导出。业务项目行对齐原生尺寸、文件夹/悬停箭头、图标按钮和字重，卡片/菜单/提示/图标复用宿主公开组件，会话仍由原生 WorkspaceBrowser 渲染。没有复制宿主私有组件或 CSS 哈希类。
- 悬停展示全项目的未归档对话数、执行目标及四种待办状态；搜索不改变统计口径。导航仅返回实际归属的计数，不包含未关联推荐、正文、记忆或凭据。没有修改执行权限、状态格式、消息发送或业务调度。
- 项目管理路由继续承接项目区新建流程，主菜单重复入口已删除。

## 验证

- `pnpm typecheck`：通过。
- `pnpm test`：118 项通过，0 失败。新增跨项目、推荐未关联、状态更新及退出登录的统计隔离测试；客户端覆盖更多菜单内容、动作关闭和 DSH 偏好恢复。
- `node scripts/build.mjs`：宿主、客户端与前端产物构建通过。
- `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4339 pnpm test:browser`，随后 `.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4339`：65 项通过，0 页面异常。覆盖两个常驻入口、六个更多菜单页面打开与选中、项目三页顺序、展开与折叠、悬停统计、项目菜单、会话打开/重命名/新建、搜索和模式切换，并保留消息与批量待办回归。
- 截图复核 1920×1080 桌面、900 宽项目区、390 宽项目设置。项目行字重与控件已收紧，悬停摘要完整，更多菜单给项目区释放六行主菜单空间。截图位于 `.runtime/verification/work-surface/`，日志位于 `.runtime/project-hover/`。
- 浏览器首轮因为新建按钮改为悬停显示，旧脚本直接点击隐藏按钮而超时；脚本改为先悬停再点击后通过。一次服务重启期间的连接拒绝在服务就绪后重跑通过。
- `node scripts/codegraph/bootstrap.mjs`、`node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export` 和 `git diff --check`：通过。文档图 53 篇 / 263 条关系，open_local_gaps=0。

测试入口与截图均使用仓库已有的隔离服务，不连接公司业务服务。

## 修改文件

- 运行实现：`src/client.js`、`src/navigation.ts`、`src/http.ts`、`web/main.tsx`、`package.json`。
- 本地验证：`tests/client.test.mjs`、`tests/navigation.test.ts`、`tests/browser-shell.tsx`、`tests/browser-fixture.ts`、`tests/work_surface_browser.py`。
- 文档与知识：`README.md`、本报告、`codegraph/knowledge/current/project-assistant.md`、`codegraph/knowledge/sources/project-source-map.md`、`codegraph/knowledge/history/20261103-project-native-navigation.md`、`codegraph/snapshots/documents.jsonl`。

## 限制

本轮未重启真实 DSH，未执行真实业务写入。浏览器夹具运行实际客户端适配器和构建页面，宿主组件是契约替身；真实宿主的卡片定位、更多菜单键盘与动画仍需重新加载后核验。构建已更新本地链接对应的产物，但当前运行中的 DSH 不会自动加载新服务与客户端。
