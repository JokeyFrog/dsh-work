---
status: current
updated: 2026-11-20
---
# 插件安装识别与更新发布

## 0.3.15 版本内容（2026-11-20）

可从 DSH 侧栏把已有对话拖入当前聊天框作为引用。工作台减少刷新时的重复计算和主控历史的重复同步，并修复 HikLink 分块读取中文消息时可能出现的乱码。

## 0.3.14 版本内容（2026-11-20）

从“消息 → 全部会话”打开文件传输助手，即可输入文字、选取或拖入文件，也可以粘贴截图并预览后发送。[功能与验证](../codegraph/knowledge/history/20261120-file-helper-compose.md)

## 0.3.13 版本内容（2026-11-20）

DSH 中使用 Codex CLI 的项目会话，在首次启动、恢复或分支时允许必需 MCP 完成握手。[启动故障与本地验证](../codegraph/knowledge/history/20261120-windows-transfer-mcp.md)

## 0.3.12 版本内容（2026-11-20）

本版包含私聊消息整理的连续文字合批、事项归属核对和重复扫描优化，以及消息图片批量发送与预览、HikBot 欢迎信息命令补全。消息整理的固定样本和真实模型回放边界见[验证记录](verification/2026-11-19-controller-throughput.md)。[0.3.12 已发布](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/workbench-v0.3.12)并在本机 DSH 加载，发布源码、数据保留及草稿变化见[发布验收](verification/2026-11-20-workbench-0312-release.md)。Windows 桌面实机待验。

## 0.3.11 版本内容（2026-11-19）

包含 Codex 模型 503 等待恢复、主控并发让位、会话停止、Codex CLI 检测及修复。更新器等安装锁释放后才显示“待重启”，用户可立即检查后续版本。模型调用和停止语义见[执行底座](project-harness.md)，发布和本机生效见[验收记录](verification/2026-11-19-workbench-0311-release.md)。


## 0.3.10 版本内容（2026-11-18）

[0.3.10 已发布](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/workbench-v0.3.10)，本机 DSH 已加载并恢复同步。源码、包摘要、失效推荐清理及数据保留范围见[发布与本机验收](verification/2026-11-18-workbench-0310-release.md)。

## 0.3.9 版本内容（2026-11-18）

[0.3.9 已发布](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/workbench-v0.3.9)，源码为 `d7c8aac994a67eea2b415559a2c323cf06d619f6`。远端 ZIP 和清单回读、真实更新发现及隔离安装均已通过。Windows 桌面实机验收待执行。[发布验收](verification/2026-11-18-workbench-039-release.md)

0.3.9 修正主控进展在旧会话冷恢复时造成的消息顺序错误、暂停启动后首轮记忆查询缺失，以及 Codex 最终回复缺少宿主必需字段造成的对话历史加载失败。真实主控查询与 Codex 原线程续聊均已在本机验证。[修复验收](verification/2026-11-18-controller-session-recovery.md)

