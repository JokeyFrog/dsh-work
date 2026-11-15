---
status: evidence
updated: 2026-11-15
---
# 主控常驻运行五项补强验收

用户要求完整补强前轮确认的五项问题。起始基线为 develop `16acf93`，交付前快进整合 `bd5169e`，任务分支 `codex/controller-runtime-hardening-20261115`。沿用[常驻运行契约](../controller-runtime.md)及状态格式 v2，新增直接输入和通知目标字段均为可选；没有数据迁移或真实业务写入。

## 复现与修复

`node --import tsx --test tests/controller-runtime.test.ts` 首轮六项全部失败，原始日志为 `.runtime/controller-hardening/red.log`：保存第一份接收快照后无正文；旧 unknown 回执重投未执行；恢复模型运行中换绑仍提交；恢复提问没有原生答复；无 Bot 的原生进展未入队；挂起本地记录阻塞其他通知。六项分别覆盖五项问题及旧版回执兼容。

| 问题 | 修复与永久回归 |
| --- | --- |
| 接收与入队之间丢请求 | 完整输入和关联回执同一快照保存；第一份快照后中断、磁盘恢复和两次重投仅处理一次；旧版仅 unknown 回执可恢复 |
| 恢复绕过代次 | 直接输入保存并恢复原通道，通过同一交互队列提交；模型期间 g1→g2 换绑后拒绝旧结果，不创建待办或 g2 通知 |
| 已整理但未回答 | 恢复保留 interaction、原通道历史及引用，实际原生答复进入持久 outbox；业务重试不重复原生答复；稳定 requestId 可从原生日志补回缺失的本地完成标记 |
| 原生进展依赖 Bot | 原生通知固定入队时会话；无 Bot 可以保存，换绑和活动会话轮换后仍只写原目标一次；待写入目标暂缓原生归档 |
| 慢投递阻塞队列 | 不同通知组独立、最多四组并发；原分片顺序保持，每次发送有 25 秒截止；挂起写入不阻止独立通知，重复超时受取消收尾上限约束，取消后迟到解析不追加记录 |

附加故障注入分别在 `.runtime/controller-hardening/native-receipt-red.log`、`late-ack-red.log`、`retention-red.log`、`archive-red.log` 记录原生完成标记缺失、迟到准入 ACK、正文标记/历史窗口及归档目标的问题。相应回归已纳入 `tests/controller-runtime.test.ts`、`tests/history-loading.test.ts` 和安装 SDK 契约。原生准入回调绑定原 watcher，避免结束下一问题。

## 执行结果

环境为 Node.js **24.15.0**、提取的安装 DSH SDK **0.2.2-rc.2**。模型、平台和凭据均使用合成替身；SDK 会话、事件、模型选择和压缩使用安装包实现。日志位于忽略的 `.runtime/controller-hardening/`。

| 命令 | 结果与范围 |
| --- | --- |
| `npm test` | 原基线 952 项通过；快进整合后 954 项全部通过，包含本轮新增 11 项输入、原生答复及投递回归 |
| `npm run build` | 类型检查及生产构建通过 |
| `npm run test:copy` | 通过 |
| `node --import tsx tests/dsh-controller-contract.mjs <SDK_ROOT>` | 安装 SDK 契约通过，新增稳定原生请求在冷重建 Session 后从日志恢复，零次重新提交；其余上下文、压缩、模型选择、token 和输出参数回归保留 |
| CodeGraph `bootstrap`、`audit --strict-all`、`export` | 通过，当前本地引用缺口及阻断均为 0 |
| Home `check_projects.py --checkout worktrees/workbench/controller-runtime-hardening` | 工作区绑定通过 |

`SDK_ROOT` 为本机已提取安装包的 `dsh/node_modules`。本轮主控恢复与投递断点由永久测试驱动，未修改安装应用。界面源码未改变，没有将模拟测试解释为真实桌面、第三方网关或长期运行验收。

最终整合日志为 `regression-integrated.log`、`build-integrated.log` 和 `sdk-controller-integrated.log`。源码及文档更新后重建 CodeGraph，执行 `audit --strict-all` 和 `export`，结果见同目录 `codegraph-*.log`。

## 交付边界

本轮没有部署、真实联系人发信或破坏性外部操作。待发 unknown 仍需核对，通道代次、暂停、原有授权和稳定发送键继续生效。提交和 MR 以本验收所在任务提交及仓库记录为准。
