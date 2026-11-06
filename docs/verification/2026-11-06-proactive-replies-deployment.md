---
status: evidence
updated: 2026-11-06
---
# 主控主动答复本机部署与真实消息验收

结论：PARTIAL PASS（业务回执待核对）。用户明确要求合入 develop、加载本机 DSH，并真实回复 xiehuanhuan；另明确指定 DSH 已配置的 GPT Terra、思考 Max。该授权包含原会话的例行技术答复；不包含 TencentDB-Agent-Memory 平台服务升级。

## 消息为何没有生成待办

[初查](2026-11-06-proactive-fix-replies.md)确认原消息已同步但没有整理成功。继续运行定位到多项具体阻碍：较新且已到重试时间的失败消息持续占据近期入口，未尝试消息无法得到机会；结构化模型响应有截断、裸控制字符和 JSON 后多余内容；人工指定入口有较长取证链；旧插件卸载清理使用了实际 SDK 不触发的事件，热加载后旧实例仍写入旧状态。不能把所有历史错误归结为同一个当前模型故障。

## 实现

- 最近入口优先未尝试消息，保留每四轮最老入口的全队列公平性。显式优先入口仍验证账号、准入、未处理状态，不伪造 triaged、待办或回复。
- 模型返回语法错误允许本轮一次有界纠正；仅等值转义 JSON 字符串内裸控制字符，不补齐结构。人工指定入口最多十二轮取证/十三次调用、十分钟，普通后台上限不变；源码核对交项目只读调查。
- 消息和事项进展答复可引用已读项目记录及完成的调查，独立复核逐条事实并在发送前重验版本，保存 sending 后仅 errcode=0 标 sent；unknown 不自动重发。
- 插件在 init 前通过 Cordis ctx.effect 注册清理，并禁止卸载后迟到初始化启动。实际 SDK 回归先复现 0/2 计时器清理，修复后 2/2。
- 实际失败响应包含原样重复的同一 JSON。读取按 SDK 文本块 index 收集，block-end 完成文本覆盖临时 deltas；真实 SDK 重复 Responses delta 回归先失败后通过，严格 JSON 校验保留。
- 真实块级记录最终定位为 index 4 的准备说明与 index 6 的最终 JSON 被拼接。当前仅解析最后一个完成文本块；无效最终块不采用较早的 JSON。已删除临时重复正文折叠路径；单个最终块中不同对象、额外文字、截断仍拒绝。Host 与实际 SDK 的 commentary/final_answer 输出项回归通过。热加载保留旧模块路径的观测要求升级后完整重启。
- 无效 JSON 的最近一次响应私密保留在发布目录 .runtime/model-failures/latest.json，不写入 UI 错误文本；固定一个文件避免无限堆积，诊断写失败不替代原始错误。

## 本地验证

387/387 测试通过，npm run build 通过（含 TypeScript）。已安装 DSH SDK 的 dsh-controller-contract、dsh-channel-contract、dsh-plugin-contract 通过；真实加载卸载入口测试无需账号、网络或模型。日志在本机忽略目录 .runtime/proactive-replies/。

知识审计 strict-all、本地图 export 和 bootstrap 通过；本地资料缺口为 0。原仓库引用的 integration-standard/README.md、development/local-checks.md 未提供，采用当前消息回合、持续推进、生命周期和本机部署契约。

## 部署与数据

发布使用独立、不可变 worktree；完整宿主、客户端、指令、依赖锁和官方认证二进制校验后安装。314c4af 在原生任务完成后正常退出应用，确认后端与 CLI 子进程退出，再完整备份、切换链接并启动。后续诊断版使用已修正的 SDK 清理，禁用后确认持久状态停止变化，再备份并更新。备份与每次安装日志均在 .runtime/environment-operations/proactive-replies-20261106/，不删除旧发布或新增会话。

原六个项目、152 个事项、25 个运行 ID 均保留；545 个原会话文件无缺失，正常运行中部分文件因追加/压缩发生变化。账号及无关 profile 配置与停机备份一致。原生插件卡片唯一且启用。主控配置及原生模型选择均为 gpt / gpt-6.1-terra / max。

## 业务结果与剩余边界

待补实际待办、执行和发送回执。当前不能宣称已经回复。TencentDB-Agent-Memory 现有 97fc2cac 修复、cd5201ab 合入事实和本地验收报告只读核对；没有更新的线上部署回执时，答复不得声称该服务已升级或重新索引生效。
