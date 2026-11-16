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

发布前查询远端尚无 workbench-v 稳定 Release，Generic Package dsh-amr-test-work 列表为空。完成提交推送、MR 合入后，使用 release:prepare / release:publish 生成、上传并回读 ZIP 和清单，再核对 Release 源提交。实际结果见下方远端回执。本次不执行本机安装切换或 DSH 重载；Windows 实机仍由用户后续验收。

## 实际发布回执

2026-11-16 14:48（Asia/Shanghai），[MR !104](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/104) 已合入 develop，稳定版 [0.3.1](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/workbench-v0.3.1) 发布成功。

- 源提交：9f34aa9ebaf11388e4e07ec28f5ee5af6c41d705；workbench-v0.3.1 标签及 GitLab Release 均指向该提交，远端 develop 包含本轮改动。
- ZIP：dsh-amr-test-work-0.3.1.zip，58,248,216 字节，9,465 个条目；SHA256 为 7f546d3a9d91ca6f2cc730280fbbcefeb6a92de4b1fe6137e44be6a91e202b02。
- 清单：dsh-amr-test-work-manifest.json；源码提交、版本、目标平台、大小和摘要与 ZIP 一致。ZIP 和清单上传后均已逐字节回读校验，Release 资产链接再次核对通过。
- 包内运行模块使用随包生产依赖实际导入通过；构建服务端包含默认 1、最大 2 的统一限制；Mac 登录程序包含 arm64/x64，随包包含固定摘要的 Windows 投屏程序和 Windows 验证入口。
- 目标：darwin-arm64、darwin-x64、win32-x64、win32-arm64。跨目标声明源自构建产物，不代表 Windows 实机验收通过。
- release:prepare 对合入提交再次运行测试、构建与文案检查成功；release:publish 复核干净源码、远端 develop 包含提交，并完成所有回读后才创建 Release。

发布授权来自本次用户“默认配成 1 后进行发布、最大配置成 2”的请求；认证沿用已有 glab 管理方式，记录不包含凭据值。发布结果保存在 .runtime/plugin-releases/0.3.1/published.json，包内与导入核对见 .runtime/verification/dsh-concurrency-limits/package-check.json，过程为 release-prepare.log 与 release-publish.log。

本轮仅发布更新包。真实本机安装入口保持在 b1196633f425 的 0.3.0，用户安装更新并正常重启 DSH 后才加载 0.3.1；没有切换链接、重启桌面、修改业务数据或新增真实消息。Windows 实机和真实业务模型语义仍按既定边界后续验收。
