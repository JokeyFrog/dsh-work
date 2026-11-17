---
status: historical
updated: 2026-11-17
---
# 项目概览主题与退出按钮

用户要求修复关联项目悬浮卡与当前主题不符，并把退出登录做成按钮。基于远端 develop `c6b28d1cb3b7ee064b3a2d6ec77f9701f9486ad9` 建立 `codex/sidebar-theme-logout-20261117`。

只读核对本机 DSH 0.2.2-rc.2 CSS，确认 HoverCard 使用 `--dsw-alias-hovercard-bg`。原代码与替身同用错误的 `--dsw-hovercard-bg`，旧测试因而假通过；修正替身后明确复现浅色背景断言失败，再修改插件局部变量。退出按钮复用原生 outline Button，增加可见边框、主题悬停/焦点与忙碌状态，并为用户名保留收缩空间。

1136 项测试、构建含类型检查、1920×1080 三次明暗切换与退出成功/失败/在途回归通过。全站样式入口仍失败于已登记的设置页字号差异，不作为本轮通过项。严格文档审计与导出、代码索引重建及差异检查通过。

长期契约见[样式规范](../../../docs/ui-style.md#项目悬浮卡与退出按钮2026-11-17)，实际证据和生效边界见[验收记录](../../../docs/verification/2026-11-17-sidebar-appearance.md)。本轮未发布或重载真实 DSH。

实现提交 `392d037af026f288a3b62080d84361a4d07c32f6` 已推送至任务分支，审查入口为 [MR !129](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/129)。
