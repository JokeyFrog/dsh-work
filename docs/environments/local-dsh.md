---
status: current
updated: 2026-11-11
---
# 本机 DSH 部署契约

目标为当前用户 macOS arm64 上的 DeepSeek Harness，应用位于 `/Applications/DeepSeek Harness.app`。2026-11-10 只读核对应用和 SDK 均为 **0.2.2-rc.1**；此前 0.2.1-rc.5 是历史验收版本。本契约仅适用于本机桌面插件，容器生命周期和远端传输流程不适用；不包含平台服务、网关或远端环境部署。

2026-11-10 小时复盘时安装源为 `5f059bc`。模型接口修复使用 Agent.model.select/current，避免调用已移除接口及修改桌面默认模型。修复内容与原验收边界见[复盘验收](../verification/2026-11-10-controller-hour-review.md)。

用户明确要求本机部署时，允许构建插件、正常重启 DSH、通过主控发送带验收标记的测试输入及验证中断恢复。保留模型、凭据、账号、项目、待办及全部历史会话；不凭此授权真实 worker 派发、对外消息或清理数据。

## 发布来源

2026-11-11 12:42 当前安装版本为 develop 的 dc78ccc7844d，目录 .runtime/releases/dc78ccc7844d/。!18 补齐本人发起私聊中原卡已关联唯一对方的事实参与者识别，操作授权保持；包含 !15–!17 的历史格式恢复、提交正文、旧执行自动补读、固定提交文件窗口和版本边界。本机 DSH / SDK 保留 0.2.2-rc.1；677 项本地测试、四项安装 SDK、45 个发布文件摘要与停机数据/会话保留 PASS，安装 profile 唯一组件、HikBot 在线。实际接续及原生界面核对见[历史事项接续验收](../verification/2026-11-11-controller-history-recovery.md)。原 4cf150236837、8ab8d35e3cc7、a9d67c149624、7154294c7b7f 及四次完整停机备份保留可回滚。

2026-11-11 12:10 此前安装 develop 的 7154294c7b7f。!17 的 673 项本地测试、四项安装 SDK 与保留核对通过；实际主控已用文件窗口纠正版本判断，后续保存的本人私聊参与者误拒绝由上方 !18 补齐。

2026-11-11 11:16 此前安装 develop 的 a9d67c149624。!16 补齐旧执行自动补读及成功引用归一，668 项本地测试、四项安装 SDK 和数据保留检查通过；实际接续已发生旧执行补读，但还暴露旧报告覆盖新提交判断的问题，由上方 !17 补齐。

2026-11-11 10:38 此前安装 develop 的 8ab8d35e3cc7。首次发布通过 663 项本地测试、四项安装 SDK 与数据保留检查；实际接续又暴露可自行补读的旧执行引用缺口，由上方 !16 补齐。

