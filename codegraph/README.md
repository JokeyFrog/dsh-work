# CodeGraph

代码图使用固定版本 @colbymchenry/codegraph 1.6.0；文档证据层是本项目本地扩展。
需要 Node.js 22.16+ 与 npm/npx，当前验证版本为 Node.js 24.15.0。首次初始化需要访问 npm 下载固定版本及其依赖。

在项目根执行：

```sh
node scripts/codegraph/bootstrap.mjs
npx --yes @colbymchenry/codegraph@1.6.0 explore matchingPolicy
node scripts/codegraph/knowledge.mjs search GitLab
node scripts/codegraph/knowledge.mjs read codegraph/knowledge/sources/project-source-map.md 1
node scripts/codegraph/knowledge.mjs related codegraph/knowledge/sources/project-source-map.md
node scripts/codegraph/knowledge.mjs audit --strict-all
node scripts/codegraph/knowledge.mjs export
node --test scripts/codegraph/test_*.mjs
python3 scripts/codegraph/mcp_smoke.py
```

文档检索返回路径、行号、SHA-256、适用状态和引用健康；历史与提案仅在显式启用 --history 时参加检索。
原文位于 knowledge 与 docs；README 也进入索引。运行数据库位于 Git 忽略的 .codegraph 目录，运行报告位于 .runtime/codegraph。
可重建文档图导出为 snapshots/documents.jsonl，随源码提交。没有迁移历史时无需创建迁移或缺口关闭清单。

Codex 读取项目配置 [.codex/config.toml](../.codex/config.toml)，Claude Code 读取 [.mcp.json](../.mcp.json)。
从项目根启动客户端，并在新会话中核对 codegraph 与 codegraph-knowledge 服务。当前会话尚未加载工具时使用上述 CLI。
Codex 的项目级 MCP 配置与工作目录选项依据 [OpenAI 官方 MCP 文档](https://learn.chatgpt.com/docs/extend/mcp)。

本工具只用于本地研发检索；模拟浏览器结果不证明真实业务服务可用。工具不修改个人权限配置，不运行全局 codegraph install。
来源与许可见 [toolchain.json](toolchain.json) 和 [MIT 许可](../.agents/skills/codegraph/references/LICENSE.codegraph.txt)。
