---
status: evidence
updated: 2026-11-09
---
# 主控提醒措辞与待办默认页验收

结论：PASS（实现与本地验收）。适用于 amr-test-work 0.2.0 / DSH 0.2.1-rc.5，开发基线 cba8cb0。按本次用户两项要求实施；GitLab 已核对的两项 Issue 均关闭，没有关联的开放计划或待办。

## 实现

- 本人关注提醒使用具体事项的一句话摘要开头，随后列出对接用户、起因与当前卡点，最后明确“待你决策”的内容。结构字段为 summary、counterpart、reason、action，并约束长度。提示词要求使用证据中的对接身份，未知时填“待确认”。
- 消息整理、周期复核、澄清回退、本地自动调查及普通派发的异常回执均接入新格式。新待办计数提醒、静默进展、稳定发送键、断线恢复及同版本去重保留。
- Work 每次进入默认打开待办；全局及项目待办优先展示当前范围内的“需我处理”。无此类事项时回退“待处理”。手动筛选保留到重新打开，重新打开重置状态、时间与选择；自动默认模式在最后一个本人介入点消失后回退。
- 需我处理复用事项状态条件，包括补充信息、确认项目/步骤/完成条件、核对结果和合入决策。等待来源、主控、资源及终态不纳入。原“待处理任务”概览入口显式打开完整待处理列表。
- 新状态按钮沿用既有尺寸和样式；窄屏单行横向滚动，所有状态均可点击及键盘访问。

## 实际命令与结果

| 命令 | 结果 |
| --- | --- |
| `pnpm build` | PASS：类型检查、宿主和网页构建 |
| `pnpm test` | PASS：451 项，0 失败；通知结构/必填校验、来源等待与本人决策区分、导航重入、去重恢复均覆盖 |
| `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4324 pnpm run test:browser` | 本地隔离合成服务启动 |
| `.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4324 --todo-default-only` | PASS：默认/回退、轮询、手动筛选后重入、完整待处理快捷入口、项目范围、空列表及 1920×1080/390px 手机布局；页面异常 0 |
| 同一浏览器入口 `--todo-actions-only` | PASS：澄清失败重试、保留草稿、项目确认、普通/主控混合批量、100 项限制、窄屏、菜单键盘与轮询失效 |
| 同一浏览器入口 `--sidebar-init-only` | PASS：6 项，宿主冷启动、反复切换 Work 默认打开待办、导航和菜单；页面异常 0 |
| `ELECTRON_RUN_AS_NODE=1 "/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness" tests/dsh-channel-contract.mjs` | PASS：安装 SDK 的依赖恢复、追加/持久化、幂等重载和本地输入隔离 |
| `node scripts/codegraph/knowledge.mjs audit --strict-all` | PASS：无阻断引用缺口 |
| `node scripts/codegraph/bootstrap.mjs` / `node scripts/codegraph/knowledge.mjs export` | PASS：刷新代码索引与文档图 |

一次中间全量测试遇到既有 core 用例清理临时目录时的 ENOTEMPTY；未改动该用例，完整重跑 451 项通过。浏览器用例已按新增默认筛选显式选择完整待处理清单，保留原有批量验收范围。

日志及截图位于忽略目录 `.runtime/`：`todo-default-tests.log`、`todo-default-browser.log`、`todo-actions-browser.log`、`todo-default-sidebar.log`、`todo-default-channel.log`，以及 `.runtime/verification/todo-default/attention-desktop.png`、`attention-mobile.png`、`pending-fallback.png`。已人工检查桌面与手机截图。

## 边界

没有重载或部署真实 DSH，没有向真实 HikBot/联系人发送消息，也没有调用真实模型验收措辞质量。安装 SDK 验证使用隔离会话，不代表真实主控已加载新提示词。工作区同时存在其他消息和像素角色界面改动，本次只提交通知、待办与对应回归和文档。

根指引中的通用集成标准入口和通用本地检查文档当前缺失，本次沿用现有主控/网关契约、界面规范及本地验证入口。

[主控契约](../controller.md) · [网关契约](../hikbot-platform-gateway.md) · [待办状态](../../web/todo-status.ts) · [通知格式](../../src/controller-output.ts)

## 合入 develop 的整体验证

用户随后明确要求合入 develop。合入基线为 `9b4e17b`，源提交为 `995d0a2`，在独立工作副本 `codex/merge-notice-todo-default-20261109` 合并；原工作区的未提交消息界面改动保持原状。

冲突整合保留 develop 的独立消息/复核队列、并发配置、30 分钟模型与取证期限、HikBot 通知上下文、来源复测的被动跟踪，以及已持久保存的明确本人决策。界面沿用唯一的“需我处理（数量）”入口，加入默认优先和无事项回退；状态判断同时承接原复核决策和新增操作条件，已回答/暂停/被动复测的旧关注不重新出现。develop 新增的 MR 审查通知也使用事项、对接用户、背景和决策结构。相关整合代码集中于主控、工作台、待办状态及默认筛选；知识文档保留已验收的 develop 部署记录，文档图重新生成。

本地结果：`pnpm build` 通过；`pnpm test` 474 项全部通过，包含明确复核决策、回答后退出提示及被动复测不进入本人决策的新回归。默认页浏览器及安装 SDK 隔离通道契约通过。消息并发/复核关注入口、待办行操作和宿主导航的浏览器结果记录在本节后续检查行。未执行真实 DSH 重载或 HikBot 实发。

整合日志和截图保存在合并工作副本的忽略目录 `.runtime/`，包括 `merge-build.log`、`merge-tests.log`、`merge-browser-default.log` 和 `merge-channel.log`。合并提交可由本节的 Git 历史追溯。

最终整合检查：消息体验浏览器 8 项通过，覆盖独立并发状态、原本人决策、消息页显式待处理快捷入口及运行配置保留；待办行操作/100 项批量回归通过；宿主导航浏览器 6 项通过，页面异常均为 0。截图已复核。新增默认页后，旧消息体验用例先显式进入消息页再点击概览，保留原快捷入口验收范围。日志分别为 `merge-browser-message.log`、`merge-browser-actions.log`、`merge-browser-sidebar.log`。

合并工作副本本地补齐了主仓库现有且被忽略的 HikLink 组件副本，使文档对组件目录的引用可核对；没有更改真实安装链接或运行状态。文档引用严格检查、代码索引和文档图刷新全部通过。
