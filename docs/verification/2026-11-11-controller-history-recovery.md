---
status: evidence
updated: 2026-11-11
---
# 历史 JSON 失败事项自动接续

用户要求查清 0ccf6169d9e1c64386e25903（按历史任务批量下发与状态监控）的停留原因，修复后验证、合入、重载 DSH 并复查实际处理。

## 原因与边界

旧版将 SyntaxError / ZodError 与业务取证缺口合并为 evidenceFailure，同版本三次后 blocked=true，选择器永久跳过；代码升级不改变 business version，所以已发布的格式恢复也不会唤醒旧事件。01:42 的 JSON 冻结随后因项目变化被唤醒，04:11 又因“推进引用了未读取的项目记录”停止。10:03 取证时已被新的项目证据变更唤醒，尚未成功提交新的事项复核。

项目 origin 列表只有提交摘要，projectEvidence 原来也只复制摘要。相关业务检出仍为 87d1cfaa，并无 c439a0db / bdde7b8c 对象；已登记的 GitLab API 可读这两份固定提交差异，主控却没有读取入口。因此主控和旧 worker 要求本人提供其本可只读获取的差异。

当前主工作区与安装源不同，初始 CodeGraph 索引也对应旧工作区；已在独立任务工作树建立本地索引并定向核对源码。用户路由中提到的 integration-standard 文档在本 DSH 仓库不存在，本次沿当前主控与本机 DSH 契约实施。

## 实现

- 区分 format、evidence 与 transient。格式失败前两次短退避，第三次起 30 分钟自动复核，后续最多每小时一次；真正的取证缺口仍保留原三次等待。旧版格式冻结记录自动恢复一次；新增正文读取能力用恢复版本标记对旧未读记录冻结再核对一次，原入口、错误和累计尝试保留，新能力下仍失败三次则继续等待。
- 消息与事项采用相同恢复规则，暂停、主控关闭和来源屏蔽仍拦截。技术错误记录为等待自动恢复，不再当作本人需回答的业务问题。
- projectEvidence 可读取注册仓库完整 origin SHA 的差异正文，GitLab 和 GitHub 均使用只读 API；复用原差异筛选、隐私过滤与大小限制。上下文副本承载正文，原项目快照不被修改。
- 原工作范围、测试/环境操作授权、合入/部署/业务验收区分保持。提交片段只证明可见代码。

## 本地验证

三条原冻结/格式冷却回归在修复前均失败。补充覆盖格式迁移仅一次、暂停/关闭/屏蔽、证据错误继续等待、消息原入口不重复、远端完整 SHA 与隐私过滤、GitHub 响应、主控实际 projectEvidence 读正文。用真实冻结快照只读回放，确认原业务事实与尝试历史未改而事件可调度。

真实只读探测已取得 c439a0db（5090 字符）与 bdde7b8c（6138 字符，含标题与限制说明）的差异片段，均含 testCarrierType；原业务检出未 fetch、切分支或修改。GitHub 字段按[官方提交 API](https://docs.github.com/en/rest/commits/commits#get-a-commit)核对。

完整测试、安装 SDK、发布及实际接续结果在下方记录。

本地 npm test 为 663/663 PASS，npm run build PASS；安装版 DSH Electron 的主控、通道、图片与插件四项契约 PASS；文档图 export 与 audit --strict-all PASS。原始输出在任务工作树 .runtime/recovery-diagnosis/，真实快照与探测在主仓库 .runtime/controller-history-recovery-20261111/，均不进入 Git。
