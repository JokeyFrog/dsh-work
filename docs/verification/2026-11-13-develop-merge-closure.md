---
status: evidence
updated: 2026-11-13
---
# develop 合入复核与事项关闭验证

基线为 develop 的 `6d18284d8eb966345cf78f48762e8cbf50c75502`。用户要求 DSH 主控复核已关联项目的事项时充分提取 develop 合入记录，已形成分支并完成合入的事项应收尾。运行规则见[复核指令](../../agent/controller-lifecycle.md#合入复核与关闭)，协议与状态边界见[生命周期契约](../controller-lifecycle.md#develop-合入复核与关闭2026-11-13)。

## 改动与本地验证

- 周期采样读取 GitLab 最近 50 条已合入 develop 的 MR；新增 mergeHistory 按关键词和分页补读更早记录，沿用原回合预算。mergeDiff 重新读取 MR，验证同仓源分支、目标 develop、完整合入版本和远端分支头包含关系。使用登记仓库的只读 API，不更改关联项目检出。
- projectMerge 关闭提议逐项引用原验收条件和本轮已读差异；满足条件时直接转为 closed，不依赖聊天解决回复和七天等待。聊天关闭协议保持独立。原代码交付的合入后验证、在途/不确定执行、未解决问题、复测及通知仍需完成；暂停事项保持暂停。
- `npm test`：826 项通过。新增覆盖 pending/failed/tracking/done 的合入关闭、条件与来源缺失、其他项目或分支、未验证代码交付、在途/不确定执行、图片和后文未读、同步过期、暂停及剩余通知；保留原聊天关闭回归。
- 生命周期合成链路实际经过 mergeHistory、mergeDiff、事项校验、关闭、落盘和下一轮停止复核；没有聊天解决回复，且同版本聊天专项曾决定保留。关闭仍成功，未派发 worker。远端模拟接口验证历史第二页、搜索、MR 状态/版本变化及 develop 不包含合入版本时的拒绝。
- `npm run build`（含类型检查）通过。界面文件未改动。

## 真实只读核验

2026-11-13 对本仓 GitLab origin 调用新读取路径，返回 50 条 develop 合入记录和 nextOffset=50。实际读取 [MR !51](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/51) 的差异，核实目标 develop、合入提交及当时分支头均为 `6d18284d8eb966345cf78f48762e8cbf50c75502`。此结果证明接口和差异读取可用；真实业务事项的模型判断及自动关闭尚未验收。

原始本地输出位于忽略的 `.runtime/` 下本任务 develop-merge 前缀日志。没有读取或改写真实待办状态，没有向联系人发送消息，没有重载运行中的 DSH。

## 文档与交付

严格引用审计仍有一处基线缺口：[本机 DSH 契约](../environments/local-dsh.md)引用的 HikLink 官方认证程序目录未补入当前克隆，相同引用已存在于基线。本次新增文档引用已核对；文档图导出完成，代码索引重建流程在文档门禁因该缺口返回非零，不记作全部通过。未补齐该运行资产或验收发布制品。

实现提交 `0573262b44e66a05092b4f1e29c424c07981c01d` 已推送至 `codex/develop-merge-closure-20261113`，通过 [MR !52](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/52) 交付 develop；实际合入以远端 MR 及分支为准。


## 首次真实复核暴露的证据衔接缺口

用户随后要求本机重载并验证实际关闭。在保留配置与原数据的本机运行中，主控对原 ilr_308 事项提出 projectMerge 关闭建议，却把 GitLab 合入线索 ID 填入 diffId。该线索只有 MR 摘要，尚不能替代固定差异和 develop 祖先关系核验。原取证循环没有自动补读，最终关闭校验又在循环外，故这类建议会在发布时失败。

新增确定性回归先复现“关闭必须引用本轮已核验的关联项目 develop 合入差异”，再补齐三处衔接：关闭建议触发对应 mergeDiff 和缺失的完整本地后文补读；补读后由主控重判；发布前的关闭校验也进入原有一次证据纠正预算，给出已读差异 ID，串行发布仍重复核验。closureHistory 仅接受当前生命周期事项，沿用上下文与图片预算。运行指令明确取 mergeDiffs.id，保持原验收与授权。

四类生命周期回归覆盖显式读取、误用候选编号、补读后仍用候选编号及完整后文补读。完整 853 项与含类型检查的构建通过。实际本机部署、真实主控最终决定与保留核对另见[本机验收](2026-11-13-develop-merge-closure-deployment.md)。
