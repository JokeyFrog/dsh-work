---
status: evidence
updated: 2026-11-08
---
# 主控证据与通知重构验收

基线为 b07fb10。沿用[上一轮验收](2026-11-08-controller-continuity.md)、[主控生命周期契约](../controller-lifecycle.md#人工合入调查与上线通知)和已关闭的 GitLab #1。项目没有待处理的关联 Issue。

## 职责和修改文件

| 范围 | 调整 |
| --- | --- |
| 项目活动 | [project-activity.ts](../../src/project-activity.ts) 管理活动数据、可用来源、已读差异的版本检查、观察条件和各环境最新部署。项目采集集中在 [project-evidence.ts](../../src/project-evidence.ts)，GitLab 和 GitHub 使用注册仓库对应的只读客户端。 |
| 部署与通知 | [pull-request-tracking.ts](../../src/pull-request-tracking.ts) 使用共享的最新回执与版本包含判定。[deployment-notice.ts](../../src/deployment-notice.ts) 校验请求或撤回原文、人工通知及部署证据。[automatic-reply.ts](../../src/automatic-reply.ts) 收集可引用证据，执行去重及独立复核，生成待发送答复。 |
| 主控调用 | controller.ts、controller-retrieval.ts、controller-followup.ts、controller-lifecycle.ts、controller-closure.ts、controller-closure-review.ts、source-clarification.ts、worker-handoff.ts 更新为使用对应职责入口。 |
| 存储及显示 | types.ts 命名原有的消息引用和通知类型，todo-tracking.ts 提供共享通知状态，web/todo-progression.tsx 直接使用该状态。已有磁盘字段和答复标识格式继续适用。 |
| 回归与契约 | tests/controller.test.ts、tests/project-evidence.test.ts、tests/pull-request-tracking.test.ts、当前生命周期契约、本报告、CodeGraph 当前摘要、开发记录与文档图。 |

## 回归范围

- 项目仍打开时复核可预读活动。项目关闭后，关闭复核及后续事项复核都不会收到该项目的活动缓存。宿主项目列表离线时，关闭复核可以只用原会话的充分证据作出结论。
- 同环境同一最新时刻的成功与失败记录同时保留。MR 跟踪和通知均拒绝将冲突记录当作成功；其他环境的失败独立判断。人工 MR 即使与部署版本完全一致，也必须属于当前仓库。
- 以此前标识规则写入磁盘的 unknown 进展答复，在重载后引用同一证据时抑制重复复核与发送。原有回归同时覆盖未发送草稿、暂停、版本变化、独立复核门槛、通知撤回和发送状态。
- 在本项目实际 GitLab 上只读取得 4 条已合入 MR 线索，读取其中一条固定版本的差异片段（6000 字符），经当前 origin 核对相同版本。该操作验证了读取路径。

## 实际本地检查

| 命令 | 结果 |
| --- | --- |
| `npm test` | 完整测试 428 项通过，0 跳过 |
| `npm run build` | TypeScript、宿主、客户端与 Work 界面构建通过 |
| 用已安装 DSH 的 Electron 设置 ELECTRON_RUN_AS_NODE=1 分别运行 tests/dsh-controller-contract.mjs、tests/dsh-channel-contract.mjs、tests/dsh-plugin-contract.mjs | 三项隔离 SDK 检查通过 |
| `tests/work_surface_browser.py --auto-progress-only` | 隔离 Chromium 的事项跟进、上线通知显示和布局检查通过 |
| `node scripts/codegraph/bootstrap.mjs`、`node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`、`git diff --check` | 索引、文档图及差异检查通过，本地引用缺口 0 |

原始结果位于 Git 忽略目录 .runtime/controller-refactor-20261108。没有升级当前使用中的 DSH，也没有向实际联系人发信或写入业务环境。
