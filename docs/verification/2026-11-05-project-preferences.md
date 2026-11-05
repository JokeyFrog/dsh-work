---
status: evidence
updated: 2026-11-05
---
# 项目设置、思考等级和页面断连验证

PASS（本地实现）。适用于工作台 0.2.0 / DSH 0.2.1-rc.5。基线为 codex/controller-closure 的 7bf49bc，GitLab 无开放计划或待办 Issue。本次在隔离构建和测试服务上验证，当时运行中的桌面插件仍需部署新版。后续本机重启与实际页面验收见[本机部署记录](2026-11-05-project-preferences-desktop.md)。

## 项目设置与悬浮卡

本机 DSH General 设置使用分类侧栏、单列字段、16px 行内上下留白和半像素分隔线。项目设置采用相同结构，常规页先显示执行模型，再显示项目信息。HikBot、关联会话、自动处理规则和记忆按分类展示。主控的“通道设置”直接显示 HikBot 通道。窄屏分类位于顶部。

安装包的紧凑 HoverCard 在外层卡片设置固定深灰背景。项目原先仅给内层文字应用主题颜色。此次只调整包着项目摘要的卡面，保留原生显示延时、定位和菜单互斥。浏览器在同一张悬浮卡打开时切换两组主题色，分别断言外层背景、标题和正文，并检查截图。

## 模型配置与请求

项目创建、项目设置及主控配置共用 DSH 的 sessionController.modelCatalog。可选等级的 ID、名称与默认值来自精确的提供方和模型组合。保存时重新核对宿主目录，拒绝已经撤销的等级。切换模型时清除旧选择，未设置或宿主已撤销的等级在执行时跟随宿主默认。设置作用于插件发起的 DSH 会话和结构化模型请求。

安装 SDK 的合成 provider 宣告 low/high 和另一款固定模型。实际 Pi AI 适配器编码的 Responses 请求中，前者传递 high，后者省略 effort；对应的最大输出仍为 64000/32768。所有请求在本地拦截，未调用真实模型。

## 页面打开和停留时的 Failed to fetch

在真实 Chromium 对隔离服务的首次 state 请求注入 connectionreset，旧版回归稳定失败，页面原样展示 Failed to fetch。原实现每三秒启动读取、未等待上一轮，轮询即使恢复也不清除错误；首次加载按钮再次失败会产生未处理的异常。安装日志与持久状态未找到用户当时那一次的错误记录。

状态轮询现在等上一轮结束再计时。只读状态、模型目录和历史请求遇网络中断短暂重试；页面恢复时分别清除对应读取提示。模型目录仅在需要时读取。写请求响应丢失时提示核对结果，保留操作提示，避免重复提交。已覆盖首页初次断连、停留期间断连、慢读取超过轮询间隔、目录独立恢复以及服务端已保存但客户端未收到响应。

## 本地验证

| 命令或入口 | 实际结果 |
|---|---|
| pnpm run typecheck；隔离构建 node scripts/build.mjs | 通过 |
| pnpm test | 307/307 通过 |
| 安装 Electron 以 ELECTRON_RUN_AS_NODE=1 运行 tests/dsh-controller-contract.mjs | 通过，原生目录和实际适配器请求编码均已核对 |
| tests/work_surface_browser.py，FIXTURE_CONTROLLER=1 | 完整回归 79 项，零页面异常；含项目四个分类、模型保存与重进、等级隐藏与重置、悬浮卡主题及窄屏 |
| 同一入口 --connection-only | 通过；首次与持续断连均恢复，慢读取只启动一份，丢失保存响应只提交一次 |
| 同一入口 --auto-progress-only | 通过；记忆说明、移除二次确认和原有待办推进可用 |
| 同一入口 --styles-only，传入安装包提取的 native-theme-css 和 native-controls-css | 31 项通过，零页面异常；首次运行发现旧测试仍查找“消息同步异常提示”，按现有可访问名称“消息同步提示”修正后全量通过 |
| node scripts/codegraph/knowledge.mjs audit --strict-all、export 和 node scripts/codegraph/bootstrap.mjs | 通过，本地引用缺口为 0 |
| git diff --check | 通过 |

截图和日志位于忽略目录 .runtime/project-thinking/；桌面与窄屏均已目视复核。源码入口为[项目页](../../web/projects.tsx)、[设置控件](../../web/model-choice.tsx)、[页面请求](../../web/ui.ts)、[宿主客户端](../../src/client.js)和[DSH 适配](../../src/dsh.ts)。未部署或重启真实宿主，也未对真实业务项目发起写入。

## 修改文件

- 前端界面与请求：web/projects.tsx、web/model-choice.tsx、web/controller.tsx、web/main.tsx、web/style.css、web/todo-progression.tsx、web/ui.ts、src/client.js。
- 配置与执行：src/types.ts、src/project-http.ts、src/workbench.ts、src/controller.ts、src/dsh.ts。
- 回归：tests/core.test.ts、tests/workspace.test.ts、tests/dsh-controller-contract.mjs、tests/browser-fixture.ts、tests/browser-shell.tsx、tests/work_surface_browser.py。
- 文档：docs/ui-style.md、本记录、codegraph/knowledge/current/project-assistant.md、codegraph/knowledge/sources/project-source-map.md、codegraph/knowledge/history/20261105-project-preferences.md、codegraph/snapshots/documents.jsonl。
