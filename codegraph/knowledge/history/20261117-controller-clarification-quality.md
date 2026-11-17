---
status: historical
updated: 2026-11-17
---
# 主控最小必要澄清与单一联系渠道

用户以实际截图指出长串追问、截图扩范围和内部编号外露，随后补充群聊与私聊重复联系。只读发送回执发现同一联系人四次收到六、五、一、六项问题，私聊存在改写后的截图环境重复问询。详细事实、版本及验证边界见[验收](../../../docs/verification/2026-11-17-controller-clarification-quality.md)。

从 origin/develop 的 5147202 建立 `codex/controller-clarification-quality-20261117`。生成和独立复核共用策略：答案必须影响当前下一步，补充材料先用于原事项，默认一问、最多两个相关问题，正文依次说明来源、目的和问题；问题 ID 留在证据。报告可提供独立的来源和目的字段。

来源报告发送增加独立质量复核；直接事实澄清同样要求 clarificationAppropriate。联系人跨群/私聊检查等待及不确定投递，沿用已有渠道；发送前重验当前证据和正文。缓存减少同版本重复核验，瞬时失败退避；有界后台任务避免新增核验拖住 monitor。

初始四项红例均复现，新增 18 项回归；1120 项完整测试、构建及安装版 controller/plugin 两项隔离契约通过。本轮未重载或对外发信。实现提交 `cc59171ecb7c245564a7e53cfd74c120b43b0447` 已推送，关联 [MR !123](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/123)，目标 develop；实际合入回执以该请求和 Git 祖先关系核对。
