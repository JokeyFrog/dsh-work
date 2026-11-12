---
status: historical
updated: 2026-11-12
---
# 主控非 JSON 响应诊断与修复

用户要求排查主控返回非 JSON，修复验证后合入 develop 并重载 DSH。从远端 develop `4baaa53379d8600d06f2a93d961db7993cc63411` 建立 `codex/controller-json-output-20261112`，保留已发布三类模型及原生配置布局。

捕获实际 Anthropic Messages 路由的 DSML 正常完成响应，构造秒级失败回归；原实现只对解析后的字段错误纠正，JSON 语法错误直接失败，且没有使用 SDK 支持的独立系统提示。排除流式块拼接后，补充系统 JSON 协议和共享边界一次语法恢复；control 的语法/schema 纠正共用一次，caller 仍由取证循环独占纠正。原输入、图片、来源、取消和截止时间保留；DSML 不解析为可执行工具，最终 schema 与业务权限保持。

原始 392 字节响应回放、19 项专项、775 项完整测试、构建及四项安装 SDK 通过。真实 SDK 的 Responses 和 Anthropic Messages 两种请求线验证系统协议，Anthropic DSML 纠正恰好两次请求且没有工具声明。诊断和原文仅保留在忽略运行区。代码、测试、契约与本记录在该分支提交；实际发布另行记录。

当前契约见[结构化输出](../../../docs/controller.md#结构化输出与格式恢复2026-11-12)，复现命令、取舍和边界见[本地验收](../../../docs/verification/2026-11-12-controller-json-output.md)。
