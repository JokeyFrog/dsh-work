---
status: current
updated: 2026-11-14
---
# 项目执行底座

Work 本地业务项目保存可选 `harness`，默认 DSH。Codex CLI 同时覆盖项目原生新建/继续对话和派发任务，模型来自 DSH Responses 路由，凭据由宿主解析。普通对话随项目下一次输入配置，派发冻结底座；未知执行结果保留待核对。

用户明确完整保留 Codex 原生能力。官方 app-server 拥有工具循环、shell/终端、文件修改、skills/MCP、审批和压缩，DSH 负责 UI、会话入口和模型路由。生产继承原有 Codex home/config/env；不移除内置工具、不关闭功能、不改写 Responses 载荷、不使用 DSH/PTC 执行 Codex 工具。自动任务通过原生 sandbox/approvalPolicy 指定权限，DSH 工具守卫不属于 Codex 执行边界。

每个 DSH 会话保持原生进程和线程，正常结束不关闭，进程恢复用 thread/resume；线程映射独立原子持久化。运行中 Steer 进入 turn/steer，停止进入 turn/interrupt；子线程事件与父回合隔离。思考等级默认值使用原生完整 collaborationMode 无损还原；CLI 0.147.0 不支持 live 线程容量热改，不同容量模型在提交前提示新建对话，保持既有终端。DSH fork 使用可见前缀中的已完成 native checkpoint，排除源线程未来内容。

只投影新增文件/图片，沿用 SDK 文件句柄和路由尺寸/大小规则，去重并跳过 offloaded 图片解码。原生 item 通过 ignorable 插件记录交给 DSH 公开 registry 和原生聊天组件，固定锚点保留过程/最终顺序，收尾和重放不重复答复。展示失败不终止 CLI。

[历史兼容审查](../../../docs/verification/2026-11-14-codex-native-chat-compatibility.md)的六类问题以[本轮原生嵌入验收](../../../docs/verification/2026-11-14-codex-native-embedding.md)记录最终处理。真实 CLI 0.147.0 的工具目录与直接启动逐项一致，原生工具、skills/MCP 图片及审批、终端跨轮次、resume/fork 通过合成验证；DSH SDK 0.2.2-rc.2 实际 driver 和原生组件浏览器验证通过。未重载真实 DSH 或联调真实第三方模型。

来源：[完整契约](../../../docs/project-harness.md)、[桥接器](../../../src/dsh-codex-bridge.ts)、[CLI 适配器](../../../src/codex-harness.ts)、[事件镜像](../../../src/codex-mirror.ts)、[客户端投影](../../../src/codex-chat-client.ts)、[模型边界](../../../src/dsh-codex-model.ts)、[回环转接](../../../src/codex-relay.ts)。
