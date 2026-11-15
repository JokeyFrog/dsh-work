---
status: historical
updated: 2026-11-16
---
# Codex 桌面重载与 Grok 4.5 真实验收

用户要求重载 DSH，并用 DSH 已配置的 Grok 4.5 验证近期优化。此前源码已合入，但桌面仍加载不含 Codex 的旧发布。先完成固定发布回归；持久 outbox 新增第三路定时器使旧 SDK 门禁断言失效，仅修正测试，经 [MR !91](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/91) 合入，生产实现不变。

最终固定发布为 develop `191a4caf5965ceffa7fe371af18390bcc5a6352b`。完整停机备份后原子切换 desktop 插件链接并正常启动原应用；实际启用且唯一组件运行、43 项制品一致。954 项、构建、文案、六 SDK、原生 CLI/driver/交互/子线程路由和三个浏览器入口通过。

真实 Work 项目选择 Codex CLI 与 grok/grok-4.5，宿主用既有 GROK_API_KEY 引用解析 Responses 提供方。两轮会话完成三次原生命令，实际读取/写入合成文件、自动加载本地 skill，续聊准确读取首轮之后追加且未写入提示的随机标记；同一原生线程和进程保留。另用同一路由在独立临时原生线程完成真实压缩，未改动桌面对话。CLI 0.147.0 和原生 harness 未修改。

原业务 ID、2398 个日志前缀、九份配置和无关凭据通过保留核对；七条自然到期消息完整归档。原 Lanz-Auto / High 默认模型和同步开启恢复，验收项目/会话留存。保留 3,599,769,600 字节备份、旧 38abd2e1e14a 及全部发布；清理零删除，验收通过后释放部署锁。主克隆及原分支未改动。

真实业务通知、worker 派发、长期中断与跨平台仍未验收。依据：[完整部署证据](../../../docs/verification/2026-11-16-codex-grok45-deployment.md)、[本机契约](../../../docs/environments/local-dsh.md)、[执行底座](../../../docs/project-harness.md)。运行原始证据只在主克隆忽略的 `.runtime/environment-operations/codex-grok-20261115/` 及固定发布忽略目录保存。
