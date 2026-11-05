---
status: evidence
updated: 2026-11-05
---
# 项目设置、模型思考等级与页面恢复

按项目设置截图修正暗色悬浮背景，并将设置卡片改为与 DSH General 相同的分类导航和单列设置行。执行模型使用 DSH 的模型目录与精确模型的 reasoning 能力，保存时重新校验；插件会话和模型请求均应用有效选择。

用户补充页面打开或停留时偶发 Failed to fetch。浏览器复现首次状态读取断连，验证工作台自动恢复、清除已恢复的读取提示以及保存结果未知时仅提交一次。真实网络中断原因未从宿主日志确认。

基线为 codex/controller-closure / 7bf49bc。实际命令、SDK 合成请求、截图位置与部署边界见[本地验证](../../../docs/verification/2026-11-05-project-preferences.md)。
