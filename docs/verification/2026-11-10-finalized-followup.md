---
status: evidence
updated: 2026-11-10
---
# 消息格式重试和后续定稿复核

本机 c12929e 初检发现 666 四次重试后仍保留入口，最后错误为 deploymentNotice 错放顶层。技能自动触发事项已置顶，但原状态尚有四个澄清问题。没有活动 worker。731–734 是后续定稿及版本说明，默认前 15 条后文止于 730。

两个隔离回放在原逻辑均失败。修复后的针对性测试覆盖唯一消息来源、重复字段、冲突、歧义、非法字段和远端序号处的最新定稿。pnpm test 通过 606 项，pnpm build 通过，推荐浏览器八组流程通过。实际运行结果另在下方更新。

首次重载 438d23f 后，发现配置的复核并发为 2，却出现 3 个不同事项的活动复核。启动恢复的置顶事项绕过后台并发入口，并在整个模型调用期间占用原生对话队列。单槽回放复现峰值 2；接入同一复核入口并仅在提交时进入原生队列后，峰值恢复 1。先处理指定事项再恢复原生输入、慢复核期间其他正常并行提交的原有回归同时通过。607 项本地测试通过。首次重载的 45 项文件摘要、2200 个原会话文件、6 个项目、164 项待办、43 次执行、38 条回复均已核对。

19:57 旧四项在原卡片的 detail 中逐项记录回答。原作者的 731/732/733 新增为来源，同群 734 的建议进入复核与正文；保留版本绑定、通道和实施归属三个具体待确认点。19:59 的 666 已通过原格式检查，拟定独立事项后，候选回复的三分钟复核截止导致整条消息重新退避。新增回放覆盖此边界：每个答复来源都有仍需经过正常提交校验的事项覆盖时，记录超时且舍弃该答复；缺少对应事项或主控取消仍保留入口。全量 609 项通过。

20:11 的 666 在一次 JSON 格式纠正后，给实际载入的两条表达习惯 ID 添加了 communicationStyle: 前缀。两个 ID 与已加载事实逐项吻合；原实现使用同一反馈标志，格式纠正耗尽了证据引用纠正机会。回放复现两项边界。仅在偏好引用中将已读 style 的限定名转为原 ID；未知来源保持失败。格式与引用各可在原回合总额度内纠正一次。

## 真实业务验收

20:22 主控从正常入口完成 666。triaged 有原 ID，重试和置顶均已清空；以原消息 ID 读取持久回合，两个事项 ID 均与待办记录一致。原 DDL 卡 cf1313958ae4deddd56a6fc0 吸收了 731 定稿及 732–734 的版本问题，保留原卡并继续待处理；b132a70f5700aeb6bc2db3b9「输出自动化问题派工链路建议」承接用例与知识库流转。旧 CLAUDE.md 卡保持原目标。原 DDL 卡的版本绑定、推送通道与落地分工仍有三个具体待确认问题。

该回合的独立回复核对超过 180 秒。没有保存草稿或发送记录，新事项正常入库。模型在核对前生成的叙述仍曾称草稿已备，实际答复以持久投递记录为准。针对该矛盾新增原输出及归档复现；后续同类超时从已校验事项和真实回复状态生成回执与交接，保留原始历史归档。

本轮共处理协议错位、首尾后文、启动并发、可选回复截止及已读引用纠正。没有对真实业务库、定时任务或业务仓库执行实施。工作台另有两条既有 worker 报告失败，分别是 Excel 重导问题的结构化报告转义错误和参数分行复制缺验收报告；业务交付与部署须按原卡片核对。

## 验证入口与文件

- 本地运行 `pnpm test`、`pnpm build`，安装版 Electron 的 Node 入口执行 tests/dsh-{controller,channel,image,plugin}-contract.mjs。浏览器以 FIXTURE_REPLY_SUGGESTIONS=1 启动 tests/browser-fixture.ts，再执行 tests/work_surface_browser.py --reply-suggestions-only（八组通过、零页面异常）。
- 环境证据保存在忽略目录 .runtime/environment-operations/，读取业务状态、回合、原记录 ID、会话前缀及消息归档的证据在 .runtime/666-review/。知识检查为 node scripts/codegraph/knowledge.mjs audit --strict-all、export、node scripts/codegraph/bootstrap.mjs 和 git diff --check。
- 修改包含 src/controller-schema.ts、src/controller-retrieval.ts、src/controller.ts、src/dsh.ts、src/automatic-reply.ts、agent/controller.md、agent/controller-lifecycle.md；tests/dsh-result.test.ts、tests/context-focus.test.ts、tests/controller.test.ts；对应消息与事项契约、本机部署记录、本文及 CodeGraph 记录。
