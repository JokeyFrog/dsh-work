---
status: evidence
updated: 2026-11-13
---
# 主控三路实际运行连续观察

结论：**PARTIAL，消息失败重试仍有空位等待缺口**。本次响应用户“继续观察本机 DSH”的请求，只读观察自然业务，并在隔离状态中复现调度行为；未修改运行配置、重启应用、派发 worker 或手动发出业务消息。上次[部署验收](2026-11-12-controller-rolling-deployment.md)的制品、保留核对及原有回归结果不变，本记录补充其持续运行边界。

## 版本和观察方法

本机安装链接仍指向 `.runtime/releases/ec92e6c76505/`，固定源码为 **ec92e6c76505d6237c6dfeb44f82ce9b68d89b5c**；DSH / SDK 保留 **0.2.2-rc.2**，消息整理、事项复核和推荐回复上限均为 **2**。审计分支基线为 develop 的 **7a533397f2c8fce9bc119db46304d665ea0585e5**，其后只写本文档与知识记录。

采用真实原生 Work 悬浮卡的活动数、任务轮换和推荐阶段，与每两秒读取持久状态的脱敏采样互相核对。状态副本调用当前 `Controller.nextMessages` 筛选候选，没有调用模型或保存业务状态。候选数包含实际在途任务，不能直接当作净空闲队列；没有读取进程内活动表及 attempted 集合，不声称测出了每次毫秒级补位延迟。

状态连续窗口为 **2026-11-13 00:02:09–00:12:09（Asia/Shanghai）**，600.634 秒、**301 份**采样；原生详情另记录多次活动快照。原始证据存主克隆忽略目录 `.runtime/environment-operations/controller-live-observation-20261113/`，包括 `state-samples.jsonl`、`progress-samples.jsonl`、`native-ui.json`、`summary.json`、隔离复现及检查日志。报告不保存消息正文、人员、会话原 ID、模型输出或凭据。

## 实际发现

| 通道 | 实际结果 | 验收边界 |
| --- | --- | --- |
| 消息整理 | 多次显示 1 个对话运行、31–32 条待整理；副本筛选持续返回 5 个可启动会话 | 排除其中一个在途会话后仍有其他候选；不能判为全部通过 |
| 事项复核 | 原生界面持续两路运行，10 分钟内没有新增成功接纳的复核 | 尚无自然完成后补位的完整见证；不能宣称复核补位延迟或业务质量通过 |
| 推荐回复 | 原生界面持续两路，任务及阶段用时更新；状态中的 checkedAt 持续前进 | 10 个来源的 checkedAt 在窗口内更新，含失败退避；不代表每轮产出草稿 |

本窗口新增整理消息 **0 条**、成功复核接纳 **0 项**，推荐检查更新涉及 **10 个来源**（不是十次成功答复）。301 份状态中的控制器 error 均为空，因此仅凭总状态“运行中/无错误”不足以判断队列进展。后半段 351 秒附加记录只发现一个消息来源的重试次数变化，没有复核 pending 的尝试次数变化。

消息候选的多条持久重试记录已超过 `nextAttemptAt` 数十分钟乃至数小时，未因等待新证据而 blocked，图片也已读取或无需读取。实际失败包括协议格式、证据不足、取证期间状态变化和传输错误。这些失败会降低成功产出；它们与空位没有再接纳已到期重试是两类问题，不能全部归因于模型慢。

首次核对事项复核状态共 110 个 pending，其中 16 个 blocked、94 个未冻结且已到期；整个窗口中已到期项为 93–94 个。界面显示“2 项复核中 · 108 项排队”，因为 [WorkOverview](../../web/work-overview.tsx) 仅按未来 nextAttemptAt 统计待重试，没有单独扣除 blocked。108 不能解释为 108 个可立即启动的独立任务。

悬浮卡顶部“已用时间”使用共享 `controller.lastStartedAt`，而非所显示活动的 `activity.startedAt`；其他任务启动会重置它。推荐各条用时使用自身 startedAt。顶部时间不能用来判断某项已等待多久。

## 重试补位的隔离复现

