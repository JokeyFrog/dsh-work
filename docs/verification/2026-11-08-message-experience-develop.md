---
status: evidence
updated: 2026-11-08
---
# 消息体验与 Mac 布局 develop 集成验收

用户明确要求将本次功能合入 develop。本轮只移植原提交 cef49278e4f5795d3ec3d80579f379a99aa463b8（消息复制、运行时配置、像素进展、统计跳转及 Mac 标题分行），从 origin/develop 的 03516ae01fcd6deaa11085e2385bf5c7e319b687 建立隔离分支 codex/merge-message-experience-20261108，以 cherry-pick -x 形成 80cebd0。原工作区及其并行任务保持原状。

源分支同时包含 c4bf488 的独立登录修复与 058d52e 的安装验收记录，不属于本次请求。本轮已核对 vendor/ 和 tests/auth.test.mjs 与 develop 基线完全一致；src/、web/ 及本次五个测试文件与 cef4927 完全一致。该版本不依赖新增登录修复。

## 合入与冲突

唯一冲突为可重建的 codegraph/snapshots/documents.jsonl，已针对目标分支的实际文档重新 export。没有业务代码冲突。原功能验收记录保留，目标分支的结果由本报告补充，不能把源分支的 416 项测试数量用于本轮。

临时依赖和证据仅位于 Git 忽略的隔离工作目录。官方 CLI 二进制属于本地忽略依赖，本轮从现有项目副本补齐到隔离目录，并核对两个 SHA-256 与 vendor/PROVENANCE.md 一致；未执行真实认证或服务请求，没有改变真实安装链接、账号、模型或运行状态。

## 本地验证

| 命令 | 结果 |
|---|---|
| `pnpm run build` | PASS，类型检查及宿主、客户端和页面构建通过 |
| `pnpm run test` | PASS，407 项，0 失败 |
| `tests/work_surface_browser.py --message-experience-only` | PASS，7 组新增流程，0 页面错误 |
| `tests/work_surface_browser.py` | PASS，79 项，0 页面错误 |
| `tests/work_surface_browser.py --styles-only` | PASS，30 项，0 页面错误；未作原生 CSS 数值对照 |
| 安装版 Electron 执行 `tests/dsh-controller-contract.mjs` | PASS，隔离会话及合成模型 |
| `git diff --exit-code cef4927 -- src web tests/browser-fixture.ts tests/browser-shell.tsx tests/controller.test.ts tests/work-progress.test.ts tests/work_surface_browser.py` | PASS，本次功能源码无偏移 |
| `git diff --exit-code origin/develop -- vendor tests/auth.test.mjs` | PASS，未混入独立登录修复 |
| `git diff --check` | PASS |

浏览器使用现有 with_server.py 与 browser-fixture.ts，本地端口依次为 4381（新功能）、4382（普通流程）、4383（样式），通过项目既有 Python 环境执行。覆盖 1920×1080、900×900、620×900、390×844，含 Mac/Windows 布局、原生导航模拟、剪贴板、运行中保存及下一次模型调用、主题及减少动画。新流程截图保存在本隔离工作区的运行目录，视觉范围与原功能验收相同。

原始日志位于本隔离工作区 .runtime/integration/，截图位于 .runtime/verification/。`node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`、`node scripts/codegraph/bootstrap.mjs` 均 PASS，本地引用缺口与阻断引用均为 0。剩余边界：真实宿主未重载，Windows 原生应用与真实模型未联调；本次是 Git 分支集成。

修改文件：本次功能的 26 个文件沿用[原验收清单](2026-11-08-message-experience.md#修改文件)；本集成另增本报告和 `codegraph/knowledge/history/20261108-message-experience-develop.md`，并重建 `codegraph/snapshots/documents.jsonl`。
