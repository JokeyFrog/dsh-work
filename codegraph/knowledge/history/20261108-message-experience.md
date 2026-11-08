---
status: history
updated: 2026-11-08
---
# 消息体验、运行配置与 Mac 顶部布局

用户直接要求消息复制、整理中配置可改且下次生效、像素形象与悬停进展，并追加同步提示收起、待处理数量纠正及可点击导航、Mac 模式切换遮挡修复。未发现开放关联 GitLab Issue，按对话要求实现。

待处理提示原仅统计 failed，pendingTodos 又只统计 pending/tracking，与列表 pending/failed/tracking 三种状态不一致。最小回归复现预期 3 实际 2；改为计数与列表共享 isPendingTodo，不额外改变任务生命周期。嵌入跳转复用受来源校验的宿主消息通道。

主控配置使用持久 pendingConfiguration；当前任务完成前不改活动设置，下次串行入口切换最新有效设置。活动消息与可见输出仅保留在进程内，文本片段有界，不存 reasoning 或持续写入状态文件。消息复制复用浏览器剪贴板，并明确失败反馈。像素角色以 SVG 和主题语义色绘制，减少动态效果时停用动画。

Mac 的宿主没有 Windows 独立标题栏，conversation.header 的标题与全局切换按钮争用顶行。只读核对安装版 DSH 0.2.1-rc.5 后，通过公开槽位在 Mac 预留 48px；Windows 及 32px 切换按钮尺寸保留。

本地 416 项单元测试、79 项普通浏览器回归、30 项样式回归、7 组新功能流程及真实 SDK 隔离契约通过。原始证据保存在忽略目录；[验证报告](../../../docs/verification/2026-11-08-message-experience.md)区分本地验证和真实宿主边界，[当前能力](../current/work-surface.md)及[主控契约](../../../docs/controller.md)记录长期事实。基线 c4bf488；本记录与实现同一提交，最终哈希见 Git 历史。没有部署、真实模型请求或对外发信。
