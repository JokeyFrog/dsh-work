---
status: evidence
updated: 2026-11-06
---
# 修复进展主动答复与消息未入待办诊断

结论：PARTIAL PASS。源码实现和本地回归通过；未部署本次插件，未调用真实模型重放或向联系人发信，真实消息仍在待处理队列。本轮 GitLab 开放 Issue 查询为空，无关联计划或待办 Issue。仓库引用的 integration-standard/README.md 和 development/local-checks.md 缺失，采用当前主控、消息回合与生命周期契约和现有本地检查入口。

后续用户授权的合入、DSH 部署和真实发送结果见[本机部署验收](2026-11-06-proactive-replies-deployment.md)；本页保留初查阶段边界。

## 真实消息的只读证据

2026-11-06 13:56–14:05 读取持久工作状态：11:28 的三项 team-wiki 检索调优需求，以及 13:55 的字段行为/权重确认与升级通知请求已同步，但均未 triaged，也没有关联待办。原始请求尚无独立尝试回执；最新请求记录一次“主控回合取证超过 3 分钟，入口保留待处理”。这能确认最新请求未完成整理，不能推断原始请求曾被模型判为无需行动。

队列保留 163 条旧 Gemini 503 错误；当前模型为 Lanz-Medium-V，因此这些历史错误不是当前 provider 故障的证明。近期观察到取证超时累计 16 条；调度在最新入口、历史入口与事项复核间轮换，失败保留原消息并逐条退避。另有原生交互返回后台 contextRequests 后被拒绝的独立记录。本轮给原生整理明确的 interaction 模式与提示词边界，未用合成测试宣称模型语义或超时问题已根治。

初查 Work 项目目录没有 TencentDB-Agent-Memory；用户指出该项目后只读核对其修复。14:04 再查已加入 Work，属于检查期间的外部运行状态变化；本轮没有写入该项目登记或真实待办。脱敏诊断留在 Git 忽略的 `.runtime/proactive-replies/intake-diagnosis.json`。

## 已有修复的核对

只读核对 TencentDB-Agent-Memory 的 97fc2cac 与合入提交 cd5201ab，以及该仓库专项验收报告：

- raw/archive 工件排除全文搜索，受支持页面保留路径读取；不是排除所有 YAML。
- 合法 kind 有九种。分类顺序为结构文件名、合法 kind、合法旧 type、目录提示、page；自定义值保留 page_type。不能笼统回答所有自定义值都落 page。
- title A、description B、tags C、完整内容 D 加权及长度归一化已实现；实际使用 PostgreSQL ts_rank_cd。
- 该专项报告明确未部署；本轮没有取得更新的实际部署回执，不宣称已上线。此处仅是对已有源码/报告的核对，没有重跑该项目测试或改变其文件。

## 实现与回归范围

项目读取将已采样活动作为 projectActivities 交给主控，事项读取提供关联 workHistory。消息答复可引用这些已读记录；生命周期复核可就原事项向原发起人准备进展答复，无需新入站消息，并要求至少一条项目/完成执行证据。未完成/不可用/未读取来源不能引用。行为细节不足时继续只读调查。

独立复核收到逐条事实、当前会话、原事项及先前发送记录，区分泛泛的“已改/在升级”和具体问题是否答完，分别核对代码、合入、测试、部署与业务复测。相同事项、消息和事实生成稳定编号，重试或措辞变化不重发；活跃事项的后续进展可引用超过 24 小时的原需求，即时历史问题规则不变。

发送前重验账号、暂停、主控开关、屏蔽/恢复时间、原收件人、事项/项目/运行版本，以及项目当前仍打开。事务先落 sending，errcode=0 才 sent，超时或异常 unknown 且不自动重发。复核失败保留事项事件重试，答复与关闭不能一起提交。主控提示词要求持续性资料缺口保存具体待澄清事项，保留本人已完成改动而仍欠答复的义务。

回归覆盖真实事件入口到模拟发送回执的完整链路、消息入口的项目读取、原需求超过 24 小时、重复复核、不可用和未读记录、失败执行、暂停、项目/运行/事项并发变化、已答复、要求等待、发送超时、项目关闭，以及复核后到发送前证据变化。未修改页面，无视觉变更。

## 实际验证

| 命令 | 结果 |
| --- | --- |
| `node --import tsx --test --test-name-pattern='lifecycle replies explain|message-turn project reads' tests/controller.test.ts`（修复前） | 两项均按预期失败：生命周期拒绝答复，项目活动未提供；red.log |
| 针对自动答复、进展答复的本地测试 | PASS；含项目关闭等边界 |
| `npm test` | PASS，347/347；full-tests.log |
| `npm run build` | PASS，含 TypeScript 检查；build.log |
| `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-controller-contract.mjs` | PASS，安装 SDK，隔离合成模型；sdk-controller.log |
| `git diff --check` | PASS |

日志均在 `.runtime/proactive-replies/`。`node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export` 和 `node scripts/codegraph/bootstrap.mjs` 均通过；本地引用缺口 0，源码与文档图已刷新。外部未验证链接保留其分类，未将其当作运行验收。

## 剩余边界

本次没有升级真实 DSH、修改后台模型/超时设置、创建真实待办、重新派发 worker、对外发信或部署 TencentDB-Agent-Memory。真实消息尚未成功整理，实际回复的准确性与送达仍需在插件生效后验证。模型服务或多轮取证耗时仍可能延后语义整理，本地回归不替代运行模型可用性。
