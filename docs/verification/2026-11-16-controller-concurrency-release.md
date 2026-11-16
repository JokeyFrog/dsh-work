---
status: evidence
updated: 2026-11-16
---
# 主控并发默认值与插件发布

用户要求在 DSH 插件发布前，将消息整理、事项复核和推荐回复的并发默认值统一设为 1，最大可配置为 2。本轮从已查询的 origin/develop b1196633f425 开始，使用分支 codex/dsh-concurrency-limits-20261116。

## 原值与变更

| 配置 | 原默认 | 原范围 | 新默认 | 新范围 |
| --- | --- | --- | --- | --- |
| 消息整理 | 1 | 1–10 | 1 | 1–2 |
| 事项复核 | 未单独配置时沿用 maxWorkers，通常 3 | 1–10 | 1 | 1–2 |
| 推荐回复 | 3 | 1–10 | 1 | 1–2 |

界面、配置接口和工作池使用[统一限制](../../src/controller-concurrency.ts)。新请求只接受整数 1–2；状态加载将缺失、无效值补为 1，旧值超过 2 时收敛为 2，当前及待生效配置一起处理；待生效配置省略的字段继承已保存的合法值。合法的显式值保留，省略字段时保留现有配置；运行中的保存仍等待旧工作安全结束。任务执行容量 maxWorkers 继续独立配置。

## 验证

- pnpm test：988 项全部通过，包含旧配置及 pendingConfiguration 迁移、缺省配置与执行容量独立、拒绝 3/11/小数、两路补位、117 项积压、实际推荐请求峰值和安全切换。
- pnpm run build：类型检查、服务端与客户端构建通过。
- pnpm run test:copy：通过。
- 已安装 DSH / SDK 主控契约：通过，使用安装应用的 Electron Node 与真实 SDK、隔离会话和合成模型，未调用业务模型。
- 设置页浏览器：1920×1080，三项初始值 1、min=1/max=2、保存 2 后刷新保留，五分类、明暗主题、键盘及原生入口通过，pageErrors 为空。
- 推荐回复浏览器：8 项通过，包含并发配置保存及实际进度展示，pageErrors 为空。

原始日志位于本任务忽略目录 .runtime/verification/dsh-concurrency-limits/；截图与结构化浏览器结果在 .runtime/verification/work-surface/。

代码提交为 33d7350；发布前同步 origin/develop 06068f3 的既有本机验收记录和 Windows 契约预载路径修正，文档图从合并后的原文重新导出。

## 发布范围

发布目标为公司 GitLab 项目 9123 的插件更新包。只读核实当前本机安装源 b1196633f425、版本 0.3.0；本次使用 0.3.1，保证该安装能检测到更新。package.json 与 package-lock.json 同步变更。

发布前查询远端尚无 workbench-v 稳定 Release，Generic Package dsh-amr-test-work 列表为空。完成提交推送、MR 合入后，使用 release:prepare / release:publish 生成、上传并回读 ZIP 和清单，再核对 Release 源提交。实际结果待发布后补记。本次不执行本机安装切换或 DSH 重载；Windows 实机仍由用户后续验收。
