---
status: evidence
updated: 2026-11-04
---
# 来源澄清与交办本地验证

范围：用户要求项目调查后自动向 HikLink 原始来源澄清，手动指定项目后继续跟进，并支持批量开启；随后明确担心全自动推进且不希望配置复杂规则。本轮按[当前契约](../controller-progression.md)实现默认准备、一次交办后持续跟进：高匹配度只读调查自动进行，外部澄清和实际本地执行以单项或批量交办为边界。

## 验收结果

- 默认只读调查、保留下一步及拟发送问题，不自动发送或启动修改/测试；低匹配度不因交办而绕过项目门槛。
- “交给主控跟进”记录当前 action；“指派并跟进”同时确认项目，支持低评分人工纠正及容量排队。普通事项也可批量交办给主控，单批最多 100 项，整批校验后写入。
- 单项/批量暂停阻止后续调查、执行和发信。已经启动的 worker 保留运行状态；action 变化后必须重新交办，语义范围扩大依靠主控判断并请求用户决定。
- 调查只向原 chatId、原始 senderId 提出 sourceQuestions，不转发报告或询问当前用户的权限问题。对方在原会话回复无需再次 @，只能完善已有事项，随后重新调查并进入下一步。
- 草稿绑定账号、事项输入与运行记录。发送前检查交办、action、原来源、项目仍打开、群屏蔽及暂停；先保存 sending，回执要求 errcode=0。超时或异常回执记为 unknown，重启不重发。新证据下相同问题刷新尚未发送的草稿，已经尝试发送的问题不重发。
- 主控页面移除推进模式选择，待办展示交办/暂停、来源澄清及发送状态，提供批量交办/暂停。项目资料与删除清理沿用已验证实现。

## 本地命令与证据

- `pnpm test`：196 项通过，0 失败。覆盖上述闭环、超时/异常回执持久化、账号/屏蔽/暂停/项目关闭/输入更新、重复问题、批量原子性、并发上限及 action 变化；旧的自动执行测试改为先显式交办。
- `pnpm run build`：包含 `tsc --noEmit`，类型检查和宿主、客户端、界面构建通过。日志仅有现有 npm 配置弃用提示。
- `.runtime/ui-venv/bin/python .agents/skills/webapp-testing/scripts/with_server.py --server 'FIXTURE_CONTROLLER=1 FIXTURE_PORT=4346 pnpm run test:browser' --port 4346 -- .runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4346 --auto-progress-only`：Chromium 1920×1080 验证默认准备、单项交办、批量暂停/交办、来源澄清状态、移除模式选择、项目记忆和删除流程；无脚本错误或横向溢出。
- 视觉证据：`.runtime/verification/work-surface/source-clarification-handoff.png`、`auto-progress-desktop.png`、`auto-progress-settings.png`、`project-memory-lifecycle.png`。日志：`.runtime/source-clarification/`。
- `git diff --check`、`node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`、`node scripts/codegraph/bootstrap.mjs`：通过，文档引用无阻断项，代码与文档图刷新完成。

## 未执行及限制

测试使用本地合成宿主、消息与发送回执；未部署或重载真实 DSH、未向真实 HikLink 联系人发信、未启动真实业务 worker。消息措辞与业务范围识别的语义质量依赖模型；程序限制收件人、当前 action 与发送状态，不能把模型报告当作独立业务验收。自动调查与执行本轮覆盖已打开的本地业务项目，云项目沿用原有人工/规则路径。

仓库指引引用的 docs/integration-standard/README.md 与 docs/development/local-checks.md 尚不存在，按现行主控契约和 package scripts 执行。GitLab 只读查询无开放 Issue，范围以用户本轮指令为准。
