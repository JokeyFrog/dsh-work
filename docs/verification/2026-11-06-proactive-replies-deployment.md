---
status: evidence
updated: 2026-11-06
---
# 主控主动答复本机部署与真实消息验收

结论：PASS，限定本次合入 develop、本机 DSH 加载和向 xiehuanhuan 原私聊真实答复。2026-11-06 17:22:42，主控经独立复核后发送【工作台助理】答复，原私聊回读 errcode=0、序号 **11673**，正文与保存的发送事务逐字一致；DSH 消息页面亦已显示。独立复核策略评分 0.99，事实支持、低风险和收件人明确均通过，未已答复、未要求继续等待。不代表对方已读，也不代表 TencentDB 服务已升级。

## 授权、源码与实际环境

用户明确要求合入 develop、加载 DSH 并保障主控真实回复谢欢欢；另明确指定 DSH 已配置的 GPT Terra、思考 Max。当前本机为 DeepSeek Harness 0.2.1-rc.5。插件运行源码 **491dbb6**，安装链接指向独立发布目录 `.runtime/releases/491dbb6/`；主控保存为 `gpt / gpt-6.1-terra / max`，业务项目原模型保留。develop 已包含该源码，最终文档提交另记于 Git 收尾。

TencentDB-Agent-Memory 现有修复 97fc2cac600bd78d3bef2b0e8e65dbcdff13740f、合并提交 cd5201ab00ace156eea63e3198e0312ea8f747c3 已只读核对；这不是本次插件发布所执行的服务升级。当前服务运行版本、格式 4 全量索引重建与三库复测尚未核实。

## 为什么最新请求没有对应整理结果

[初查证据](2026-11-06-proactive-fix-replies.md)确认最新消息已同步但未整理成功，不能推断被模型判定为无需行动。继续运行定位到：

- 较新失败消息到达重试时间后反复占据近期入口，未尝试消息得不到机会；保留每四轮最老入口轮转，近期入口优先未尝试来源。
- 模型流包含准备说明和最终答案，原代码将文本块拼接为无效 JSON。当前只解析最后完成文本块，使用该块最终内容覆盖临时 deltas；严格拒绝该最终块中的截断、额外文字或多个对象。仅等值转义字符串中的裸控制字符，并允许本轮一次格式纠正。
- 原 `ctx.on("dispose")` 在真实 SDK 中没有执行清理。改用 init 前注册的 `ctx.effect` 清理，禁止卸载后迟到初始化重新启动；实际 SDK 回归从 0/2 变为 2/2 个计时器停止。完整退出应用清除旧实例，持续状态检查不再出现交替旧写入。热加载曾保留旧模块目录，源码升级通过完整重启确认生效。
- 实际队列有 92 项复核，原生重复补充整理又触发跨会话来源校验。新增经准入校验的指定事项优先复核，启动先处理指定事项再恢复原生输入；不创建业务回执或修改 triaged。该原生入口的来源校验限制仍保留，本次项目线索及恢复要求通过原待办补充入口提交。
- 取证完成后的旧超时信号会在独立复核结束时作废结果。提交改为继续检查主控取消、账号、暂停和事实版本，不再受已结束取证计时器影响。普通取证三分钟、指定消息十分钟不变；明确指定事项允许二十分钟，最多十二次扩展/十三次调用，预读仍打开的已关联项目。
- 首份候选遗漏 confidence 且多出 todoId，严格 schema 拒绝并完成本轮纠正。生命周期提示现提供通过实际 schema 校验的完整例子。独立复核曾给 0.94，即使其他布尔项全正也未发送；阈值始终为 0.99。明确评分只衡量候选实际断言的证据完整性，并保留具体拒绝反馈供收紧陈述，程序不抬高模型评分。

原私聊 16:18 本人说明“等模型修好再试”，首次真实复核保留此有条件等待。原事项补充 7e855f46 保存本次有效模型复核回执、只读历史 errcode=0 和恢复答复要求后，等待条件解除；没有把只读通道可用解释为对方通道或业务服务健康。

## 真实事项与发送链路

11666 真实归并到原知识库事项 `16651a8e7ddee51e8bb254e8`，保留 11659、11665 等原来源，未伪造 triaged 或另建重复事项。页面关联到用户指定的 TencentDB-Agent-Memory；真实只读调查 5285bc33、接续 9b38a34b、db68a816 已完成。报告核实分类及权重，并明确本轮未改文件、未重跑该项目测试、未部署或发信。既有 96 项测试只是该项目已有日志，答复未宣称本次重跑。

实际答复由主控生命周期回合生成，原始候选评分 0.995，独立复核评分 0.99；仅在复核通过、原收件人与证据版本有效后，经正式发送事务写入 sent。记录 ID 为 `answer:update:384e5ae16512546d919e6b2183773336212f8657df46ec407ca6abb04b2ec7cb`，收件人为 xiehuanhuan，原私聊 `20020201214129976`。随后官方 HikLink 历史回读 errcode=0、序号 11673，正文逐字匹配，页面显示同一时间与内容。未绕过自动门槛、未手写 sent、未直接替主控调用发信。

答复覆盖：自定义 kind 依结构文件名、合法 kind、合法旧 type、目录提示、page 的优先级分类；无其他依据才回退 page，合法枚举九种。title A、完整 content D 原有，新增 description B、tags C、长度归一化，保留层级优先。明确当前运行版本及格式 4 重建未核实，升级通知单独跟踪。

## 本地验证

