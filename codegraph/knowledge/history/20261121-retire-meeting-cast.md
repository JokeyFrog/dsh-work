---
status: history
updated: 2026-11-21
---
# 退役会议室投屏功能

按用户要求移除会议室投屏功能：

- 删除独立 Windows 投屏启动器 `native/meeting-cast/`、构建脚本 `scripts/build-cast.ts`、后端驱动与下载实现（`src/wondercast.ts`、`src/cast-package.ts`、`src/cast-portable.ts`、`src/cast-portable-manifest.json`）以及对应测试（`tests/cast.test.ts`、`tests/cast-client.test.mjs`、`tests/cast-portable-contract.mjs`），并移除不再使用的 `ws` 与 `@types/ws` 依赖。
- 清理宿主客户端（`src/client.js`）的“会议室投屏”菜单入口、图标与弹窗，以及 `src/http.ts`、`src/project-http.ts`、`src/workbench.ts`、`src/platform.ts`、`src/github-release-client.ts`、`scripts/build.mjs`、`scripts/release-plugin.ts` 中的投屏路由与资产校验。
