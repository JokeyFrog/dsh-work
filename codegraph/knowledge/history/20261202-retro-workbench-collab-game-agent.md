---
status: history
updated: 2026-12-02
---
# 近期多轮对话复盘与工作台、人机协作及游戏构建 Agent 优化

基于 2026-11-20 至 2026-12-01 共 53 轮 DSH / Codex 实际会话日志（含《阳光牧场模拟器》与《墨韵拆字》多轮研发及真机验收记录）开展 `/retro` 复盘，围绕工作台流转闭环、人机协作韧性及游戏构建 Agent 底座落地根因优化。

- **工作台整体流转**：新增 [src/game-workbench-mcp.ts](../../../src/game-workbench-mcp.ts)，为 Codex 工作区会话自动挂载内置 `amr_game_workbench` MCP（18 项 `game_studio_*` + 4 项 `game_center_*` 工具），支持跨已打开 DSH 工作区的安全路径解析并拦截误在 `dsh-work` 插件仓库建游；新增 `POST game-center/ensure-project`（[src/game-center-http.ts](../../../src/game-center-http.ts)）与 `POST game-studio/create-todo`（[src/game-studio-http.ts](../../../src/game-studio-http.ts)），打通未绑定工作区小游戏一键接入工坊及品质阻塞项转入原生「开发待办」；全链路新增微信真机预览二维码 `previewWechat`（[studio-engine/core/wechat.mjs](../../../studio-engine/core/wechat.mjs)、[web/game-studio-page.tsx](../../../web/game-studio-page.tsx)），支持工坊页内与 Codex 对话流内嵌扫码。
- **人机协作与长会话韧性**：将 `playtest.mjs` 手机端默认截图缩放收敛至 `1.25x`（JPEG `quality: 68`）降低约 75% 多轮 `view_image` Base64 体积以防上游 `HTTP 413`；在 `src/codex-harness.ts` 将 `model_providers.amr_dsh.stream_max_retries` 收敛至 `2` 避免 180 秒流式截断空转；在 `src/codex-mirror.ts` 将 `end()` 改为幂等且仅标记未完成条目；在 `src/codex-error-message.ts` 补充 `HTTP 413`（`/compact`）与流式空闲截断的可执行恢复提示。
- **游戏构建引擎与技能门禁**：在 [studio-engine/runtime/weapp-adapter.js](../../../studio-engine/runtime/weapp-adapter.js) 注入 `wx.setInnerAudioOption({ obeyMuteSwitch: false, mixWithOther: true })`、WebAudio `AudioNode.connect` 链式返回兼容、`createDynamicsCompressor`/`createStereoPanner` 降级与触摸/切前台自动 `resume()`，根治真机静音；升级 [.agents/skills/game-studio/SKILL.md](../../../.agents/skills/game-studio/SKILL.md) 与 [.agents/skills/game-studio/CRAFT-RUBRIC.md](../../../.agents/skills/game-studio/CRAFT-RUBRIC.md)，固化双指并发触控、手机第一人称下握持视角、多工序玩家工具自主切换与工匠评分、组合解谜防乱点与空间拓扑校验、`pointerup` 360° 成果展示及舒适声学混音准则。详见[小游戏工作台](../../../docs/game-studio.md)与[游戏中心规范](../../../docs/game-center.md)。
- **验证边界**：已完成类型检查、全套构建、单元与集成测试及 Playwright 1920×1080 / 390px 隔离浏览器回归（证据位于 `.runtime/verification/work-surface/`）；模拟微信 CLI 与无头浏览器验证不替代真实微信开发者工具登录态出码及 iOS/Android 真机最终验收。
