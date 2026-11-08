---
status: evidence
updated: 2026-11-06
---
# 主控自主接续与跨环境进展通知验收

## 结论与范围

本轮本地实现 PASS，真实部署和语义联调未执行。基线为 develop 43f31bf；读取 GitLab #1（已关闭）的原有自动调查、回复和任务分支交付范围，并按本轮用户要求优化自主接续。关联聊天和当前实现核对见[复盘](../analysis/2026-11-06-controller-autonomy.md)。上一轮真实回复成功是既有证据，不作为本轮新实现已经上线的证明。

## 修改文件

| 范围 | 文件 |
| --- | --- |
| 同源平台授权、原生交互和 worker 输入 | `src/controller-authority.ts`、`src/controller-context.ts`、`src/worker-handoff.ts`；`agent/AGENTS.md`、`agent/controller.md`、`agent/controller-chat.md`、`agent/controller-lifecycle.md` |
| 项目发现、问题消解与安全接续 | `src/controller-retrieval.ts`、`src/controller-followup.ts`、`src/controller-progression.ts`、`src/controller-schema.ts`、`src/types.ts`、`src/automatic-reply.ts` |
| 阶段观察、自动优先级和跨环境部署证据 | `src/controller.ts`、`src/controller-lifecycle.ts`、`src/project-evidence.ts` |
| 回归 | `tests/controller.test.ts`、`tests/project-evidence.test.ts` |
| 契约和记录 | `docs/controller-progression.md`、`docs/controller-lifecycle.md`、本报告、复盘；CodeGraph 当前摘要、来源映射、带日期开发记录与文档图 |

收尾时共享工作区出现另一组界面、设置与进展展示改动，涉及部分相同文件。仅提取本轮内容到基线 43f31bf 的隔离副本，重新通过完整测试、构建与三项 SDK 契约；并以精确内容暂存，保留另一组改动。本轮没有页面改动，不涉及视觉验收。依赖清单和锁文件未修改；没有新增 Git 检查钩子或远端校验工作流。

## 针对性场景

1. 组件名与仓库名不同：首轮已有有界职责候选；模型补读项目后高匹配自动调查，worker 收到与主控相同的平台权限。没有手动选择项目或逐事项交办。
2. worker 提出“是否允许代发”后，主控引用平台权限逐项消解，保留原 action/验收条件，自行接续只读调查，不要求用户补答案。结论落盘并交回 worker；重复相同消解不再次启动。
3. 未读引用拒绝；消解一项权限问题不得顺带清空其他业务选择；queued/running/unknown 和代码交付继续阻止重新派发。待发送答复的事项版本包含问题及其已查证结论。
4. tracking 与 done 代码事项收到 GitLab 部署文件证据后建立事件，真实 Controller 入口到模拟独立复核、模拟 HikLink errcode=0 的完整链路只发送一次，不重启 worker、不改执行阶段。采样时间变化不产生额外事件。
5. worker 终态和项目活动自动获得优先级，终态优先标记跨检查周期保持，自动获得 12 次扩展预算，无需 todoPriority。普通工作、暂停、屏蔽和事件版本校验保留原有回归。
6. 使用真实本地 Git 与模拟 glab，读取另一主机提交的 GitLab 部署记录；目录和文件 API 固定到同一完整提交，原工作区 HEAD 和状态不变，未传递记录的凭据字段。
7. 远端记录接入关联 MR 合入版本与生产部署回执；403/503、目录范围超限、越界路径、大文件及符号链接不成为成功证据。失败部署保留失败状态；来源不可用保留旧快照但不认证生产成功；404 的可选契约或目录视为无记录。
8. 运行 JSON 未提交时，读取契约指定的 Markdown 部署策略和仓库内验收报告；固定版本、越界/隐藏/外部链接拒绝、围栏和凭据行省略、未执行业务复测的边界保留。文档不转为结构化运行回执，报告读取失败则标明来源不可用。

原有“无需逐事项交办、调查后在独立 codex/work-* 分支实现、平台重复验证并提交关联 MR”的完整回归继续通过。完成只读评估并不自动扩大工作范围；合入和部署仍不由这些本地回归触发。

## 实际命令与结果

日志位于 Git 忽略的 `.runtime/controller-autonomy-20261106/`。

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck` | PASS；随后构建再次包含 TypeScript 检查 |
| `npm test` | PASS，403/403，0 跳过；isolated-tests.log |
| `npm run build` | PASS，主机、客户端和界面构建完成；isolated-build.log |
| `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-controller-contract.mjs` | PASS，已安装 SDK、隔离合成模型；isolated-sdk-controller.log |
| `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-channel-contract.mjs` | PASS；isolated-sdk-channel.log |
| `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-plugin-contract.mjs` | PASS，真实 SDK 的隔离插件加载/卸载；isolated-sdk-plugin.log |

首次依赖准备 `npm ci --ignore-scripts` 因公司包源 ECONNRESET 失败；读取已有本机发布 491dbb6，逐字确认 package.json 和 package-lock.json 一致后复制其完整 node_modules，随后通过上述验证。初期两个针对性场景因合成目录职责被刷新、消息时间落在历史导入边界前而失败，修正 fixture 后纳入完整回归；不将这些失败冒充产品缺陷的 red 证据。隔离副本初次知识审计因漏带已忽略的官方认证程序出现两个引用缺口，补入本机已有文件后复核通过。

`node scripts/codegraph/knowledge.mjs audit --strict-all` 和 `node scripts/codegraph/knowledge.mjs export` 已通过，开放本地引用缺口 0；`git diff --check` 通过。`node scripts/codegraph/bootstrap.mjs` 已通过，源码与文档索引已刷新；外部未验证引用仍保留其分类。

## 实际业务仓库只读采样

在本地执行 `node --import tsx --input-type=module`，通过 here-doc 调用 `readProjectActivity` 读取已登记的 TencentDB-Agent-Memory 项目（90 秒取消边界，未传入待写操作）。实际 GitLab 文件读取通过：取得部署策略和两份部署验收报告，remoteRecords 可用；平台 Deployment 接口记录为 unavailable。原始采样只落在忽略目录 business-project-evidence.json，命令摘要见 real-evidence-probe.log。

这次采样验证了运行 JSON 未提交时仍能读取仓库 Markdown 的路径。取得的报告为 2026-11-02 和 2026-10-12，另有本机运行记录缺部署时间；它们不能证明本次 kind/权重修复已部署，因而没有发送上线通知，也没有宣称环境当前健康。

## 未执行与剩余项

没有合入 develop、部署或重启 DSH、改变模型或思考等级、触发真实业务 worker、调用真实联系人发信，也没有部署业务服务。运行中的插件仍是先前已安装版本；真实模型端到端语义效果未联调。

remoteRecords 目前覆盖 GitLab 默认分支的 environment-evidence.v1、state_root/deployments 目录，以及契约 documents.deployment 指向的 Markdown 和至多四份链接报告，不能泛化为已读取所有 GitLab 文档或历史。非平台分支与缺少事项 ID 的人工 MR、独立沟通义务账本、持久取证游标和更细粒度调度仍待演进，详见复盘。主控对事实相关性、真正业务选择和工作范围的语义判断仍依赖模型；单元测试不替代长期真实运行评估。
