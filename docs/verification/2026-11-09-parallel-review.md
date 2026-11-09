---
status: evidence
updated: 2026-11-09
---
# 积压事项并行复核与本人动作验收

工作台 0.2.0，开发基线 origin/develop 的 210b1f1。需求来自本轮对话；glab issue list 返回无开放 Issue。11 月 9 日 16:18 的本机只读快照显示 117 项待处理，115 项已到复核时间，88 项当前事件尚未尝试；两项关联 MR 的缓存状态为 open。该快照仅用于界定问题。下表为部署前的隔离验证。

| 本地验证 | 观测结果 |
| --- | --- |
| pnpm build、pnpm test | 类型检查和构建通过。全量 448 项通过。117 项合成积压复现默认三项同时取证；重叠的两次调度复用一次处理，首轮恰好提交 8 条，队列保留 109 条。连续失败 34 次的同版本事件等待一小时，新证据到达后立即恢复资格。 |
| 不同会话、同一会话与人工输入 | 并发上限 2 时，快事项完成并领取下一条，慢事项仍在等待；同来源的另一条没有重叠取证。人工输入可先完成。慢事项被暂停后，迟到结果被拒绝。三个成功事件各有单独的原生归档记录，未启动业务执行。 |
| 合并请求提醒 | 相同版本重复检查仅一个提醒。新版本到达后取消旧待发项，人工已确认后取消新版本待发项。通道按原投递回执推进。 |
| Chromium 界面 | 通过配置的 test:browser 服务运行 tests/work_surface_browser.py --message-experience-only。复核面板显示在途数量，待办筛选只显示明确的本人动作，泛化关注标记保持在普通列表；主控专项 8 项通过，普通浏览器流程 79 项通过、页面错误为 0。已检查桌面和 390 像素截图。 |
| 安装版 SDK | 通过 DSH Electron 的 ELECTRON_RUN_AS_NODE=1 分别校验 tests/dsh-controller-contract.mjs、tests/dsh-channel-contract.mjs、tests/dsh-plugin-contract.mjs。使用隔离档案和合成模型。 |

浏览器普通流程使用 FIXTURE_CONTROLLER=1，专项同时设置 FIXTURE_MESSAGE_EXPERIENCE=1。首次运行缺少对应开关，在查找模拟控件时超时；补齐后重跑通过。CodeGraph 在独立工作树中补齐已核对 SHA-256 的本机发布组件后执行 bootstrap、audit --strict-all 与 export，本地文档引用缺口为 0。

主要实现见[主控](../../src/controller.ts)、[生命周期选择](../../src/controller-lifecycle.ts)、[提醒队列](../../src/workbench.ts)、[待办](../../web/main.tsx)及[工作概览](../../web/work-overview.tsx)。项目指引提到的 integration-standard 和 local-checks 文档在此基线缺失，核对依据为[主控生命周期](../controller-lifecycle.md)、[主控分段 ADR](../adr/0001-controller-context-lifecycle.md)、[网关契约](../hikbot-platform-gateway.md)和现有本地测试入口。

线上时延受模型容量、证据可得性、来源会话分布和原生交接耗时影响。积压消化速度需要持续观测。

## 合入 develop 与本机生效

2026-11-09，远端 develop 从 `210b1f1` 快进到 `c99548f7a0001b9f62c81f653a817e9484b8605a`。从远端该提交建立独立发布目录，运行 `pnpm build`、`pnpm test`，全量 448 项通过。安装版 DSH Electron 执行 `tests/dsh-controller-contract.mjs`、`tests/dsh-channel-contract.mjs` 和 `tests/dsh-plugin-contract.mjs` 均通过。核对 46 个发布文件的 SHA-256 及官方认证程序的摘要和可执行性。

停机前无排队、运行中或结果未知的业务执行，无发送中回复及待提交给通道的提醒。正常退出后备份工作台、会话、desktop profile 和旧构建，将安装从 `f30836da316e` 切换到新发布目录，运行 `pnpm run install:dsh` 后正常重启。配置对比仅插件依赖路径变化。主进程 PID 由 27219 变为 76023，后端由 27246 变为 76048。实际 desktop profile 的 SDK 插件列表返回已安装、已启用，合成配置只有一个工作台实例。宿主状态为 live，页面的 HTML、JS、CSS 摘要与发布目录一致。

| 实际验收 | 结果 |
| --- | --- |
| 数据保留 | 逐个核对升级前 6 个项目、156 条待办、4,794 条消息、35 条执行、8 条回复的 ID。76 个会话同步游标均保留或向前推进，1,542 个原会话文件均可访问。 |
| 后台自然调度（北京时间） | 16:42:56 主控正在整理消息。16:43:12 同时出现 3 条在途复核，事项 ID 各异，逐条查得 3 个不同的来源会话，与本机并发上限 3 相符。继续只读采样至 16:47:23，与停机备份相比已新增 2 条完成的生命周期复核事件，在途 3 条。 |
| 本人关注 | 重启后的 DSH 待办页显示「需我处理（2）」。两条待合入审查提醒对应 Algo-Test-Platform 的 MR !1、!2，已进入通道队列。该回执未验证接收人已读。 |

本机受限证据保存在 `.runtime/environment-operations/parallel-review-20261109/`，包括版本清单、停机备份、数据保留结果及并行观测。保留上一发布目录供回退。
