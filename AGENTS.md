# Algorithm Component Test Platform

## 任务路由

- 领域模型或架构决策：阅读 [`GLOSSARY.md`](GLOSSARY.md) 和相关 ADR，具体约定见 [`docs/agents/domain.md`](docs/agents/domain.md)。
- 项目事实需要补充、来源需要确认或知识存在冲突：使用 `codegraph` 技能：代码关系走上游 CodeGraph，决策、开发记录和基础数据走 CodeGraph 文档证据层；当前资料状态和权威来源以 [`codegraph/knowledge/sources/project-source-map.md`](codegraph/knowledge/sources/project-source-map.md) 为准。
- Agent Guardian、修复对话、SDK Session、Direct Cutover 或 Qualification 相关任务：从项目源映射选择对应的 `accepted` 或 `current` 契约；历史资料用于理解演进背景，实施以当前契约为准。
- 新增或调整 Agent、MCP、诊断、通知、环境能力及其他平台集成：阅读 [`docs/integration-standard/README.md`](docs/integration-standard/README.md)，按其文档地图进入对应标准。
- 环境登记、租约、本地生命周期、远端部署、文件传输、回滚或环境证据：使用 `environment-operations`；先读 `.environment-operations.json` 指向的项目契约。远端部署文件统一调用 `deployment_transfer` MCP 工具。
- GitLab Issue、分诊标签或领域文档维护：分别查阅 [`docs/agents/issue-tracker.md`](docs/agents/issue-tracker.md)、[`docs/agents/triage-labels.md`](docs/agents/triage-labels.md) 和 [`docs/agents/domain.md`](docs/agents/domain.md)。

## 执行流程

1. **定界**：实现任务在编码前读取已关联的计划和待办 Issue，明确任务范围、验收标准和回归范围；分析、评审和草稿任务以只读核对和可检查的报告为完成标准。
2. **取证**：读取与任务直接相关的代码、测试、日志、配置和运行状态，确认采用的契约处于当前有效状态。
3. **实现**：让每项改动直接对应验收标准，范围外文件保持原状。优先复用项目内成熟组件、页面样式和适用的开源实现。
4. **保持简单**：一次性逻辑就地表达；多个现有调用点共享稳定概念时再建立抽象。内部路径依赖框架契约，在用户输入、外部 API、文件和网络等系统边界执行校验。
5. **清理完整**：确认代码、协议、导出、类型和注释失去引用与用途后，将其完整删除，使实现保持一条清晰的当前路径。同时完整删除为了兼容、验证这部分无引用旧内容的兜底性防护代码。
6. **验证**：由 Agent 根据改动风险自主选择研发与验证路径，记录实际命令、结果及未执行项；先确定有风险关联的回归范围，再执行针对性测试。仓库不安装或启用自动 Git 检查钩子；手动入口见 [`docs/development/local-checks.md`](docs/development/local-checks.md)。页面变更通过真实渲染、截图或浏览器流程完成视觉复核。所有代码检查、单元测试、端到端与回归验证一律在本地环境完成；严禁在 `.github/workflows/` 下生成任何临时、任务专属或调试性质的 Actions 工作流，仓库不维护远端 GitHub Actions 校验。
7. **收尾**：实现任务更新对应验证文档；长期有效且已经验证的项目事实写入最小相关 `codegraph/knowledge/` 文档，并新增带日期的开发记录；运行 `node scripts/codegraph/knowledge.mjs export` 刷新文档图。

## 状态、证据与外部操作

- 本地运行状态、临时证据和原始响应统一存放在 Git 已忽略的 `.runtime/` 目录。
- 所有检查与测试一律在本地完成；仓库已将 `.github/` 纳入忽略规则，禁止生成或提交 GitHub Actions 工作流。
- 密钥和凭据通过批准的凭据管理方式保存，仓库与知识库记录脱敏引用。
- 真实环境联调从只读检查开始；部署、调度、凭据变更及其他真实环境写操作在获得用户明确授权后执行。
- Git 提交按明确文件列表精确暂存。实现和验证完成后，提交并推送当前分支。

## 完成输出

最终答复依次提供：

- 结论：`PASS`、`PARTIAL PASS` 或 `BLOCKED`
- 设计或实现摘要
- 修改文件
- 验证命令及结果
- 剩余问题
- 发生 Git 写入时提供当前分支、提交哈希和推送结果

## CodeGraph 项目入口

先读 `.agents/skills/codegraph/SKILL.md`。代码定位和影响分析优先使用 `codegraph_explore`；文档事实使用 `codegraph_knowledge_search`，按返回路径和行号核对原文。新克隆运行 `node scripts/codegraph/bootstrap.mjs`。历史/提案不是当前实施授权；索引不完整或无命中时报告缺口并定向读取源码，禁止把无命中解释为不存在。

## Agent skills

### Issue tracker

任务与规格使用公司 GitLab 的 chenzhijie5/amr-test-work 项目。
操作约定见 [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md)。

### Triage labels

使用五个默认分诊标签，映射见 [docs/agents/triage-labels.md](docs/agents/triage-labels.md)。

### Domain docs

采用 single-context 布局，读取规则见 [docs/agents/domain.md](docs/agents/domain.md)。
