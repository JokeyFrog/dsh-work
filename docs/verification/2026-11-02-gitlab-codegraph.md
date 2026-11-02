# 2026-11-02：GitLab 上传与 CodeGraph 补全验证

## 范围

私有项目 chenzhijie5/amr-test-work，GitLab 项目 ID 9123。当前目录初始化独立 Git，不上传父目录文件。
包含源码、资源、测试、文档、.agents 和 AGENTS.md；依赖、构建产物、运行数据、缓存与认证二进制按忽略规则排除。
工程技能使用已确认的 GitLab、五个默认标签与 single-context 文档布局。

## 应用验证

- `pnpm run typecheck`：通过。
- `pnpm test`：41 项通过。
- `pnpm run test:copy`：通过；本次未修改产品文案。
- `pnpm run build`：通过；内部使用项目既有构建命令。
- `pnpm run test:browser`：启动生产构建与隔离模拟接口。
- Python Playwright 未安装，本次通过 Chrome 浏览器控制完成实际操作与截图复核。
- 模拟登录、首次助理配置、1920×1080 消息页、云文档入口、320×800 云文档页正常；窄屏 scrollWidth 与 innerWidth 均为 320；未捕获 error/warn。
- 截图保存在本地忽略目录 .runtime/verification/gitlab-upload，分别为 desktop-inbox.png 与 mobile-documents.png。

这些浏览器结果仅验证模拟流程，不代表真实业务服务或外部写操作已经通过联调。

## CodeGraph 验证

- `node --test scripts/codegraph/test_*.mjs`：96 项通过，覆盖检索、历史隔离、引用解析、越界与符号链接保护、更新失效及协议错误。
- `node scripts/codegraph/bootstrap.mjs`：通过。上游 1.6.0，42 个代码文件、678 个节点、2,196 条边；matchingPolicy 探针定位到 src/workbench.ts；没有待解析引用或待索引变更。
- `node scripts/codegraph/knowledge.mjs audit --strict-all`：通过，14 份文档、55 条引用，待处理本地缺口 0。可选 ADR 目录按按需创建的布局模板记录，不虚构领域决策。
- `node scripts/codegraph/knowledge.mjs export`：文档图已导出；检索 GitLab、按行读取项目源映射和 related 关联查询均成功。
- `python3 scripts/codegraph/mcp_smoke.py`：两个真实 stdio MCP 进程初始化、工具枚举和工具调用通过。代码工具 codegraph_explore 找到 matchingPolicy，文档工具 codegraph_knowledge_search 返回引用路径与行号。
- `codex mcp list --json`：项目级 codegraph 和 codegraph-knowledge 均已被 CLI 识别为 enabled；这不是当前桌面 chat 已重新加载工具的证明。
- 技能 quick_validate.py：通过。运行报告保存在 .runtime/codegraph。

## 上传检查

候选文件已检查常见密钥格式、可疑凭据文件名和字符串，未发现命中；归档文件路径清单未发现凭据路径。
GitLab API 已验证私有项目和五个标签；HTTPS Git 认证失败后使用已有 SSH 凭据，远端读取成功。
实际推送与提交一致性在提交后核验，最终提交以交付答复为准。

完整初次暂存的 diff --check 提示原有技能和许可文件存在行尾空白；保持原文件内容。本次配置与 CodeGraph 文件另行按精确路径检查。
