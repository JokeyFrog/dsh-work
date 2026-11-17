---
status: evidence
updated: 2026-11-17
---
# 主控主动答复开关验收

需求：主控配置提供主动答复开关，默认关闭，关闭后所有面向来源会话的答复保存为推荐，由本人确认发送；发布构建沿用关闭默认。

基线 `origin/develop` 为 `33251f46fb2392b33cde17101d88dbe1c59f81a2`，任务分支 `codex/controller-auto-reply-switch-20261117`。实现以[主控契约](../controller.md#主动答复开关2026-11-17)、[统一策略](../../src/controller-reply-policy.ts)、[发送边界](../../src/workbench.ts)、[来源澄清](../../src/source-clarification.ts)和[配置页](../../web/controller.tsx)为准。

## 行为验证

十项新增回归覆盖新建与旧配置默认关闭、高置信度即时答复转推荐、生成核验中关闭立即生效、已排队自动答复转推荐后重新开启仍保持人工发送、来源澄清展示并手动发送一次、有效项目自动反馈规则无法覆盖关闭开关、发送意图落盘后关闭阻止网络调用、关闭再开启仍取消原发送、HTTP 严格布尔输入及保存/待生效配置迁移。原有自动答复场景明确开启开关后继续验证。

`pnpm test` **1136/1136**，`pnpm run build`（含类型检查）通过。默认关闭场景保留自动调查/推进设置及全局暂停状态，推荐保留原核验时间、来源和证据版本；新输入使旧草稿失效的既有回归继续通过。

## 页面与安装契约

通过仓库既有 Python Playwright 入口验证，视口 **1920×1080 CSS 像素**：通用设置默认未勾选，键盘空格开启，保存并刷新保留；再次关闭、保存并刷新仍关闭。三类模型/并发设置、五分类和明暗主题检查通过，无页面错误；两种主题截图已逐张复核。

推荐回复既有页面回归通过八组检查：浅色建议在采用前不能发送，Tab/触屏采用，可编辑并跨会话保留，确认发送只记录一次，过期草稿及未知回执保持原边界，重新加载不恢复旧建议。专用来源澄清采用走真实后端来源、问题与独立复核校验；单元场景使用合成 CLI 回执，未对真实联系人发信。

运行中保存配置的消息体验回归通过九组检查：页面说明开关立即生效、其他配置下次任务生效，实际主控与待生效配置均保持主动答复关闭，当前任务沿用原模型，下次任务接入新配置。项目绑定、文案、CodeGraph 严格引用审计及索引重建通过；两条已登记的历史来源缺失保持原状态，当前本地阻断为零。

本机安装 Electron 以 `ELECTRON_RUN_AS_NODE=1` 运行 `tests/dsh-controller-contract.mjs` 与 `tests/dsh-plugin-contract.mjs`，原生 SDK 的会话/模型/JSON 协议和插件识别/隔离安装/卸载契约通过。使用合成模型与隔离 profile。

## 发布构建默认

执行 `npm pack --json --pack-destination .runtime/auto-reply-switch`，检查清单未包含 `.runtime`、`.dsh` 或用户状态，再解包并执行 `node tests/controller-reply-package-contract.mjs <解包目录>`。实际随包 `lib/index.js` 在隔离数据目录启动，通过以下检查：旧配置及待生效配置缺少字段时关闭；原自动草稿转为推荐且保留原快照与核验时间；已有明确 `true` 设置保留。包内代码与源码使用同一关闭默认，没有发布专用开启覆盖值。

包测试为本地候选构建，未发布新版 Release、覆盖已发布 0.3.2 或重载真实 DSH。当前真实安装版本仍以[环境记录](../environments/local-dsh.md)为准。

## 证据位置

原始测试、构建、安装 SDK、包清单和项目绑定检查在忽略目录 `.runtime/auto-reply-switch/`；浏览器结果和截图在 `.runtime/verification/work-surface/`。系统默认 Python 缺少 Playwright，改用 Home 已有 `verify-venv`；早期包装器留下的本任务 fixture 端口已核对工作目录并停止，最终以独立端口和直接 Node 服务运行通过。

实现提交 `19311fbd5bb045264785f116643067bb995f743f` 已推送至任务分支，审查入口为 [MR !125](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/125)。
