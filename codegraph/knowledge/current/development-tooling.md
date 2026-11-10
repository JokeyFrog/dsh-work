---
status: current
updated: 2026-11-10
---
# 开发工具与仓库

项目私有仓库为 https://iris.hikvision.com.cn/chenzhijie5/amr-test-work，GitLab 项目 ID 为 9123。
当前目录具有独立 Git 仓库，默认开发主分支使用 develop，main 保留现有主线。工程技能配置使用 GitLab 和五个默认分诊标签。

代码图固定使用 @colbymchenry/codegraph 1.6.0。文档证据层提供 search、read、related、status 四个只读 MCP 工具，按查询刷新可丢弃的本地索引。
上游检索不上传源码，不启用遥测；索引排除依赖、构建产物、运行数据、第三方程序与技能目录。
工程配置和技能源码仍完整纳入 Git。公司认证二进制沿用既有忽略规则，恢复方法见 [来源说明](../../../vendor/PROVENANCE.md)。

初始化与验证方法见 [CodeGraph 使用说明](../../README.md)。当前 chat 是否已经载入 MCP 工具须单独核对，配置文件存在不代表当前会话已重新加载。

## 本机 DSH 插件安装

2026-11-10 后续已按用户授权合入 develop 并加载 `4122430ccaec`，旧发布源 5f059bc 保留为回滚目标。539 项合并回归、45 个运行文件摘要、原生唯一组件、配置与原数据保留通过；原澄清事项已进入真实调查。见[发布验收](../../../docs/verification/2026-11-10-controller-reliability-develop.md)。

2026-11-10 安装应用和 SDK 已为 0.2.2-rc.1。当前 [DSH 边界](../../../src/dsh.ts) 使用 Agent.model.select/current，模型选择只作用于当前会话；[安装 SDK 回归](../../../tests/dsh-controller-contract.mjs) 使用真实 AgentModel 核对持久选择事件及原生上下文。独立回复保留宿主绑定，结果协议最多一次无工具格式纠正；事项后续校验失败保留原 review。该次分支验证的 499 项本地回归和四项安装 SDK 契约通过；当时桌面仍指向 `5f059bc`，后续实际发布以上段验收为准。初次审计见[小时复盘](../../../docs/analysis/2026-11-10-controller-hour-review.md)和[验收](../../../docs/verification/2026-11-10-controller-hour-review.md)。以下旧版本安装事实保留原适用范围。

DeepSeek Harness 0.2.1-rc.5 的原生插件列表按 bundle 枚举；只有依赖链接和直接 Cordis 加载配置时，插件可以运行但不进入已安装列表。本项目通过 [包声明](../../../package.json) 的 `dsh.bundle.patch` 与 [bundle 补丁](../../../cordis.patch.yml) 接入；[安装脚本](../../../scripts/install.mjs) 迁移旧直接加载块并登记 profile bundle，避免重复加载。[卸载脚本](../../../scripts/uninstall.mjs) 同时移除该选择并保留数据。真实列表、配置组合、重复安装和保留边界由 [SDK 契约](../../../tests/dsh-plugin-contract.mjs) 与 [本机重启记录](../../../docs/verification/2026-11-04-plugin-list.md) 验证。

## 状态文件写入

[Store](../../../src/store.ts) 的保存队列只属于单个实例；每次保存必须使用独立临时文件，再原子替换 state.json，避免重叠实例共享临时路径造成 ENOENT 或快照混写。当前实现使用 UUID、wx 和 0600 权限，失败后清理本次临时文件并继续传播错误；不提供跨实例业务事务合并。并发快照、顺序、权限及失败恢复由[回归测试](../../../tests/store.test.ts)覆盖。2026-11-04 本机崩溃与恢复的范围见[验证报告](../../../docs/verification/2026-11-04-dsh-state-crash.md)；现场恢复只处理有完整备份且已核对的尾部残留，不对损坏文件默认截断或自动回退。
