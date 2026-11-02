---
status: history
updated: 2026-11-03
---
# 主控一级菜单与登录能力核对

用户要求主控与消息同级并位于消息上方，同时询问 HikLink 是否自动续期。当前无打开的关联 GitLab Issue，按本次直接要求实施。

[主界面](../../../web/main.tsx) 复用一级导航；删除项目下重复入口。[主控面板](../../../web/controller.tsx) 保留工具栏通道设置，调整对应提示。契约见 [主控](../../../docs/controller.md)，验证见 [验证记录](../../../docs/verification/2026-11-03-controller.md)。

登录能力仅做源码与既有令牌测试核对，结论见 [当前摘要](../current/hiklink-auth.md)。未改变认证行为，未做真实账户登录恢复。提交可按本记录文件的 Git 历史追溯。
