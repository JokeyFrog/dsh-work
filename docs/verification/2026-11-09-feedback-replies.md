# 反馈事项回应与推荐回复验收

## 范围与结果

以 origin/develop 的 2d0afc3 为基线。用户要求保持原事项归类，依据当前进展自动回复，或生成推荐内容待本人发送。此前已只读核对原消息归档、持久待办和安装版本：模型因 feedbackOnly 不生成回复，主控与自动答复模块又重复硬拦截，推荐入口只能润色已有草稿。

本轮修改模型指令、DSH 独立复核、主控保存及消息页既有草稿入口。继续保留 feedbackOnly 的不调查/不执行约束和例行等待静默。两次评分均满足 0.99 才自动发送；事实支持、低风险、收件人明确且没有已答/等待限制，评分不足或明确 draft 时保存推荐回复。无依据或禁止联系的候选不转成可发送草稿。真实联系人的消息、待办和发送状态没有修改。

## 回归

| 场景 | 结果 |
| --- | --- |
| 交接来源归入原 feedbackOnly 事项 | 更新标题、说明、步骤、完成条件和下一步，原 ID、项目、动作及等待状态保留，无新增 worker；有依据的回应进入发送路径 |
| feedbackOnly 生命周期回复 | 已完成调查可作事实来源，进入独立复核，执行仍等待 |
| delivery=draft / 候选 0.94 / 独立复核 0.94 | 保存一条普通待回复建议，无 automatic 权限，后台不发送；可按画像润色并由本人采用发送 |
| 后续复核提高评分 / 自动草稿改为人工草稿 | 既有人工建议不升级为自动发送；保存时清除旧自动发送标记 |
| 事实不支持、收件人不明或要求等待 | 不生成可发送建议 |
| 历史反馈回补 | 只补来源，不覆盖较新的交接内容 |
| 测试环境通知已履行后新增生产知会要求 | 同一事项保存新请求，原通知回执进入历史；旧请求回补不能覆盖新请求 |
| 原有回归 | 已答复、暂停、账号/会话/项目/执行证据变化、图片不完整、超时和结果不明继续阻断不当发送 |

## 本地命令及证据

工作目录为本任务独立 worktree。所有模型、联系人和发送均使用隔离合成服务。

- 修复前运行 `node --import tsx --test --test-name-pattern='feedback-only handoff|verified progress .*becomes' tests/controller.test.ts`，4 项失败：反馈回应被拦及 delivery 字段不被接受。随后用相同入口验证通过。
- `pnpm test`：PASS，488 项通过，0 失败。
- `pnpm build`：PASS，类型检查、宿主、客户端和页面产物构建完成。
- `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-controller-contract.mjs`：PASS，安装 SDK 与合成模型契约。
- 同样方式运行 `tests/dsh-channel-contract.mjs`、`tests/dsh-plugin-contract.mjs`：均 PASS；真实 SDK，隔离会话及 profile。
- `FIXTURE_PORT=4348 FIXTURE_REPLY_SUGGESTIONS=1 pnpm test:browser` 与 `/Users/czj/Documents/hikdev/amr-test-work/.runtime/ui-venv/bin/python tests/work_surface_browser.py --base-url http://127.0.0.1:4348 --reply-suggestions-only`：PASS，浏览器异常 0；已截图复核桌面、深色和窄屏。验证推荐回复标签、默认不可发送、Tab/按钮采用、编辑和切换保留、投递状态、未知结果不重发及桌面/深色/390px 窄屏。
- `node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/bootstrap.mjs` 与 `node scripts/codegraph/knowledge.mjs export`：PASS，代码图 127 个文件、文档图 257 个文档，本地引用缺口为 0。

原始日志和截图只保存在 Git 忽略的 `.runtime/`。浏览器首次尝试早于合成服务就绪，连接被拒绝；随后发现新增合成数据引用了不存在的主控字段，修正固定合成 ID 后重新运行。失败不作为通过证据。首次文档图检查发现新 worktree 缺少 Git 忽略的官方 CLI 分发文件，已从本机来源补齐并逐文件核对 vendor/PROVENANCE.md 中的 SHA256，重新检查通过。根指引列出的集成标准和本地检查索引文件在仓库中缺失，本次以现行主控契约及既有本地测试入口为准。

## 真实运行边界

未重载或替换当前 DSH 插件，未重放已处理真实消息，未调用真实模型，未向真实联系人发送消息，未触发 worker 或生产部署。当前安装链接仍保持原发布目录；本地通过不代表新指令已经影响真实主控语义或已经回复对方。

## 合入 develop 与本机重载

用户明确要求合入 develop 并在完成后重载 DSH。修复来源 81409fa，与远端 develop 的 3b8f945 集成为合并提交 `1baac28a6036271910ee358aeadca9a2b6fedc8e`，已推送到远端 develop。业务源码无冲突；知识源映射保留双方记录，生成图重新导出。合入后完整测试 488/488、构建、严格知识引用审计通过；同一集成树的推荐回复流程 0 页面异常，消息阅读位置专项 8 组通过。

从远端合并提交创建干净发布目录 `.runtime/releases/1baac28a6036/`，再次完成 `pnpm test` 488/488、`pnpm build` 及安装 Electron/DSH 的 controller、channel、plugin 三个 SDK 契约。官方 Mac/Windows 分发文件按 vendor/PROVENANCE.md 的 SHA256 补齐，实际发布位置的认证程序 `login --help` 返回 0；宿主、客户端、页面、指令、认证组件及资源建立 45 个文件的摘要清单。

停止前没有运行中、排队或结果不明的业务 worker。通过原生退出菜单正常退出 DSH，确认应用及后端进程退出后，备份完整 hikwork、sessions 与 desktop profile，保留符号链接；旧安装目录 2d0afc3 和旧构建产物保留。核对原安装链接和产物摘要后原子切换到新发布目录，再运行 `pnpm run install:dsh`。配置比对仅插件依赖路径改变，其余 profile 设置及原始凭据文件摘要一致。

新后端进程 `89226`、本机端口 `53409` 返回 live；HTML、JS、CSS 的实际响应摘要均与发布清单一致。原生已安装插件列表确认 dsh-amr-test-work 开关启用；安装 SDK 核对 bundle 已安装、已启用且组合配置只有一个加载实例。Work 页面正常打开，后台恢复两路消息与三路事项复核。

启动后两次核对 API 和持久状态：原有 6 个项目、157 个待办、4801 条消息、35 条执行记录、8 条回复、19 条外发记录及 806 个既有会话文件均保留；主控模型/配置、有效记忆及原会话保留，旧回复和外发记录的状态未变。未手动重放真实消息、派发业务任务或向联系人发信，未插入真实模型测试输入。本次证明插件与新指令已装载，真实消息语义、自动回复措辞和实际联系人发送仍依后续真实回合单独验收。

私有备份、计划、产物清单、安装核对及运行验收位于主工作区 Git 忽略的 `.runtime/environment-operations/feedback-replies-1baac28-20261109/`，目录 0700、文件 0600。前述“未重载”的边界对应修复分支验证阶段，以本节为此次实际安装结果；本次后续提交仅补充文档，运行中的功能源码为 1baac28。
