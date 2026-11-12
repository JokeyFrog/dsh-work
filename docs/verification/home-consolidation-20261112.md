# Home 集中管理适配验证

日期：2026-11-12（Asia/Shanghai）。

- 来源基线：`efbfe01fe0833c481bf3feb524b023d94c06d3b4`（远端 develop）。
- 改造分支：`refs/heads/codex/home-consolidation-20261112`；本次不合并或重置 develop。
- 原通用技能实体副本已移除，同名不同版本也采用 Home 当前版本；路径绑定见 [绑定清单](../../.agent-home.json)。
- 共同规范、命令与执行约定由 Home 维护，项目保留专属路由、GitLab、领域、环境及验证入口。
- 原工作目录、运行数据和凭据未迁移；新目录是独立 Git 克隆。

## 本地验证

- Home 项目绑定检查通过；51 个通用技能均解析到 Home 当前内容。
- 项目的代码查询与知识文档 MCP 独立进程真实调用通过，文档摘要与目标仓库原文匹配。
- CodeGraph 单元测试通过；严格审计与删除前基线比较，没有新增未分类本地缺口。
- 删除前严格知识审计已有 2 个 vendor/HikLink 证据缺口。
- 项目 AGENTS 已修正为工作台实际文档，删除不存在的通用平台集成说明链接。

共享内容维护与删除前影响评估见 Home 仓库的 docs/projects/consolidation-impact-20261112.md；Home 桌面会话的启用与重启后连接验收单独进行。

补充验证：保留版本与 integrity 的冻结锁文件安装依赖后，`npm test` 732 项通过，`npm run build`（含类型检查）通过。企业下载源重置连接后，仅临时替换下载地址为公共 npm 地址，原锁文件已逐字恢复。
