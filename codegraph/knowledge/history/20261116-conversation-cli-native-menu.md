---
status: historical
updated: 2026-11-16
---
# CLI 选择沿用原生模式控件

用户在本机首轮重载后提供截图并要求移位、原生菜单、去掉 CLI 前缀和增加小图标。实现复用原 AgentPresetSeat 入口及原生 Menu，触发器紧随模式控件；已有会话通过 header.actions 顺序 -9 保留入口，不占输入框工具行。终端图标使用宿主同色 16px 线条，原 CLI 状态和会话模型行为保留。

977 项、构建/文案及安装插件契约通过；以实际 SDK 模式、菜单、主题和图标渲染完成十七项浏览器检查，原聊天显示两种模式各五阶段保留。详见[样式验收](../../../docs/verification/2026-11-16-conversation-cli-native-menu.md)。该验收时运行版本仍为前轮 04c9f986b12d，新样式生效另记。
