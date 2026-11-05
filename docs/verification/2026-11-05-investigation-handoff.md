---
status: evidence
updated: 2026-11-05
---
# 调查简报与原图交接验证

范围：amr-test-work 0.2.0 / DSH 0.2.1-rc.5。本次直接反馈为验收依据；`glab issue list` 未找到开放关联 Issue。只修复本地自动调查及后续执行的输入，保留现有路由和权限。

只读核对本机两次相关调查：原始首条输入分别 11077、10988 字符，均只有 text 内容块；输入直接含整个 Todo、projectMatches、inputKey、routingCheckedAt。原来源图片已有 reading 摘要，但未成为原生图片输入。证据未显示主控推理过程被转发。日志与原始响应仅保存于忽略目录 `.runtime/investigation-handoff/`，未修改真实状态、重启应用或重跑任务。

## 复现与验证

- `node --import tsx --test --test-name-pattern='investigation handoff' tests/controller.test.ts`：修复前失败，实际图片内容块 0、预期 1；修复后通过。测试走 Workbench → 自动推进 → DshHost → 原生 prompt，覆盖调查与后续执行，验证图片字节、来源 ID、简报字段及内部状态排除。
- `node --import tsx --test tests/controller.test.ts`：146 项通过；下载失败、损坏图片、暂停、退出、缺失来源、图片额度和纯文本场景通过。
- `pnpm run typecheck`：通过。
- `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-image-contract.mjs`：通过。安装 SDK 真实解码与附件持久化、目标 prompt 图片内容块、来源标识、重建附件存储后的可读性、损坏图片拒绝；模型调用为模拟。
- 完整共享工作树 `pnpm test`：256 项中 255 通过、1 失败；失败位于并行历史展示改动的“continuous transcript preserves all segments”测试，未纳入本次提交。

- 隔离提交树 `pnpm test`：252 项通过、0 失败，只包含本次修改与当前已提交基线。
- 隔离提交树 `node node_modules/typescript/bin/tsc --noEmit && node scripts/build.mjs`：类型检查和完整构建通过。最初 `pnpm run build` 因隔离目录共享依赖的启动脚本路径错误而失败；改用上述等价直接入口通过，未修改依赖或真实插件产物。
- 隔离提交树使用已安装 Electron 运行 `tests/dsh-controller-contract.mjs` 与 `tests/dsh-image-contract.mjs`：通过；主控 token/压缩/重放及图片契约均通过，模型为模拟。
- `node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`、`node scripts/codegraph/bootstrap.mjs`、`git diff --check`：通过。隔离文档图另外导出，避免将并行文档修改一并提交。

## 边界

未执行真实模型视觉语义验收、未部署或重启 DSH、未重新派发历史调查。旧会话保留原始证据。普通 file 附件、云端派发、手动直接执行未扩展。本次未改页面，无新增 UI 视觉验收要求。