调用当前源码的真实 `runMessages`、`nextMessages`、`evidenceRetry` 和 `WorkPool`，只替换业务 turn 与保存边界：A 占住慢任务，B 首次临时失败；将隔离时钟推进至 B 的 nextAttemptAt 之后，唤醒消息池，检查 B 是否在 A 结束前再次启动。

命令：`node --import tsx .runtime/environment-operations/controller-live-observation-20261113/retry-refill.ts`。退出码 **1**，捕获到目标失败：

```text
eligible: ["retry"]
calls: ["slow", "retry"]
retryStartedBeforeSlowFinished: false
FREE_SLOT_NOT_REFILLED: due same-version retry waits for slow chat
```

定位至 [Controller.runMessages](../../src/controller.ts)：attempted 在整个 pool.run 生命周期保存来源与证据版本；take 始终把同版本来源加入 excluded，忽略其已到期的 retry。只要另一条慢任务或连续到来的新版本让本轮一直存活，失败来源就不能重新入池。drain 的 wake 只能重查同一 take，不能解除该排除。这与本机“一个活动会话、其他重试已到期”一致，但本次没有读取进程内 attempted，故不把每条真实等待都断言为同一原因。

后续修复应让失败来源在既有 nextAttemptAt 到期后重新参与选择，保留账号、版本、同会话互斥、blocked、新证据和防热循环门禁，并对复核/推荐的同类 visited 生命周期分别增加受控场景。不能简单删除去重或缩短证据退避。本次只确认消息路径的失败复现，未将其他两路的同类风险写成已复现事实。

原生补位见证：00:09:12 推荐会话标签 423150c0 用时 5 秒；00:09:52 该会话仍在运行、用时 47 秒，另一路已换为 3bd2257c、用时 10 秒。这支持“一个慢任务还在时另一空位可接续”。显示依赖页面刷新，不能据此计算准确毫秒级间隔。

## 推荐取消预算的额外边界

原生推荐列表捕获到同一任务仍处于“构建回复”，自身计时 **195 秒**，随后才换入新任务。`UnansweredReplies.scan` 设置 180 秒 AbortSignal，但这不是强制完成 Promise 的期限。该现象不能写成“180 秒硬超时已验收”。

隔离命令 `node --import tsx .runtime/environment-operations/controller-live-observation-20261113/cancel-stream.ts` 调用真实 `DshHost.control`，让合成 SDK 流暂时不产生下一个 chunk、也不响应取消，然后取消调用方。得到 `aborted: true`、`settledBeforeStreamReturned: false` 和退出码 **1**，失败断言为 `CANCEL_DOES_NOT_RELEASE`；手动释放合成流后正常清理，没有访问真实模型。

[DshHost.modelJsonOnce](../../src/dsh.ts) 将 signal 交给 SDK，并在收到 chunk 后检查取消；等待 stream 或下一条 chunk 本身没有独立取消竞争。因此下层若延迟响应取消，外层也会继续等待并占用容量。隔离结果确认此防御缺口，不证明本机那一次具体由 SDK、网络还是流清理导致。后续需要覆盖迟到结果不得提交、释放和重试去重、物理请求仍在取消期间的上限，不能只用 Promise.race 后无限叠加新请求。

## 检查与剩余边界

原有四项定向调度回归再次 **4/4 通过**：第三消息会话补位、复核批内补位、新复核到达补位、推荐超过八条继续补位。这些覆盖新任务与成功任务接续，未覆盖本次“同版本失败、等待期已到但慢尾仍在”的组合。

完整 `npm test` **802/802 通过**，`npm run build`（含类型检查）通过，`git diff --check` 和知识 `audit --strict-all` 通过，文档图已导出。任务 worktree 起初缺少 Git 忽略的官方认证程序，导致旧文档两处本地引用未解析；从当前本机发布目录只读复制已登记的同一程序，并核对 PROVENANCE SHA-256 后，严格审计通过。没有改动运行发布目录或认证状态。隔离失败是诊断证据，不是已修复或发布通过项。本轮未部署新版本，安装仍保持 ec92e6c76505。
