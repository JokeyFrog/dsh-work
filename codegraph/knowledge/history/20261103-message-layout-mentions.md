---
status: history
updated: 2026-11-03
---
# 2026-11-03 · 本人消息右排与 @ 所有人

用户要求修复自己消息全部靠左，并获取群组 @ 所有人消息。基线 develop / d480743；本记录与实现同批提交，提交标题为 `Fix own message alignment and include group-wide mentions`，最终提交可由本记录 Git 历史定位。

根因：own 消息仅着色；attention 只匹配账号；已完成旧扫描不会重跑。改为本人 flex 反向布局、`all` 精确提及匹配及持久化扫描版本。保持近 30 天、每会话最近一条、本人广播排除以及现有扫描限额；只改变展示和收件箱资格，不改变主控派发规则。

本机既有消息证实 `all` 标记，未输出正文到知识库。新增两项单元回归和真实渲染断言均先复现失败再通过。89 项测试、构建、42 项浏览器检查通过；详情见 [验证记录](../../../docs/verification/2026-11-03-message-layout-mentions.md) 与 [当前事实](../current/work-surface.md)。未重启真实 DSH，升级后首次补扫需要后续同步批次。
