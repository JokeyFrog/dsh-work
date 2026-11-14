---
status: current
updated: 2026-11-14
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

2026-11-14 自动关联接入已登录启动、OA 登录成功和后续工作台连接成功三个入口；共用身份交换并按 30 秒检查/重试，在会话到期前一分钟续连。有效凭据由 DSH 原生服务恢复；过期、异主或损坏缓存重新交换。关联不阻塞 OA 登录，退出及停止取消旧请求与定时器，同账号重新登录也不能接收上一轮迟到结果。设置页每三秒读取实际状态，不要求手动关联或刷新；契约与验收见[连接契约](../../../docs/memory-center.md)及[自动关联验证](../../../docs/verification/2026-11-14-memory-auto-association.md)。

2026-11-13 紧凑布局直接以公共资源页签开始；知识库与文件页无安装入口。技能/MCP 使用同一全宽卡片网格，详情与批量安装复用公共弹窗，关闭恢复列表及键盘焦点；技能正文按需读取。文件表头与翻页固定在滚动区外缘，沿用宿主主题与控件。此次源码验证见[布局验收](../../../docs/verification/2026-11-13-memory-center-layout.md)，本机安装源仍以下方独立运行记录为准。

平台技能管理 MCP 的稳定 ID 为 `platform-skills`，固定在 MCP 卡片列表首位，标注“推荐先装”，用于项目内继续检索、安装其他技能与 MCP；其余项目顺序与搜索匹配保持。

UI 安装直接在各目标项目创建独立原生对话，不经过主控；对话自动获得精确资源、目录和后端绑定的本人凭据。安装工具只在匹配的安装会话作用域注册；重新核对账号、项目及工作目录。技能使用 DSH 原生项目目录，保留共享树与冲突；MCP 配置只有凭据引用。

本轮源码清理后，主控仅保留知识/技能 MCP 查询，安装统一从记忆中心选择资源及项目；旧主控安装目录、计划、提交工具及输入拦截已移除。旧无项目安装对话的请求保留为历史且不能执行安装。创建前保存会话身份，未知交接不自动重发；安装状态依据真实逐项回执。[清理验证](../../../docs/verification/2026-11-13-memory-install-controller-cleanup.md)覆盖 891 项回归、隔离 DSH SDK 和模拟浏览器；本轮未重载本机插件，真实主控和安装对话验收继续等待用户明确确认。

权威契约为[记忆中心](../../../docs/memory-center.md)，当前验证见[原生页面与安装链路](../../../docs/verification/2026-11-13-memory-native-resources.md)。原平台嵌入和主控交接已被本契约取代。

本机当前运行 !68 的 develop 合并源 faead7d1404e，880 项发布回归、五项隔离 SDK、四类原生资源及技能/MCP 详情读取、21 个运行制品和数据/模型保留通过；原暂停状态保持，未进行真实主控和安装对话验收。实际安装与回滚依据见[本机生效记录](../../../docs/verification/2026-11-13-memory-center-layout-deployment.md)，此前 !66 的 53d591e 发布保留。

本机已随 [HikLink 单次授权发布](../../../docs/verification/2026-11-13-hiklink-upgrade-deployment.md)加载 `3e6862c40790`，包含 d5643d8 的主控安装残留清理；原生组件运行与数据保留通过，真实主控及项目安装对话仍未作为本轮验收执行。
