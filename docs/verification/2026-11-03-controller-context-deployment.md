---
status: evidence
updated: 2026-11-03
---
# 主控上下文在本机 DSH 的部署与验收

用户明确授权将 `codex/controller-context-memory` 合入 develop，部署本机 DSH，保留会话和数据并验证真实主控。功能提交 `2a45192` 与平台通道提交 `4b62401` 合并，合并提交 `27f306f` 已推送 origin/develop；实测发现的修复随本报告提交，最终修订以 Git 历史和本地部署记录为准。目标为 macOS arm64 / DSH 0.2.1-rc.5 / Grok 4.7，没有部署远端平台或签发凭据。

## 本地检查与真实问题修复

- 合并保留平台会话镜像与原生输入稳定来源；内部上下文不进入对外镜像，HikBot 回声和工作台记录不再提取为用户习惯。镜像按各历史分段保存游标，覆盖轮换后才完成的旧会话回复。
- 真实 Cordis 宿主必须声明 sessionQuery、agentPresets 和 tokenMeter。桌面压缩服务通过 agentPresets.serviceFor 取得；声明根压缩依赖会使插件不加载，直接查询 Agent 上下文也不能取得隔离服务。
- 原生准入改用宿主 tokenMeter。原先把整个原生日志字节当作 token，会对短会话错误触发压缩，继而报“summary is not smaller”。后台业务组装仍按保守字节预算；有效记忆先于可选历史分配预算。
- 模型摘要最多两次缩短重写，每次仍校验 1200 字符 / 4800 字节上限；连续不满足时保留旧会话。批次最多 30000 字节。真实历史总结耗时较长，因此改成独立后台任务，仅快照和发布阶段持有维护锁；每批进度落盘，重启校验并续接同一证据快照。
- 维护等待当前原生工作完成，再申请锁；取消信号在申请前检查。一次正常忙碌不应持续显示为交接失败。后台维护无变更时不额外写状态，避免退出/加载交界的无效保存。
- 原生 pre-step 已从队列取走输入；预算或压缩失败时重新放回持久队列，不立即唤起重试循环。应用退出后不再保存取消错误。
- 真实模型首次停用记忆时返回字符串 replaces，被严格校验拒绝且没有修改记忆。主控说明补齐可选字段类型与数组示例；保留整批验证和来源校验。

| 命令 | 结果 |
|---|---|
| `pnpm test` | 164 passed |
| `pnpm build` | PASS，含 TypeScript 检查 |
| `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-controller-contract.mjs` | PASS，安装 SDK 压缩、原始日志保留、持久恢复、上下文准入；此项模型是合成实现 |
| 同一 Electron 入口运行 `tests/dsh-channel-contract.mjs` | PASS，真实 Session 追加、游标及重放 |
| `git diff --check` | PASS |
| `node scripts/codegraph/knowledge.mjs audit --strict-all`、`export`、`node scripts/codegraph/bootstrap.mjs` | PASS，无阻断项；文档图已刷新 |

## 真实主控结果

| 验收项 | 实测证据 |
|---|---|
| 自动轮换 | 原会话 `session-327a8e25-3e0d-4cc4-b299-5ddf696242c7` 已有 47 条助手回复，超过 40 条策略。17:20:55 自动切换到 `session-69719efe-3649-4fd2-8bc5-b71c1a34cf79`，旧会话仍保留。 |
| 交接可追溯 | checkpoint `2eaf2f8f0e6c7cdfb1efbbf175948cdf97f23ea16f7354e11b6ff2d448bd2235` 覆盖 94 条来源；逐项来源 ID 与 SHA256 均通过。 |
| 原生压缩 | 旧会话 seq 580 的真实 compaction/summary 覆盖 136 条事件；原事件日志完整保留，活动上下文缩小。 |
| 记忆与共享上下文 | 仅用于验收的“证据先青色再橙色”由旧会话用户 seq 584 保存，来源为 native 会话/序号。新会话共享上下文 seq 64 同时包含记忆 `ca104c5e3052713aefd86fcb` 和 checkpoint；只询问规则、不提示答案，模型 seq 66 正确答“先列青色，再列橙色”。 |
| 中断与重启 | 在真实总结期间退出 DSH，旧指针未改变；重启继续尝试并最终完成交接。后续再次重启，新指针、记忆及已处理输入标识保持。原生准入失败后继续询问可恢复正常回答。 |
| 停用与失败续接 | 停用要求在新会话 seq 83；首次格式校验失败后重启自动补处理，仅登记一次 completedInputs。原记忆与停用记录均为 forgotten，原记录的 replacedBy 指向 `c0034dd3d5d88dbeda19c882`，来源链完整。 |
| 真实界面 | 设置页显示有效习惯 0 条、两条已停用版本及各自来源；历史区显示 94 条总结来源、历史会话和当前会话入口。定时整理已恢复启用。 |

上述实测不等同于覆盖所有崩溃时点：已完成摘要批次的跳过、创建后/指针发布前中断、损坏证据拒绝、慢总结期间新输入可处理，均由本地故障注入测试覆盖。真实模型摘要耗时及长期语义准确率没有保证。

## 数据与回滚

旧构建、原指令和 136 份持久文件已备份至 Git 忽略目录 `.runtime/environment-operations/controller-context-deploy-20261103/`，目录 0700 / 文件 0600。主控沿用原项目和工作目录；profile 的 package.json 与 cordis.patch.yml 摘要保持一致。原数据不做覆盖回滚；必要时退出应用并恢复 before-artifacts，保留新增会话和证据。

逐 ID 与原始事件比对：备份时 2 个项目、103 项待办、6800 条消息、31 份会话日志（8115 条原事件）均保留；4 条到期消息进入完整业务归档，原文一致。验收没有启动 worker 或新增对外消息队列，既有 9 条对外记录的状态未变。原模型、显式偏好、派发规则、扫描间隔及启用状态均与备份比较一致。隔离验收期间临时关闭定时整理，完成后恢复原值；临时记忆通过带来源的停用变更保留审计版本。

本地证据包括 tests.log、build.log、两项 SDK 日志、acceptance.json、preservation.json、观察快照、构建 SHA256 与部署 record.json。含业务正文的原始记录不进入 Git。

## 范围边界

develop 已包含平台集中网关变更，旧直连 Bot 按既有契约停用，部署前备份保留。真实 HikBot 需要配套平台及 DSH 专用凭证重新关联；本任务未执行远端部署、凭据更改或对外发信。关键词检索质量、向量索引及长期归档容量清理不属于本次有限验收的结论。
