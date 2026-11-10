---
status: evidence
updated: 2026-11-10
---
# DSH 原生项目合入对话与改动说明

适用版本：amr-test-work 0.2.0，沿用 DSH 0.2.1-rc.5 的项目会话边界。本次为本地实现和验证，没有重载真实宿主或对业务 MR 执行合入。

## 修正与范围

原“同意合入”调用平台合入写 API，绕过了用户期望的项目对话，截图显示该路径收到 HTTP 405。本次完整删除该直接写入路径，保留 origin、URL、分支与源 SHA 的只读校验；改为通过现有 Host.start 在已打开的目标 workspaceId 下创建普通 DSH 对话，使用项目执行模型并传递本次获批版本。

确认记录在提交提示前持久化 sessionId；重复请求和重启只观察同一会话，启动结果不明不自动重发。原对话尚未结束时，即使源分支变化也禁止再次确认；对话结束仍需要平台合入提交和实际版本本地检查。项目关闭、目标变化、暂停和旧版本确认均保留原有阻断。旧确认记录不删除、不自动重放。

确认窗口显示当前 PR/MR 标题与描述的五行、最多 700 字符摘录，标明来源，缺失时明确提示查看 PR/MR，版本更新不展示旧说明。该说明是便于审查的来源摘录，不能替代完整差异审查。

## 本地验证

| 命令 | 结果 |
| --- | --- |
| `node --import tsx --test --test-name-pattern='merge confirmation creates' tests/todo-actions.test.ts`（修正前） | FAIL：预期创建一个 DSH 对话，实际为 0；准确复现原路径绕过会话。 |
| `node --import tsx --test tests/merge-command.test.ts tests/todo-actions.test.ts` | PASS；GitLab/GitHub 只读版本校验、单一会话、精确目标和实际合入版本检查。 |
| `node --import tsx --test tests/pull-request-tracking.test.ts tests/todo-actions.test.ts` | PASS，20 项；新增摘要来源/边界、项目关闭、审查失效、重启不重复派发以及对话完成不冒充合入。 |
| `pnpm build`、`pnpm typecheck` | PASS。 |
| `pnpm test` | PASS，455 项。首次全量运行一项既有 core 测试在清理临时目录时出现 ENOTEMPTY，复跑通过，未修改该测试。 |
| `node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`、`node scripts/codegraph/bootstrap.mjs` | PASS，代码与文档索引已刷新，本地引用缺口为 0。 |
| `FIXTURE_PORT=4324 FIXTURE_CONTROLLER=1 FIXTURE_MERGE=1 .runtime/ui-venv/bin/python .agents/skills/webapp-testing/scripts/with_server.py --server "pnpm test:browser" --port 4324 -- .runtime/ui-venv/bin/python tests/work_surface_browser.py --merge-confirmation-only` | PASS；桌面 1920×1080、窄屏 390×844，摘要、取消、失效确认、原生会话 ID、刷新后不重复派发、合入后原事项完成均通过，无页面异常。 |

浏览器入口原先确认后仍在“需我处理”筛选寻找已交办卡片，修正为切到“待处理”核对；属于测试定位更新。默认系统 Python 缺少 Playwright，改用仓库已有 `.runtime/ui-venv`。截图在 `.runtime/verification/work-surface/merge-confirmation-desktop.png` 和 `merge-confirmation-mobile.png`，均已人工视觉核对，无溢出或遮挡。全量测试日志在 `.runtime/merge-tests.log`。

## 验证边界与资料缺口

宿主会话创建/观察和托管平台读回使用隔离替身；真实 Git 工作副本完成实际合入版本验证测试。真实 DSH 未重载，真实业务会话及 MR 合入未执行。

仓库路由所述的集成规范入口（docs/integration-standard 下的 README）和本地检查入口（docs/development 下的 local-checks）当前不存在；本次复用现有 DshHost 会话边界、项目脚本和浏览器入口，未把缺失资料当作新的集成授权。GitLab 核对无打开的关联规划或待办 Issue，本次范围以用户请求为准。

## 合入 develop 与本机重载

用户随后明确授权“合入develop并重载dsh”。以远端 develop 的 6fa6c66 为基线整合修复 51582aa，合并提交为 `38596546d31b04aee8aa403670665cede44aa84d`，已推送至远端 develop。代码冲突保留 develop 的 MR 冲突识别与本次改动说明；知识摘要和源映射保留双方事实，文档图重新导出。

合入后 `pnpm test`：492/492 通过，`pnpm build` 通过。使用安装的 Electron 执行 `tests/dsh-controller-contract.mjs`、`tests/dsh-channel-contract.mjs`、`tests/dsh-plugin-contract.mjs` 全部通过。相同集成树的隔离浏览器 `--merge-confirmation-only` 通过；首次服务启动等待 30 秒超时，改为启动服务并观察就绪后运行相同入口通过，不将启动超时计为通过证据。

发布目录为主工作区下 `.runtime/releases/38596546d31b/`，从选定提交创建干净 worktree，安装依赖并重新构建。Mac/Windows 官方认证二进制补齐且 SHA256 与 vendor/PROVENANCE.md 一致；实际发布位置调用 `execVendor(['login', '--help'])` 返回 0。宿主、客户端、页面、指令、资源、认证组件与锁文件共 45 个文件建立 SHA256 清单。最初清单脚本误用不存在的 pnpm 锁文件名，按项目实际 package-lock.json 更正后重新生成成功。

正常退出 DSH，确认应用和后端停止后备份完整 hikwork、sessions、desktop profile 及旧构建；保留符号链接。确认无排队、运行或结果不明的业务 worker 后，原子切换原安装链接并运行 `pnpm run install:dsh`。原 profile 除插件依赖路径外完全一致，原始凭据文件摘要保留，旧发布目录和备份保留用于回滚。

新应用进程 38519、后端 38546、本机端口 57000。安装 SDK 和真实原生“已安装插件”均确认 dsh-amr-test-work 已安装、启用且组合配置仅一个实例。真实 Work 页面成功打开；在原 Excel 事项打开“确认合入”，已显示实际 PR/MR 的改动说明、完整提交和“在 DSH 已打开的 Algo-Test-Platform 项目下新建对话”的提示，截图视觉核对后取消，没有点击“同意合入”。随后返回 Work 页面。

持久数据核对保留原 6 个项目、163 个事项、39 条执行记录、10 条回复、1089 条通知和 1952 个既有会话文件；原会话文件全部存在且原始字节未变，项目执行模型、配置及工作记忆保持。重启及后台同步期间，活动窗口的 4 条过期消息按既有逻辑进入主控项目的 context/messages，逐条比对归档与原对象完全相同，原 4789 条消息均可追溯。未手动触发业务 worker、业务 MR 合入、测试模型输入或对外发信。

私有计划、停止备份、回滚产物、摘要清单、配置比对与验收在 `.runtime/environment-operations/native-merge-3859654-20261110/`，目录 0700、文件 0600。前文未重载边界对应分支实现阶段，实际部署以本节为准；真实业务合入执行仍待用户在原事项确认。
