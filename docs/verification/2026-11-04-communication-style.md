---
status: evidence
updated: 2026-11-04
---
# 主控表达习惯学习验证

适用工作台 0.2.0，基线 c6ce037 的本次工作树。用户要求主控根据历史对话持续学习本人的说话风格与语气，用于 HikLink 来源澄清。GitLab 当前无开放关联 Issue，以本次直接要求和[上下文契约](../controller-context.md#表达习惯持续学习)为范围依据。

推送前接入远端 7bb125f 的 HikLink 跨平台修复，无冲突；在合并后的版本重新执行完整回归与构建，仍为 222/222 与构建通过。

## 结果

PASS（本地实现与合成验证）。未安装至运行中的 DSH，未使用真实历史对话调用模型，未向真实联系人发送消息；不以结构化测试代替风格语义准确率或长期学习效果验收。

- 从已读取的本人消息及原生真实用户输入中选样；排除他人、Bot/服务号、助手、系统注入、已知自动发信和屏蔽来源。
- 历史学习不依赖新待办，不把学习样本重放成新消息、待办或执行授权；归档保留来源。
- 观察至少引用三条不同文本；显式纠正优先，旧证据不能覆盖新记忆，停用后观察不能恢复。重启保留记忆、版本和样本去重。
- 每轮 32 条新样本和 8 条辅助样本、15% token 分区；只有实际装入且成功提交的样本标记已检查。预算省略保留未处理，模型返回非法来源时整轮不提交。
- 原生与后台共享有效风格；worker 的 sourceQuestions 获得风格和显式偏好，正文保留系统标记和原请求引用，去掉固定客套话。模拟发送保持原 chatId、原始 senderId、交办和去重约束。

## 命令与证据

所有验证均在本地执行，无 GitHub Actions。

| 命令 | 结果 |
| --- | --- |
| `node --import tsx --test tests/communication-style.test.ts tests/controller.test.ts` | 124/124 通过 |
| `npm test` | 222/222 通过；包含后续对原生上下文读取时机及澄清背景引用的修正 |
| `npm run build` | 通过，含 TypeScript 检查与插件构建 |
| `git diff --check` | 通过 |
| `node scripts/codegraph/knowledge.mjs audit --strict-all` | PASS；0 个阻断引用、0 个本地引用缺口 |
| `node scripts/codegraph/knowledge.mjs export` | 通过，刷新 120 篇文档的图 |
| `node scripts/codegraph/bootstrap.mjs` | 通过；代码符号探针、文档完整性与本地引用门禁均通过 |

原始本地日志：`.runtime/style-tests.log`、`.runtime/style-full-tests.log`、`.runtime/style-build.log`；知识审计与索引日志存于 `.runtime/`。没有页面组件变更，未新增浏览器视觉测试。

## 变更文件

- [学习与证据校验](../../src/communication-style.ts)、[结构化协议](../../src/controller-schema.ts)。
- [主控处理](../../src/controller.ts)、[共享上下文与记忆](../../src/controller-context.ts)。
- [调查与执行提示](../../src/controller-progression.ts)、[澄清正文](../../src/source-clarification.ts)。
- [后台主控提示](../../agent/controller.md)、[原生主控提示](../../agent/controller-chat.md)。
- [表达习惯测试](../../tests/communication-style.test.ts)、[流程回归](../../tests/controller.test.ts)。
- [词汇表](../../GLOSSARY.md)、[上下文契约](../controller-context.md)、[推进契约](../controller-progression.md)及对应知识摘要、来源映射和开发记录。

## 边界

语气是否符合本人、引用/转发内容的语义排除、问题改写是否保持原意，仍需真实模型与用户反馈验收。模型推断不会改变收件人或交办条件，但代码不能证明自然语言的语义等价。已清理且未召回的 HikLink 归档不全量重学，超大单条样本保持未处理；样本指纹和审计记录随历史增长，沿用现有无自动清理策略。设置中可查看现有记忆文本及来源，通过主控明确纠正或要求停用某个表达维度。
