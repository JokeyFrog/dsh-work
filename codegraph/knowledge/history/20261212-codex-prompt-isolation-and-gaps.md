---
status: history
updated: 2026-12-12
---
# Codex CLI 提示词零注入隔离与 0.171.0 对接缺口修复

针对当前 DSH 中 Codex CLI 接入是否存在默认模板提示词注入及剩余对接缺口进行全链路检查与修正。

- **DSH 静态模板移除与原生基线提取**：核实插件此前通过内置静态模型模板生成 `model_catalog_json`，将 16,979 字符旧版 `base_instructions` 注入所有 Codex 会话并关闭并行工具调用。现删除内置静态模型模板，重写 [src/codex-model-catalog.ts](../../../src/codex-model-catalog.ts)，在隔离空 `CODEX_HOME` 与空目录中一次性提取并按二进制指纹缓存本机 Codex CLI 原生 `base_instructions`（0.171.0 实测 17,174 字符，与 [tests/stock-codex-turn.mjs](../../../tests/stock-codex-turn.mjs) 裸 CLI 基线逐字节一致），开放 `none` 至 `ultra` 思考等级与并行工具调用。
- **三层外部与宿主提示词拦截**：在 [src/codex-harness.ts](../../../src/codex-harness.ts) 通过 `-c developer_instructions=""`、`-c project_doc_fallback_filenames=[]`、原生基线 `model_catalog_json` 与线程级 `baseInstructions` 拦截外部工具写入 `config.toml` 的 `model_catalog_json`、`model_instructions_file`、`instructions`、`developer_instructions` 及非 `AGENTS.md` 回退规则；在 [src/codex-input.ts](../../../src/codex-input.ts) 与 [src/dsh.ts](../../../src/dsh.ts) 拦截无标记 `<system-reminder>` 块、模型切换通知、空继续脉冲、非用户 `source.form` 及 Codex 附图上的 DSH UI 缩略图提示。
- **协议与前端对接缺口补齐**：在 [src/codex-harness.ts](../../../src/codex-harness.ts) 将 DSH `/` 技能选择器生成的 `/skill-name` 按 `skills/list` 桥接为原生 `{ type: "skill", name, path }`，并使用 `thread/settings/update` 的顶层 `effort` 修复无 `collaborationMode` 事件时的默认思考等级恢复；在 [src/codex-projection-key.ts](../../../src/codex-projection-key.ts)、[src/codex-mirror.ts](../../../src/codex-mirror.ts)、[src/codex-chat-state.ts](../../../src/codex-chat-state.ts) 与 [src/codex-header.ts](../../../src/codex-header.ts) 补齐 `configWarning`、`windows/worldWritableWarning`、`guardianWarning`、`item/commandExecution/terminalInteraction` 与 `item/reasoning/summaryPartAdded` 投影。详见[执行契约](../../../docs/project-harness.md)、[输入回归](../../../tests/codex-input.test.ts)与[协议回归](../../../tests/codex-0171-alignment.test.ts)。
- **验证边界**：完成类型检查、生产构建、全套单元测试、本机真实 `codex-cli 0.171.0` 污染环境五重侵入拦截与裸 CLI 差分验证及 CodeGraph 严格审计；本机运行中的 DSH 桌面进程需重载插件或重启应用以加载更新后的 `lib/index.js` 与 `lib/client.js`，先前已持久化的旧 Codex 线程历史记录不作追溯改写，恢复后续回合起应用原生 `baseInstructions`。
