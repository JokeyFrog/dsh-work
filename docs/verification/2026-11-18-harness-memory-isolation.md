# 记忆中心授权和原生会话隔离验证

版本基线为 develop 的 `5afdfdb3`，对应原桌面工作台 0.3.6。以下结果来自修正分支、隔离的 DSH SDK 0.2.2-rc.2 和原生 Codex CLI 0.147.0。桌面运行进程沿用其已安装版本。

| 场景 | 核验结果 |
| --- | --- |
| 记忆查询默认范围 | 主控拥有知识库、技能查询。业务会话需要当前账号的成功安装回执、匹配的工作区和目录及有效配置。同目录的外部会话、其他账号、未安装服务和自动受限任务已覆盖。测试还核对同源地址被改写时停用，以及旧回执依据服务端安装计划补全。 |
| 运行中撤销 | 真实 SDK 记录的模型请求在删除配置后的第一轮和第二轮均无旧工具。无效 JSON 与修复配置均能正常完成 DSH 回合。 |
| 原生 DSH | 裸 SDK、加载插件和加载插件记忆模块各完成 30 个原生回合，模型请求正文和工具逐项一致。切回 DSH 后，send、cancel、whenIdle 和 runMaintenance 恢复原方法。原生维护期间拒绝切换。 |
| Codex 与 Work | 真实 CLI 对接合成 Responses 服务，覆盖工作区规则、原生技能、文件、九张图片、纠偏、取消、权限和线程恢复。任务正文保持原文。Work 测试覆盖从普通答复提取证据、保留原答复及已失败测试被误标通过的情形。 |
| 模型 | 使用 DSH 原生凭据服务，在隔离目录向 Grok 4.5 和 MiniMax-M3.1-Flash 各发一次无工具短文本请求，两个 Responses 端点均返回 HTTP 200，流式完成且随机回执匹配。MiniMax 请求的思考等级为 medium。 |
| 前端 | 浏览器使用原生 DSH 组件和隔离服务，核对会话切换、文件路径预览、跨窗口投影刷新、空闲 5.3 秒零轮询请求、统计、聊天回放和项目默认值。线上模型未执行工具。 |

全量 1,158 项自动化测试通过，类型检查、构建和文案检查通过。

复核入口包括 `npm test`、`npm run build`、`python3 tests/portal_copy.py`、`tests/dsh-memory-contract.mjs`、`tests/dsh-codex-contract.mjs`、`tests/codex-native-runtime-contract.mjs` 和 `tests/work_surface_browser.py`。完整模型令牌和个人凭据不属于验证记录。
