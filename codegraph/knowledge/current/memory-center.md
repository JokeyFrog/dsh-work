---
status: current
updated: 2026-11-13
sources:
  - docs/memory-center.md
  - src/memory-center.ts
  - src/memory-tools.ts
  - src/memory-install.ts
  - src/memory-http.ts
  - src/memory-resources.ts
  - web/memory-center.tsx
  - web/memory-knowledge.ts
---
# 记忆中心

Work 待办下的记忆中心用插件自己的页面读取平台知识库、技能、MCP 和文件服务。知识树读取完整分页并保留层级。平台连接用已有真实 OA 证明自动关联个人凭据，与云端 Agent 统一展示。

UI 安装直接在各目标项目创建独立原生对话，不经过主控；对话自动获得精确资源、目录和后端绑定的本人凭据。安装工具只在匹配的安装会话作用域注册；重新核对账号、项目及工作目录。技能使用 DSH 原生项目目录，保留共享树与冲突；MCP 配置只有凭据引用。

主控默认仅有知识/技能 MCP 查询及显式安装请求的提交能力；提交后同样由项目安装对话执行。创建前保存会话身份，未知交接不自动重发；安装状态依据真实逐项回执。用户最新约定要求真实主控和安装对话验收等待明确确认。

权威契约为[记忆中心](../../../docs/memory-center.md)，当前验证见[原生页面与安装链路](../../../docs/verification/2026-11-13-memory-native-resources.md)。原平台嵌入和主控交接已被本契约取代。

本机当前运行 !66 的 develop 合并源 53d591ebd802，880 项发布回归、四类原生资源页实际读取和数据/模型保留通过；未进行真实主控和安装对话验收。