| 实际命令/检查 | 结果 |
| --- | --- |
| `npm test` | PASS，392/392，review-scope-tests.log |
| `npm run build` | PASS，含 TypeScript，review-scope-build.log |
| 安装 Electron 下 `tests/dsh-controller-contract.mjs` | PASS，实际 SDK，合成模型；含 commentary/final_answer、重复 delta、模型及思考档位/输出上限 |
| 安装 Electron 下 `tests/dsh-channel-contract.mjs` | PASS，实际插件加载卸载、2/2 计时器清理、记录 append/flush、私密输入边界 |
| 安装 Electron 下 `tests/dsh-plugin-contract.mjs` | PASS，唯一激活、迁移、重复安装、卸载与数据/配置保留 |
| `git diff --check` | PASS |
| `node scripts/codegraph/knowledge.mjs audit --strict-all`、`export`、`bootstrap` | PASS，本地资料缺口 0；外部未获取链接保留分类 |
| 官方认证二进制 SHA256、执行权限、实际安装目录 `execVendor(['login','--help'])` | PASS |
| 真实模型 + 正式发送 + 官方历史回读 + DSH 页面 | PASS，17:22:42、11673 |

回归另覆盖同一事实不重复发送、结果不明不自动重发、等待/已答复抑制、不可用/未读来源、项目关闭、账号/暂停/事项/运行/证据并发变化；取证结束后独立复核期间超时回归先失败后通过，主控取消仍拒绝。0.94 低分依然阻断、错误反馈可重读、Host 原样保留模型评分通过。日志在本机 Git 忽略目录 `.runtime/proactive-replies/`。

## 部署保留与证据

宿主 lib、客户端 lib/client.js 与 dist、agent、依赖锁和官方认证文件完整准备；选定提交构建后安装到独立 release。确认无活动 worker、原生任务已完成后正常退出 DSH，验证后端/CLI 退出，完整备份持久目录和 profile，再切换安装链接与重新启动。保留全部旧发布和备份。仅恢复调度意图的同版本禁用/启用操作先确认存储静止，并逐字核对业务数组不变。

原六个项目、152 个事项、25 个运行 ID 均保留；545 个原会话文件无缺失，正常追加/压缩的文件允许发生变化。账号和无关 profile 设置与备份一致。最终原生插件列表仅一个 dsh-amr-test-work 卡片且启用，真实 Work 消息页面显示该答复。

私密证据目录为 `.runtime/environment-operations/proactive-replies-20261106/`：plan.json、acceptance.json、完整停机备份、安装日志、构建摘要、business-reply-receipt.json 与 independent-verification.json。文件 0600、目录 0700，不入 Git，不记录凭据值。

本轮开放 Issue 查询为空，未发现关联计划。仓库引用的 integration-standard/README.md、development/local-checks.md 缺失，采用当前消息回合、持续推进、生命周期和本机部署契约。未创建 GitHub Actions，所有验证均在本地。

## 修改文件

- [agent/controller-lifecycle.md](../../agent/controller-lifecycle.md)
- [agent/controller.md](../../agent/controller.md)
- [codegraph/knowledge/current/controller-progression.md](../../codegraph/knowledge/current/controller-progression.md)
- [codegraph/knowledge/history/20261106-proactive-fix-replies.md](../../codegraph/knowledge/history/20261106-proactive-fix-replies.md)
- [codegraph/knowledge/history/20261106-proactive-replies-deployment.md](../../codegraph/knowledge/history/20261106-proactive-replies-deployment.md)
- [codegraph/knowledge/sources/project-source-map.md](../../codegraph/knowledge/sources/project-source-map.md)
- [codegraph/snapshots/documents.jsonl](../../codegraph/snapshots/documents.jsonl)
- [docs/controller-lifecycle.md](../../docs/controller-lifecycle.md)
- [docs/controller-message-turn.md](../../docs/controller-message-turn.md)
- [docs/controller-progression.md](../../docs/controller-progression.md)
- [docs/verification/2026-11-06-proactive-fix-replies.md](../../docs/verification/2026-11-06-proactive-fix-replies.md)
- [docs/verification/2026-11-06-proactive-replies-deployment.md](../../docs/verification/2026-11-06-proactive-replies-deployment.md)
- [src/automatic-reply.ts](../../src/automatic-reply.ts)
- [src/controller-context.ts](../../src/controller-context.ts)
- [src/controller-retrieval.ts](../../src/controller-retrieval.ts)
- [src/controller.ts](../../src/controller.ts)
- [src/dsh.ts](../../src/dsh.ts)
- [src/index.ts](../../src/index.ts)
- [src/project-http.ts](../../src/project-http.ts)
- [src/types.ts](../../src/types.ts)
- [src/workbench.ts](../../src/workbench.ts)
- [tests/controller.test.ts](../../tests/controller.test.ts)
- [tests/dsh-channel-contract.mjs](../../tests/dsh-channel-contract.mjs)
- [tests/dsh-controller-contract.mjs](../../tests/dsh-controller-contract.mjs)

## 剩余边界

- 业务服务上线、当前运行版本、格式 4 重建和三库业务复测仍需实际回执；本次没有执行 TencentDB 平台升级或代做复测。原事项未据此标为全部验收完成。
- 原生主控跨会话补充曾被来源校验拒绝，本次通过原事项补充入口完成，不把该入口未成功当作整个主动答复能力已修复的证明。
- 本机一次真实联系人的答复通过；合成回归和一次实发不代表所有通道与业务场景均已联调。
