---
status: evidence
updated: 2026-11-13
---
# 到期重试、取消等待与队列计时修复

本地结论：PASS。对应[持续观察报告](2026-11-13-controller-live-observation.md)，从 develop 的 6d18284d8eb966345cf78f48762e8cbf50c75502 建立 codex/controller-retry-timeouts-20261113。用户已授权修复、补回归、验证后合入 develop 和部署本机；本记录先绑定源码与受控验证，本机实际版本及自然业务结果另记部署验收。

## 修改与边界

- [消息和复核调度](../../src/controller.ts)、[推荐](../../src/unanswered-replies.ts)只释放失败来源的本轮去重记录，原 nextAttemptAt、blocked、版本、账号和同会话互斥继续控制重入。成功来源不重跑。
- [工作池](../../src/work-pool.ts)在空位等待和整路空闲两种情况下都按最近重试时间唤醒。空闲时不保留在途批次阻塞配置；新运行替换旧唤醒，暂停和停止后旧唤醒不能派发。
- [取消边界](../../src/abortable-calls.ts)让调用方在信号到达时结束等待，同时保留未真正结束的回执。用于真实 DshHost 模型/预算请求、三十分钟取证以及推荐一百八十秒完整准备流程。迟到业务结果和输出不采用，不把“调用方已结束”当成“远端已停止”。同 key 收尾达到两项或管理器总数达到八项时停止继续接纳并退避；原已在途请求不被强行删除，结束回执后恢复。不是不受限地 Promise.race 后反复开启新请求。
- 整体取证超时按临时故障退避，不因错误字符串包含“取证”而在三次后冻结等新证据；业务证据错误即使正文含“超时”也继续冻结规则。
- [工作概览](../../web/work-overview.tsx)区分可排队、待重试、待新证据，按当前活动而非共享 lastStartedAt 计时。详情每秒更新，即使状态未变化；显示取消收尾状态。

## 先失败、再通过的回归

沿既有公开入口 Controller.drain、UnansweredReplies.run、DshHost.control/controllerBudget 及真实浏览器 WorkOverview 验证，没有将生产业务替换为测试数据。

新增 **22 项**自动回归，原有 802 项合计 **824 项**。整合并行合入的 MR !52（origin/develop 8d4b767）后，共 **848 项通过**；双方源码和回归均保留。既有提交后释放回归改为等待四次后处理已进入，避免把内存 triaged 标记提前当成已保存完成。覆盖三路到期失败在慢任务旁补位、三路无需巡检的到期唤醒、三路全部空闲的自主唤醒和暂停恢复；历史/上下文无响应时截止释放且拒绝迟到证据；超时和业务证据失败分别退避；模型元信息、开流、等待输出、关闭流与预算读取取消；同模型及跨模型未结束回执的数量保护和恢复。

最初运行的对应场景分别捕获 `independent ready work did not occupy the free slot`、`cancelled model still occupies the caller`、`budget lookup holds cancelled caller`、`idle retry must not depend on another completion or supervision`。浏览器旧版显示“已用 0 分钟”和“2 项排队 · 2 项待重试”，与构造的十分钟活动、一个可排队、一个退避、两个冻结不符。修复后全部通过。

命令与结果：

| 检查 | 结果 |
| --- | --- |
| npm test | 原基线 824/824；整合最新 develop 后 848/848，通过 |
| pnpm run build（含 tsc --noEmit） | 通过 |
| 安装的 DSH SDK：controller / channel / image / plugin 四项契约 | 全部通过；隔离 profile 与合成模型 |
| FIXTURE_CONTROLLER=1、FIXTURE_PORT=4346 的既有 test:browser 服务；work_surface_browser.py --message-activity-only | 5 项浏览器检查通过，1920×1080，合成账号 |
| 知识代码图 bootstrap、文档 audit --strict-all / export、git diff --check | 通过，代码索引重建及文档图导出完成 |

浏览器同时验证明暗详情、键盘关闭、完成后去除活动、去重会话摘要；新验证包含 304 不变快照下计时继续、退避到期转排队，以及取消收尾提示。已人工查看 queue-clock-desktop.png，分类与十分钟计时实际渲染正确。

原始日志和合成截图位于任务忽略目录 `.runtime/verification/controller-retry-timeouts/` 与 `.runtime/verification/message-activity/`。官方 macOS 认证文件从当前发布目录只读复制，按 PROVENANCE 核对 SHA-256，仅为完整本地/发布验证；不修改凭据、模型或运行链接。自然业务是否完成及本机补位延迟不得由本地合成验证替代，部署后单独记录。
