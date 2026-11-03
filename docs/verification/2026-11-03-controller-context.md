---
status: evidence
updated: 2026-11-03
---
# 主控上下文、压缩与续接本地验证

范围：工作台 0.2.0、DSH 0.2.1-rc.5；基线 develop / `1990239`，实现分支 codex/controller-context-memory。用户直接授权实现及本地验证；GitLab 无开放关联 Issue。当前契约见[上下文与记忆](../controller-context.md)。

## 覆盖

- 原生助手方案进入后台上下文，稳定来源 ID 防止失败重试及历史清理后的重复提取。
- 大批消息按预算拆批，未送出的消息保持未处理；不可分的当前输入超限拒绝，完整原文保留。
- 同主题记忆替代、适用项目、失效、停用、旧消息不能覆盖新习惯；超过 200 条保留并选择相关旧事实。
- 清理过期业务消息之前归档，按关键词返回原始消息 ID 与正文。
- 轮换准备后、目标物理创建后、活动指针提交前模拟进程中断；重载磁盘状态后复用同一目标，原始历史、来源集合和内容摘要一致，不启动 worker。
- 总结失败/取消及原文校验失败阻止切换，旧会话可恢复。
- 安装版 DSH 的真实 BasicCompactionEngine 缩短模型可见历史；原始事件和 compaction/summary 保留；写入本地文件再用真实 Session 恢复，派生消息一致。适配器通过实际事件字段与模型容量结构验证；原生共享上下文可进入真实 Session，内部状态不成为用户输入证据。模型返回及外围服务由合成适配器提供。
- 1920×1080 与 390 宽真实 Chromium 检查记忆状态、来源和历史总结，无横向溢出；活动主控跟随轮换，业务对话不会被切走。截图已逐张视觉复核，无遮挡或截断。

## 命令及结果

| 命令 | 结果 |
|---|---|
| `node --import tsx --test tests/controller.test.ts` | 64/64 PASS |
| `pnpm test` | 148/148 PASS |
| `pnpm build` | PASS，包含 TypeScript 与宿主/网页构建 |
| `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-controller-contract.mjs` | PASS，真实安装版压缩、原始记录保留、持久化重放及上下文注入；无真实模型请求 |
| `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4331 pnpm run test:browser` | 启动隔离合成服务 |
| `.runtime/ui-venv/bin/python3 tests/work_surface_browser.py --base-url http://127.0.0.1:4331 --controller-context-only` | 4 项 PASS，页面错误 0；执行使用主工作区现有虚拟环境的绝对路径 |
| `.runtime/ui-venv/bin/python3 tests/work_surface_browser.py --base-url http://127.0.0.1:4331` | 79 项 PASS，页面错误 0 |
| `node scripts/codegraph/knowledge.mjs audit --strict-all` / `export` / `node scripts/codegraph/bootstrap.mjs` | PASS；本地引用缺口 0，代码与文档图已刷新 |
| `git diff --check` | PASS |

证据位于实现工作区 Git 忽略的 `.runtime/controller-context/` 与 `.runtime/verification/work-surface/`。初次浏览器启动曾早于服务就绪，等待服务就绪后重跑通过；首次 SDK 契约测试发现旧同步 events 假设和容量字段不符，已改为宿主 sessionQuery 异步读取及 context.contextWindow，并重跑通过。

## 未执行及适用边界

未重启或部署用户真实 DSH，未修改账号、模型配置、凭据，未发送外部消息或启动真实 worker。合成模型测试验证机制与保留关系，不证明真实模型的语义摘要精度。token 预算是保守文本估算，不等于 provider 实际 usage，不覆盖图片 token。归档为本地文件扫描，无向量检索和自动磁盘清理；旧版本已经删除的历史不能恢复。未创建 GitHub Actions 或 Git hooks。
