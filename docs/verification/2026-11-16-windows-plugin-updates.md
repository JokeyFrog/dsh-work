---
status: evidence
updated: 2026-11-16
---
# Windows 安装识别与插件更新验证

基线为 origin/develop 的 5069fd8948d2cf70c25a02caa1a5e4c98611dafe，任务分支 codex/windows-plugin-updates-20261116，插件版本 0.3.0。合入前合并 origin/develop 的 04c9f98，保留同期对话 CLI 选择及手选模型改动，重新验证。实现契约见[安装与发布](../plugin-updates.md)。本轮未切换正在使用的 DSH 安装，也未向 GitLab 创建工作台 Release。

## 已执行

- `pnpm test`：977 项全部通过。新增受控 Windows PATH/Path、npm/pnpm cmd/ps1、原生 exe、中文与空格路径、显式路径错误和 Mac 常用目录测试。新增真实 Node 导入、完整更新事务、重复点击单飞、数据配置保留、篡改包拒绝、错误身份、Release 提交不匹配、配置写入失败回退、路径越界及 Windows 文件别名拒绝测试。更新写入接口验证 owner 准入、客户端标识和严格请求字段。
- `pnpm run build`（含类型检查）、`pnpm run test:copy`：通过。构建生成独立 Windows 验收入口；`node scripts/verify-windows.mjs --help` 和发布命令帮助可运行。
- `node --import tsx tests/codex-native-runtime-contract.mjs`：真实 Codex CLI 0.147.0 通过原生工具目录一致、文件修改、skills/MCP、图片、表单/审批、终端跨轮次、resume/fork 和思考等级还原。
- `node --import tsx tests/dsh-codex-contract.mjs <SDK>`：DSH/SDK 0.2.2-rc.2 实际 driver、原生执行、skill、steer、审批取消、上传文件、九张图片及后续文字、停止均通过，合并对话 CLI 后为 16 次合成请求，并验证手选模型和原生线程保留。
- 六项安装 SDK 契约（dsh-plugin、dsh-channel、dsh-controller、dsh-memory、dsh-image、dsh-credentials）：全部通过。实际 Cordis 入口显式声明 profileContext 依赖；channel 测试使用与正式包一致的 lib/index.js 和 package.json 布局，覆盖完整启动和释放。真实安装器验证 bundle 发现、幂等安装、卸载、旧配置迁移及数据配置保留。
- 现有 Python 浏览器入口增加 `--plugin-updates-only`；1920×1080 Chromium 的 darwin/win32 两种宿主标识都通过：无更新不显示、用户名右侧对齐、键盘打开、下载禁用重复点击、错误重试、待重启提示，共四次合成安装。人工复核截图。浏览器服务与安装结果为受控替身，未下载 GitLab 更新包或执行 Windows 程序。
- 实际安装 SDK 前端包含 Button 导出且支持 outline/primary，更新按钮沿用该组件。通过 glab 回读远端原始 package.json，与 Git blob 逐字节一致，核对发布器原始文件读取方式。
- Home 检查、当前任务 check_projects、项目专属发布技能结构校验和差异空白检查通过。

合并后亦通过对话 CLI 的十一项浏览器检查，原生 fixture 显式设置 FIXTURE_NATIVE_CHAT=1 和 DSH_SDK；修正该测试的路由匹配，使读取及 /select 保存请求都进入同一合成接口。报告为 conversation-cli-merge-browser.log。浏览器 helper 用 exec 启动既有 fixture 入口，避免父进程退出后端口残留。

浏览器复用 `.agents/skills/webapp-testing/scripts/with_server.py` 启动 fixture，使用 Home 的 `.runtime/verify-venv/bin/python`。原始日志保存于本工作区 `.runtime/` 下：tests-windows-updates.log、build-windows-updates.log、native-windows-updates.log、dsh-codex-updates.log、dsh-*-updates.log、plugin-update-browser.log；截图在 `.runtime/verification/work-surface/plugin-update-{darwin,win32}.png` 及对应 ready 图。

## 验收边界

首个干净提交 32d77c97193416c34e94ea5dc2bdd5d039a76d68 已实际执行 `pnpm run release:prepare`：生成 15,685,763 字节的四目标包。用该 ZIP 与清单驱动真实更新服务，在临时 profile 完成全部解压、生产依赖的真实 Node 导入、安装切换和 Windows 验收入口帮助检查，原数据与无关配置保留。随后发布器补齐既有 Windows 投屏分发程序，已从真实 GitLab 下载并按固定清单大小和 SHA256 核对（release-cast-resource.log）；Release 创建使用明确的 application/json 内容类型。最终制品与报告位于 `.runtime/plugin-releases/0.3.0/`，以清单及 acceptance.json 中的 commit 与 sha256 为准。

初次真实检查因本机缺少 HIK-RD-CERT-ROOT-NEW 而出现 UNABLE_TO_VERIFY_LEAF_SIGNATURE。用户随后明确允许忽略证书校验，随包配置仅对固定公司 GitLab 项目采用该设置。实际更新服务已成功读取真实 Release 列表；原始文件下载与 Git blob 逐字节一致，报告在 `.runtime/real-gitlab-update-check.json`。另用产品 gitlabBytes 从真实 Generic Registry 下载 46,774,272 字节的既有投屏程序，大小与固定 SHA256 一致，报告为 `.runtime/generic-download-verified.json`。增加非目标主机/项目、HTTP、带用户名和路径越界拒绝测试。未修改 glab 的原有配置或其他产品连接。

Windows 实机由用户后续自行验证，当前结果不代表 Windows 实机通过。入口为 `node scripts/verify-windows.mjs`，会调用真实 Codex 与临时合成服务，结果输出至 `.runtime/verification/windows/acceptance.json`。实际 Windows DSH 的按钮、更新后重启、原账号/模型/项目/会话保留按[验收步骤](../plugin-updates.md#windows-后续实机验收)执行。

发布脚本与项目专属技能已提供；正式 GitLab 发布和真实使用环境更新需要在执行发布后按 Release、清单、ZIP 和实际重启结果取证。首版 0.3.0 仍需安装一次，后续版本才能从用户名旁按钮更新。