已有的受损历史需先备份再执行针对性的恢复。本机受影响历史已完成修复，其他设备上的历史恢复需单独处理。[恢复记录](verification/2026-11-18-controller-session-recovery.md#本机最终验收)

## 0.3.7 稳定分发（2026-11-18）

[0.3.7](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/workbench-v0.3.7) 包含主控默认记忆查询、项目显式安装授权以及 Codex、DSH 会话隔离修正。源码为 `68ba58562c1c599942a4614061cd996fb32c45de`，ZIP SHA-256 为 `b2dbcf7b2a843b292bcdf6be0c44246039ffce353d0b4659c73598c989f82fc9`。本机 DSH 已更新并恢复同步，Windows 桌面实机验收待执行。[发布与本机验收](verification/2026-11-18-workbench-037-release.md)。

## 0.3.6 版本内容（2026-11-17）

0.3.6 包含 [Codex 纯驱动边界与接入展示修复](verification/2026-11-17-codex-native-boundaries.md)：DSH 只转交必要输入输出、维护会话及展示；Codex 自己执行工具、管理上下文和压缩。Work 结果验收、错误诊断、子代理和图片展示一并补齐。发布与本机验收状态见[本版发布记录](verification/2026-11-17-workbench-036-release.md)。

[0.3.6](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/workbench-v0.3.6) 已发布，源码 `3f832fb1e3ef735ebd44fdc188f1f5d92e232fc1`，ZIP SHA-256 `e97b672fe31d9ff2082ec5e9acb07a4455aa5c4c40d0ada0c727e3028c0e7b10`。本机 DSH 已重载并显示 0.3.6，真实 Codex 对话由用户自行验证；发布及数据保留证据见[本版验收](verification/2026-11-17-workbench-036-release.md)。

## 0.3.5 版本内容（2026-11-17）

0.3.5 包含 [Codex 原生输入边界修正](project-harness.md#原生输入边界2026-11-17)：DSH 转交用户输入与附件，Codex 自行加载项目规则、技能和 MCP，管理原生线程历史。Home 多项目 MCP 配置由 Home 单独提供。版本发布及 Windows 验收状态见[发布记录](verification/2026-11-17-workbench-035-release.md)。

## 0.3.4 版本内容（2026-11-17）

0.3.4 包含 [Windows Codex 环境与运行统计](project-harness.md#windows-shell-与运行统计2026-11-17)：设置可自动发现已安装的 PowerShell 7+ 或手动选择路径，Codex 对话显示原生轮数、步骤、速度、累计 token、缓存与上下文。其余包含 0.3.3 发布后已合入的消息附件下载及打开改进。版本来源、发布及 Windows 桌面验收以[发布验证](verification/2026-11-17-workbench-034-release.md)实际回执为准。

工作台 0.3.0 引入 GitLab 更新。首版按 [README](../README.md#安装) 安装一次。当前源码在 Work 用户名右侧显示运行版本，发现更新时显示下载图标和目标版本号，例如“更新至 v0.3.10”。入口为 28px 紧凑尺寸，与账号行的退出图标按钮等高，见[账号行验收](verification/2026-11-17-sidebar-account-row.md)。点击版本入口会立即重新检查 GitLab，直接下载、校验并准备最新稳定版的完整包，窗口展示版本对照、下载百分比及安装进度，完成后显示带边框的“知道了”和“待重启”；正常退出并重新打开 DSH 后生效。更新期间保留旧目录、回滚链接和安装配置备份，业务数据和宿主模型配置不参与切换。网页操作更新的是 DSH 后台主机的插件。界面与[更新窗口验证](verification/2026-11-16-project-upgrade-ui.md)同步，已发布包的界面仍以对应 Release 为准。

## 0.3.5 历史稳定分发（2026-11-17）

[0.3.5](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/workbench-v0.3.5) 已发布，源提交 `6ff3c1d7998d40956134c93c4380edfb74f24e7b`，ZIP SHA-256 为 `35ed1ebbb18cccf16bb1cafa003e1f9df2a7bd49a4a99d65f462755e0806f65b`。远端文件回读、实际更新发现与隔离安装已通过；Windows 桌面尚未安装验收，见[发布记录](verification/2026-11-17-workbench-035-release.md)。

## 0.3.4 历史稳定分发（2026-11-17）

[0.3.4](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/workbench-v0.3.4) 已发布，源提交 `eb29712e94fb02b4ab32c76fde53f887ee3c4fe7`，ZIP SHA-256 为 `1873bd558ca8c8aab19125bf8f52ae6769fc935d23ede84f35f505b63bd42c42`。包含 PowerShell 版本与路径设置、Codex 原生运行统计及附件下载打开改进；实际远端 Release 发现、下载及隔离 profile 更新已通过。本机和 Windows 桌面尚未安装本版，见[发布与验证](verification/2026-11-17-workbench-034-release.md)。

## 0.3.3 历史稳定分发（2026-11-17）

[0.3.3](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/workbench-v0.3.3) 已发布，源提交 `323c09850065e0f4303e43b9f88b75918015049f`，ZIP SHA-256 为 `af430c78ee643201c1e99b51764e60544cf6bea031865da2ab652967f6dc927f`。包括主控澄清收敛、用户表达习惯及默认关闭的主动答复开关。本机 DSH 已从发布包更新并正常重载，真实设置页和持久状态均确认关闭；测试、数据留存和后续复核边界见[发布与本机验收](verification/2026-11-17-controller-release-033.md)。

## 已确认的历史稳定分发（2026-11-16）

2026-11-16 已发布稳定更新包 [0.3.2](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/workbench-v0.3.2)，源提交 `4867c5b5e5b6f7987ea3c8153285fae2da8e8f92`。包含 Codex 权限服务/审批/退出修复、Windows 路径与原子文件处理、已有对话模型隔离及推荐覆盖/草稿保留。1092 项、构建、文案与完整包隔离安装通过；原 ZIP 按 8000 kbit/s 限速恢复上传，清单/ZIP 完整回读、标签源提交与真实版本发现均通过，见[最终发布回执](verification/2026-11-16-workbench-032-release.md#限速恢复与最终发布)。0.3.1 的真实更新检查可发现 0.3.2；用户安装后正常重启 DSH 生效。Windows 实机权限及进程树继续按[完整性评审](verification/2026-11-16-codex-permission-audit.md)验收。

## 0.3.3 版本内容（2026-11-17）

0.3.3 包含主控最小必要澄清、本人表达习惯及默认关闭的主动答复开关。开关关闭时，来源会话的澄清和答复均供本人确认后发送。构建、发布与本机加载的实际状态以当次回执为准，版本号本身不表示已发布或安装。

## 主动答复默认设置（2026-11-17）

后续发布包的主控主动答复默认关闭，沿用[主控发送策略](controller.md#主动答复开关2026-11-17)。配置没有 `autoReplyEnabled` 时迁移为 `false`，不从自动推进、派发规则或开发者个人配置推导开启。包仅包含运行文件，业务状态留在安装机器的数据目录；已有用户明确开启的布尔配置按原值保留。打包后用 `node tests/controller-reply-package-contract.mjs <解包目录>` 对实际 `lib/index.js` 验证默认、旧配置、待生效配置及排队草稿。此约定用于新构建，不修改已发布 0.3.2 的制品。

## 统一系统能力

[平台能力](../src/platform.ts)统一 Mac/Windows、路径分隔、可执行后缀、目录链接类型、平台登录和投屏能力；[主机适配](../src/host-platform.ts)负责实际系统信息、Node 与 Codex 安装识别。投屏仍只提供 Windows x86/x64 组件，平台 SSO 窗口仍为 Mac 功能；统一识别不改变这些组件本身的支持范围。客户端只用宿主提供的 data-platform 处理自身窗口布局，不用浏览器系统推断后台主机。

Codex 检查 PATH、Mac 常用位置、Windows npm/pnpm 目录与用户 `.local/bin`。支持原生 exe、npm/pnpm 的 cmd/ps1 入口及绝对路径 AMR_CODEX_BIN。Windows 命令脚本只用于定位官方 codex.js，由 Node 启动官方入口，不把脚本文本交给命令解释器。保留 Codex 原生 app-server、权限、工具、skills/MCP、审批和压缩。源码安装和更新均使用 Windows junction，避免依赖管理员创建目录符号链接。

## 版本来源和包

固定仓库为公司 GitLab 的 chenzhijie5/amr-test-work（项目 ID 9123）。只接收 `workbench-v<主版本.次版本.补丁>` 的稳定 Release，按数值版本选取，忽略投屏 Release、预发布和未来发布。读取有界分页，每次最多十页、一千条记录。前端活动时后台每十五分钟可自动检查一次。用户点击版本入口会立即检查，即使页面仍显示上次的结果。一次操作只下载一个 ZIP。若已有待重启版本，新检查只考虑比它更高的版本。新包通过校验后替换已准备的安装，正常重启一次即可加载。检查或安装失败会保留原安装入口。

Generic Package 名称为 dsh-amr-test-work，每版包含 `dsh-amr-test-work-<版本>.zip` 和 `dsh-amr-test-work-manifest.json`。清单 schema=1，包含 name、version、commit、targets、file、bytes 和 sha256。ZIP 不超过 100 MB，包含运行文件、生产依赖和对应提交的 release.json；解压有文件数量与 512 MB 大小上限，拒绝路径越界、链接、Windows 保留名及大小写重名。更新前验证包身份、版本、提交、必要文件和真实 Node 模块加载，最后切换当前安装链接及该插件的 profile 依赖。

下载只访问固定 GitLab HTTPS 地址，拒绝跳转。需要认证时沿用现有 Git 凭据管理器，凭据留在后台。清单提交须与 GitLab Release 的提交一致。更新为单飞，独占锁避免重复切换；安装配置并发变化时停止本次更新。配置提交失败恢复原链接和 manifest，保留备份。下载或校验失败可从原按钮重试。

用户确认允许忽略公司 GitLab 证书校验，因此随包配置 `gitlabTLSVerify: false`，仅应用于固定 HTTPS 主机和项目 9123 API；拒绝其他主机、其他项目和 URL 归一化后越界的地址，其他产品连接继续沿用自身设置。需要严格证书验证时将该配置改为 true；读取 Node 默认和系统 CA，也支持启动前配置 `NODE_EXTRA_CA_CERTS`。包的版本、Release 提交、大小和 SHA256 校验始终执行。

## 接口

沿用工作台的 owner Peer 准入、客户端标识和 POST 边界。

| 请求 | 输入 | 结果 |
| --- | --- | --- |
| GET navigation | 无 | 附加 update 状态；触发到期版本检查，不等待网络 |
| GET updates/status | 无 | currentVersion、phase，以及可选 latestVersion、downloadedBytes、totalBytes、error、checkedAt |
| POST updates/check | 空对象 | 明确刷新版本检查后返回状态 |
| POST updates/install | 空对象，兼容旧客户端的可选 version | 立即返回任务状态。后台重新检查 Release 并安装最高稳定版本，重复点击共用进行中的任务。旧客户端提交的 version 须与服务端展示的版本一致，实际目标由这次检查决定 |

phase 为 idle、checking、available、downloading、installing、ready 或 error。ready 表示安装入口已切换、更新锁已释放、需要重启，当前进程仍运行 currentVersion；只有新进程实际加载新包后 currentVersion 才变化。客户端不提交下载地址或安装路径。

## 开发环境发布

调用项目专属 [release-dsh-workbench](../.agents/skills/release-dsh-workbench/SKILL.md)，或直接要求 AI“发布工作台插件”。也可在当前项目执行：

```sh
pnpm run release:prepare
pnpm run release:publish
```

发布机需要 Node.js 22.16+、npm、Git、已认证的 glab 和 Python 3（Mac 命令 python3，Windows 命令 python）；Mac 还需要 Xcode Command Line Tools。先更新并提交 package.json 和锁文件版本，按项目约定通过检查、推送及合入 develop。prepare 要求干净源码，运行测试、构建和文案检查，将生产依赖及固定摘要的 Windows 投屏分发程序一同装入包；Mac 构建会生成 arm64/x64 通用登录组件，清单声明 Mac 两种架构及 Windows x64/ARM64。Windows 构建只声明 Windows 目标。

publish 要求制品对应当前提交且该提交已进入最新查询的远端 develop。元数据沿用已有 glab 认证；发布脚本先上传并回读校验 ZIP 与清单，再创建指向精确提交的 Release，已有相同包可以复核，不覆盖同版本的不同内容。制品和发布结果在忽略目录 `.runtime/plugin-releases/<版本>/`。发布包与本机 DSH 重载是两个操作。

**发布文件上传必须限速 8000 kbit/s（十进制 1,000,000 字节/秒）**，适用于 ZIP、清单及手工中断恢复。`release:publish` 统一经过[发布传输](../scripts/release-upload.ts)，用 Node 原生流按块等待后发送，顺序上传两项文件；背压或等待不会积攒后续突发额度。上限固定于代码，发布日志显示限速，published.json 记录 `uploadLimitBytesPerSecond`。

上传使用现有 Git 凭据管理器，认证仅留在内存；元数据和远端回读继续使用 glab。目标仍限于固定公司 GitLab 项目/包地址，沿用该地址现有证书配置，拒绝跳转；HTTP 或网络失败停止发布并保留制品。同版本一致性、完整字节回读及 Release 源提交验证继续执行。限速实际传输和恢复边界验证见[固定限速记录](verification/2026-11-16-release-upload-rate-limit.md)。

官方接口：[Releases](https://docs.gitlab.com/api/releases/)、[Generic Packages](https://docs.gitlab.com/user/packages/generic_packages/)。

## Windows 后续实机验收

用户已选择后续自行验收。本轮 macOS、受控 Windows 路径与浏览器布局验证不作为 Windows 实机通过证据。

在已安装 DSH 和 Codex CLI 的 Windows 10/11 电脑上，进入已构建源码目录或解压的发布包运行：

```powershell
node scripts/verify-windows.mjs
```

该入口使用真实 Codex CLI 和隔离的合成 Responses 服务，不访问业务模型或现有会话。验证实际安装识别、原生命令完成/退出码、中文/空格路径、文件读写及读取 stdout、skill、同线程续聊、停止，以及临时 profile 的 Windows junction 切换与失败回滚。默认为 `workspace-write` / `never`；要单独验证 DSH 完全权限对应的原生路径，显式运行 `node scripts/verify-windows.mjs --full-access`（源码也可用 `npm run test:windows -- --full-access`）。此选项仅将新建临时合成项目设为 `danger-full-access` / `never`，不修改全局 CLI、系统策略或已有会话。报告记录请求权限，受限沙箱失败不能替代完全权限的结论；仍需受限场景时按官方 CLI 提示核对其初始化。结果保存到当前目录 `.runtime/verification/windows/acceptance.json`。

再在 Windows DSH 中检查：选择 Codex 的真实项目对话能执行和续聊；发布高于当前版本的工作台 Release 后，用户名右侧出现带目标版本号的更新按钮；点击并等到“待重启”，正常重启 DSH，确认加载新版本且原账号、模型、项目和会话保留。
