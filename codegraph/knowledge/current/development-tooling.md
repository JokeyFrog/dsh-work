---
status: current
updated: 2026-11-03
---
# 开发工具与仓库

项目私有仓库为 https://iris.hikvision.com.cn/chenzhijie5/amr-test-work，GitLab 项目 ID 为 9123。
当前目录具有独立 Git 仓库，默认开发主分支使用 develop，main 保留现有主线。工程技能配置使用 GitLab 和五个默认分诊标签。

代码图固定使用 @colbymchenry/codegraph 1.6.0。文档证据层提供 search、read、related、status 四个只读 MCP 工具，按查询刷新可丢弃的本地索引。
上游检索不上传源码，不启用遥测；索引排除依赖、构建产物、运行数据、第三方程序与技能目录。
工程配置和技能源码仍完整纳入 Git。公司认证二进制沿用既有忽略规则，恢复方法见 [来源说明](../../../vendor/PROVENANCE.md)。

初始化与验证方法见 [CodeGraph 使用说明](../../README.md)。当前 chat 是否已经载入 MCP 工具须单独核对，配置文件存在不代表当前会话已重新加载。
