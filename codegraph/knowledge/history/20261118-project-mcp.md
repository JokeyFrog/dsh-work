---
status: historical
updated: 2026-11-18
---
# 工作台 Codex 新会话的 MCP 验收

在 develop `133e8b1` 上复现了项目配置的工作目录错误。原配置指定 `cwd = ".."`，新会话的代码图在 `repos/` 查找索引，知识库在初始化时断开。移除两处覆盖后，客户端使用会话的项目目录。环境传输通过项目中的共享技能链接启动 Home 的服务，`--repo-root .` 将传输计划绑定到工作台。[项目配置](../../../.codex/config.toml)

2026-11-18 14:26 至 14:27（北京时间），通过本机 Codex 桌面版的 app-server 新建两个独立会话。两次都把工作台设为会话目录，第二次从上级目录启动客户端进程。两个会话均列出 3 个服务、6 个工具，并分别完成以下实际调用。

| 工具 | 核对结果 |
|---|---|
| `codegraph_explore` | 直接查询 `WonderCastDriver` 命中 `src/wondercast.ts`，无需传入索引路径。 |
| `codegraph_knowledge_read` | 返回项目源映射，SHA-256 与磁盘原文一致，前 12 位为 `5f1c59d6ba2c`。 |
| `deployment_transfer` | `plan` 返回 `planned`，文件大小 39 字节，SHA-256 与测试文件一致，限速 8000 kbit/s。 |

本机当时没有已登记的传输目标。验收临时创建了离线目标和文件，调用完成后清理。验证范围为服务连接、项目绑定及传输计划。原始回执在本机 `.runtime/verification/20261118-project-mcp/`。
