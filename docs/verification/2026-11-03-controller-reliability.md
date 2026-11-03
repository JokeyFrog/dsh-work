---
status: evidence
updated: 2026-11-03
---
# 整理超时与调度验证

适用于工作台 0.2.0、状态格式 v2、DSH 0.2.1-rc.5。基线 develop / 1d057a7；用户要求请求等待 20 分钟、处理中不重复触发、错误不停止定时整理。实现契约见 [主控](../controller.md)。未关联开放 Issue，本次按用户直接要求实施；仓库缺少根指引提及的集成标准与 local-checks 文档，采用现有本地入口。

## 原因与改动

此前只读诊断：小请求 5.2 秒完成；当前待处理整批 40 条消息经相同模型端点在 192.799 秒完成，首段正文 184.667 秒，超过插件原有 120 秒硬限制。升级前后适配器及该批业务输入一致。原失败没有逐请求持久化轨迹，因此这些是当前批次复核，不能冒充原失败完整重放。证据保留在忽略目录 `.runtime/timeout-diagnosis/`，未将消息正文或凭据写入知识库。

- 提取和原生通知请求均允许 20 分钟；提示区分取消与超时，原生 prompt 挂起也受上限约束。
- 定时触发在队列繁忙时直接跳过；手动输入顺序执行。成功、失败均按结束时间重新计算间隔，不积压补跑；旧账号排队请求在退出后失效。
- 整理结果保存后，进展通知失败单独记录；历史上下文按时间排序并去除本批重复消息。
- 暂时同步故障不阻止整理已存消息，整理故障不污染同步状态；认证失效和暂停仍阻止自动处理。
- 错误、暂停、关闭和处理中分别显示；说明超时上限、间隔语义和自动重试。

## 本地验证

| 命令/检查 | 结果 |
|---|---|
| `node --import tsx --test --test-name-pattern='failed extraction waits\|interval ticks\|notification failure\|history is chronological' tests/controller.test.ts` | 修复前 4/4 失败，修复后 4/4 通过 |
| `node --import tsx --test tests/controller.test.ts` | 32/32 通过，覆盖队列、完整间隔重试、20 分钟边界、取消、通知失败、同步失败及原有派发去重 |
| `pnpm test` | 97/97 通过；首次全量检查暴露异步收尾与临时目录清理竞争，修正 fixture 等待后台结束后通过 |
| `node scripts/codegraph/knowledge.mjs audit --strict-all` / `export` / `node scripts/codegraph/bootstrap.mjs` | PASS；无阻断引用、代码图已刷新 |
| `pnpm build` | 通过，包含 TypeScript 检查和生产资源构建 |
| `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4324 pnpm run test:browser` + `PATH="$PWD/.runtime/ui-venv/bin:$PATH" pnpm run test:ui` | 48 项通过、无页面异常；1920×1080 和 390 宽新增重试、暂停/关闭、运行锁定检查，保留 900/620 宽及既有页面回归 |

超时边界通过可控时钟验证：2 分钟时继续等待，20 分钟前 1 毫秒仍等待，20 分钟时取消；没有真实空等 20 分钟。截图与原始结果位于 `.runtime/verification/work-surface/`，已检查桌面重试与窄屏处理中的真实渲染。

## 本机生效与边界

当前 Grok profile 原先没有显式 timeoutMs/streamIdleTimeoutMs，宿主流空闲默认 300000 毫秒。本次只增加这两个字段为 1200000；原 profile 已备份在 `.runtime/environment-operations/controller-timeout-20261103/`，模型、端点及凭据均保持原值。此 provider 设置同时适用于原生 DSH 对话；其他安装环境需单独核对。升级使用现有本地插件软链接及正常退出/重启，未改写业务状态或重发真实 worker。

宿主重启后的真实界面已显示 20 分钟和自动重试说明。2026-11-03 11:10:10 至 11:11:26（Asia/Shanghai），首次自动轮次在 75.612 秒内结束，已整理消息从 87 增至 127，整理与通知错误均为空；下一轮在 11:12:39 启动，与上一轮完成间隔 73.453 秒，满足配置的 60 秒下限。真实 Work 概览显示 40 条正在整理，待确认任务 2、执行中任务 0。原超时错误无需重新保存配置即恢复。未实际触发 worker、对外发信或验证真实云端派发。