2026-11-11 此前安装版本为 develop 的 4cf150236837，目录 .runtime/releases/4cf150236837/。包含主控运行审查修复及真实记录复查后的补充修正。原生插件唯一组件运行，HikBot 在线，本人旧指令已收敛；构建、653 项回归、数据保留与实际复核边界见[本机发布及运行验收](../verification/2026-11-11-controller-audit-recovery.md#发布与实际运行)。

2026-11-10 21:30 已加载 develop 的 bc1aef35eeff。HikBot 本人确认合入修复随 !6 发布，当前目录为 .runtime/releases/bc1aef35eeff/。桌面插件启用，唯一组件运行，原通道在线，原事项“合入验证通过”。实发验收边界及回滚位置见[本机重载记录](../verification/2026-11-10-hikbot-merge-receipt.md#合入与本机重载)。

2026-11-10 当前发布源为 develop 的 `e1335c9d779185022f9cdaa00a97aafda43af0e0`，本机安装目录为 `.runtime/releases/e1335c9d7791/`。DSH 与 SDK 为 0.2.2-rc.1。插件唯一组件运行，45 项制品和停机数据核对通过。原失败卡已关联开放业务 MR，在 Work 显示“待确认合入”。见[接续发布验收](../verification/2026-11-10-delivery-recovery.md#真实交付与-dsh-重载)。

2026-11-10 后续定稿复核及消息引用修复从 develop 的 `9519dfd9c68a68da62b7068e2d17bd903242c9d1` 发布，当时安装目录为 `.runtime/releases/9519dfd9c68a/`。本机 DSH 和 SDK 保留 0.2.2-rc.1，工作台已启用，1 个组件运行，45 项文件摘要及停机前数据核对通过。见[运行与业务验收](../verification/2026-11-10-finalized-followup.md)。

2026-11-10 群推荐和新事项覆盖修复已合入 develop，从选定提交 `c12929ecdca8066b23edc16cec71cfff6e67e820` 发布至 `.runtime/releases/c12929ecdca8/`。DSH / SDK 保留 0.2.2-rc.1，原生插件唯一组件运行、45 个文件摘要与原数据保留通过；群 702、710 图片实际已读。此为上一次发布，真实业务产出与边界见[群覆盖发布验收](../verification/2026-11-10-reply-coverage-deployment.md)。

2026-11-10 主控证据复核及群连续图片取证已按用户要求合入 develop，并从选定提交 `df183deeef62571be94db252e7cc16600ae8353c` 发布至 `.runtime/releases/df183deeef62/`。DSH / SDK 保留 0.2.2-rc.1，正常退出、停机备份和重启后确认原生插件一个组件运行、45 个运行文件摘要一致，账号、项目配置、待办、执行、回复、记忆和全部原生会话保留。之前遗漏的 702 号图片已进入本地消息证据。此为上一轮运行记录，见[发布与保留验收](../verification/2026-11-10-controller-evidence-deployment.md)。

2026-11-10 紧凑消息界面曾发布选定的 develop `18ea163dc401`，安装目录 `.runtime/releases/18ea163dc401/`。DSH / SDK 保留 0.2.2-rc.1，正常退出及重启后确认原生插件唯一组件运行、45 个发布文件摘要一致，真实消息页的标题、@ 图标、紧凑气泡和内联 Tab 草稿提示生效。配置、凭据、项目、待办、回复、全部会话与记忆保留；一条到期消息按既有 15 天规则完整转入归档。后续运行源以上方最新记录为准，见[生效与保留验收](../verification/2026-11-10-message-compact-deployment.md)。

2026-11-10 上下文聚焦优化曾发布 develop 的 `1fa6c179831e`，安装目录 `.runtime/releases/1fa6c179831e/`。DSH 0.2.2-rc.1 正常重载，原生插件一个组件运行，45 个运行文件摘要、原待办/澄清/消息与全部会话保留通过。后续运行源以上方最新部署记录为准；原业务事项实现与真实语义效果仍待后续流程。详见[生效验收](../verification/2026-11-10-context-focus-deployment.md)。

2026-11-10 主控可靠性修复已合入并发布 develop 的 `4122430ccaec`。DSH 0.2.2-rc.1 正常重载，原生插件唯一组件运行、45 个发布文件摘要及全部原项目/待办/会话保留通过；用户指定的原澄清事项已从失败进入真实只读调查。详见[发布与接续验收](../verification/2026-11-10-controller-reliability-develop.md)。此前 5f059bc 安装来源已被本次发布替代。

2026-11-10 按用户明确授权加载 develop 的 `df7fa4ded726`，发布目录 `.runtime/releases/df7fa4ded726/`。原生插件启用、45 个发布文件摘要、配置与原事项/会话保留已核对；在原卡片并行恢复两个失败的业务 MR 合入，使用新的分支调整与冲突解决授权。实际原生对话及合入后状态以[本机验收](../verification/2026-11-10-native-merge-activation.md)为准。

后续部署统一选取远端 origin/develop 的完整提交。更新远端引用后，从选定提交建立干净的独立发布 worktree，源码、指令及认证脚本均采用该提交版本。需要保留的修复先合入 develop 并通过验证，再按该提交发布。Git 忽略的官方二进制按来源摘要补齐，部署记录绑定 source_revision、构建文件摘要和安装目录的干净状态。

2026-11-09，钥匙串修复已合入 develop 的 `fc63cb2`，本机安装已切换为该提交的完整发布目录。版本来源及验证见[统一发布验收](../verification/2026-11-09-keychain-develop.md)。

2026-11-09 后续部署 develop 合并提交 `778de9110dcb`，包含已关闭事项原因显示修复和之前的已发布功能；版本来源、组件与真实宿主验收见[关闭原因部署验收](../verification/2026-11-09-closure-reason-deployment.md)。

本机随后加载 develop 合并提交 `08c713400d59`。目标待办从原调查回执恢复，项目归属、真实弹窗及数据保留见[项目发现部署验收](../verification/2026-11-09-project-discovery.md#合入-develop-并加载至本机-dsh)。

本机随后加载 `develop` 的 `ec9078973869`。原调查已恢复，复测事项继续接收来源反馈。[本机验收](../verification/2026-11-09-retest-followup.md#本机-dsh-验收)

## 组件与数据

| 组件 | 处理 | 生效核对 |
|---|---|---|
| 插件宿主 `lib/index.js` | 按选定提交重新构建 | SHA256、安装链接、新进程、实际行为 |
| 客户端 `lib/client.js` 与 `dist/` | 随同宿主构建 | SHA256 与真实 Work 页面 |
| HikLink 官方认证程序 `vendor/hiklink-cli/bin/vendor/` | 显式补入目标平台文件；Git 忽略项不会随 worktree 创建而复制 | 按 `vendor/PROVENANCE.md` 核对 SHA256、执行权限；在实际安装目录调用 `getVendorBinaryPath()` 和 `execVendor(['login', '--help'])` |
| 指令 `agent/` | 与源码版本一致 | 启动复制至主控工作区 |
| DSH 应用和 SDK | 保留安装版本 | 真实 SDK 契约测试 |
| `~/.dsh/profiles/desktop` | 保留配置 | 配置摘要前后对比 |
| `~/.dsh/hikwork`、`~/.dsh/sessions` | 保留持久数据 | 原记录 ID、原会话日志及新增交接来源校验 |

安装使用 `pnpm run install:dsh`；已有链接必须指向当前仓库。主工作区存在并行改动时，使用已验证提交的独立发布 worktree（`.runtime/releases/<commit>/`），构建完整插件和指令。停机备份后，仅当旧链接与已记录的本项目安装路径完全匹配时，原子替换为发布 worktree，再在该目录运行安装脚本；保留主工作区、原安装目录和回滚链接，不把未提交的指令混入运行版本。发布目录作为当前安装必须保留。构建前备份旧 `lib/`、`dist/`、`agent/`；正常退出且确认后端退出后，备份上述持久目录和 profile（保留符号链接）。备份只存于 Git 忽略的 `.runtime/environment-operations/<release>/`，目录 0700、文件 0600，凭据内容不进入验证报告。

插件包通过 `dsh.bundle.patch` 声明根目录 `cordis.patch.yml`，安装脚本将 `dsh-amr-test-work` 加入 desktop profile 的 `dsh.profile.bundles`。旧版安装脚本生成的直接加载块迁移移除；自定义过的旧加载块中止迁移，避免丢失配置。其他 profile 设置与数据保留。验收同时检查原生“已安装插件”卡片、启用状态及组合后的唯一加载实例；仅 Work 入口可见不足以证明插件列表登记成功。回归入口为 `tests/dsh-plugin-contract.mjs`，使用安装的 Electron/DSH SDK 与隔离 profile。

## 执行与验收

1. 核对当前分支、提交、链接、运行进程及无执行中的 worker；记录授权、组件清单、保留项和回滚副本。
2. 合并后执行 `pnpm test`、`pnpm build`、安装 SDK 的主控与通道契约测试；文件摘要绑定选定源码和依赖锁。
3. 完成备份后从原应用入口启动 DSH。真实主控验证共享上下文、记忆持久化、历史总结与轮换；中断后核对活动指针及来源去重。模拟测试与真实模型结果分开记录。
4. 核对原数据仍在、配置摘要一致、旧会话可访问、交接摘要能回溯原文。验收失败先保存失败证据；若需回滚，退出进程并恢复旧构建，保留新增数据。数据回滚须另行评估，不能覆盖部署后新增的工作记录。

本流程不删除备份、会话或缓存。记录实际命令、结果、源码提交、构建摘要、前后进程及未验证项目；报告不得将旧健康进程或仅编译成功当作部署成功。

## 2026-11-06 Windows 投屏任务的局部环境

上述 macOS 环境是已有主控验收的适用目标，不能当作本次 Windows 机器事实。本轮仅投屏任务目标为 Windows x64、Node.js 22.22.0、当前桌面 `http://127.0.0.1:51514`，desktop profile 的插件 junction 指向本项目工作树。授权是在线投屏安装和保留未安装状态供用户本人试用，不扩大为主控/worker 生产验收。

组件按需安装到 `~/.dsh/hikwork/components/wondercast/2.3.0-win32`（自定义 dataDir 时相应改变），不写插件 vendor；官方 HikLink、DSH 配置和全部业务数据保留。实际下载和启动验证使用本工作树 Git 忽略的隔离目录；只清理该次拥有的投屏进程树，不按名称结束 DSH 或官方客户端。真实运行后端尚需正常重载，不能把 bundle 构建当作已生效。详见[在线投屏验收](../verification/2026-11-06-cast-online.md)。

2026-11-06 登录故障确认：发布 worktree `66cad85888f9` 缺少被 Git 忽略的 macOS 认证二进制，旧令牌失效后首次重新认证才暴露；构建、单元测试和页面可用不能证明认证组件完整。以后每次发布须在切换安装链接前完成上表认证程序检查。用户明确授权后，仅补入与来源摘要一致的缺失文件，无需重启；用户重新登录成功且真实只读接口返回 errcode 0。见[认证程序补齐验收](../verification/2026-11-06-hiklink-login.md)。

## 已观测的桌面启动问题

2026-11-04 本机重复重启后出现 `desktop welcome: Web authentication failed`。宿主为不同监听端口生成不同名称的 dsh-auth-* Cookie，已有 71 条本机 Cookie 形成约 16KB 请求头。停机备份 Cookie 数据库后，仅清理 127.0.0.1 的旧握手记录，重新启动恢复，账号和 profile 保持原样。见[部署记录](../verification/2026-11-04-followup-deployment.md)。这是本次有备份的局部恢复，不是常规清理授权；再次出现时先核对日志及 Cookie 元数据，不输出值、不直接清理账号凭据或整个用户目录。

2026-11-04 16:25 的宿主崩溃为 Store 保存共享 state.json.tmp 时发生 ENOENT/rename，实际正式文件还残留 113 字节尾部内容。修复改用每次保存独立临时文件；停机备份后只保留当前完整 JSON 主体，安装重启及页面验收通过，见[恢复记录](../verification/2026-11-04-dsh-state-crash.md)。此类恢复必须核对原文件、完整主体、记录 ID 和保留证据，不能按本例对其他损坏文件自动截断或覆盖旧备份。


2026-11-05 事项关闭部署发现插件热重载后，已卸载实例的迟到请求仍可能保存旧快照，覆盖新实例的事项状态。Store.dispose 现在在停止时拒绝新增及排队写入，并等待已经进入保存的操作结束；首次升级仍通过正常退出重启清除未带该保护的旧实例。以重载后持续读取持久状态为验收，不能只凭页面瞬时成功。见[关闭验收](../verification/2026-11-05-controller-closure.md)。

2026-11-09 再次遇到上述启动握手失败，71 条本机握手记录合计约 16 KB。备份后清理这组记录，原生 Work 页、会话和游标通过核对，见[本机最终验收](../verification/2026-11-09-work-stage-activity.md#本机最终验收)。
