---
status: history
updated: 2026-11-04
---
# Work 菜单与主控专属图标

用户要求插件菜单在名称前显示与 DSH 原生风格一致的图标，并为项目区主控增加与项目目录对齐的专属简约图标。基线 `692fac4`，在 `develop` 实现，本记录与代码一同提交。

原客户端在 Work 模式对菜单图标插槽返回空内容，折叠后显示两字占位，主控行仅有文字。本轮直接使用宿主公开 Regular 图标；更多菜单通过 `MenuItemButton.icon` 显示，主控复用 `IconAgentPresetOutlineRegular` 并对齐文件夹行的尺寸、颜色和间距。没有增加图标依赖或修改应用包。

已完成类型检查、226 项单元测试、构建、本机 SDK 13 个图标导出核对及侧栏浏览器 6 项组合检查（0 页面异常）。浏览器首轮缺少合成主控会话编号，补齐限定用例的响应后通过。详细命令和证据边界见[验证记录](../../../docs/verification/2026-11-04-sidebar-icons.md)。

长期事实写入[项目助理与界面](../current/project-assistant.md)，来源登记在[项目源映射](../sources/project-source-map.md)。本轮未重载真实 DSH，浏览器宿主与图标为契约替身；真实应用生效及原生视觉复核留待重载后执行。
