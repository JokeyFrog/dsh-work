---
status: evidence
updated: 2026-11-06
---
# 本机澄清入口与紧凑推荐按钮

用户先明确要求在本地 DSH 生效，随后要求当前推荐操作高亮、缩小按钮并优化精细程度。目标是 macOS arm64 / DeepSeek Harness 0.2.1-rc.5 desktop，不含 Windows 投屏安装或真实业务修复。原修复和合入结果见[既有记录](2026-11-06-review-clarification.md)。

## 首次本机升级：develop 839be5c

独立发布 worktree 为 `.runtime/releases/839be5cdecdb`，旧安装为 `.runtime/releases/66cad85888f9`。构建前备份旧 lib/dist/agent。原只读调查在模型请求 24/∞ 次重试中，随后真实界面显示已停止，运行状态也已落终态；没有重派业务执行。正常退出后确认旧进程 80520/80551 退出，备份 desktop profile、hikwork 和全部 sessions 到 `.runtime/environment-operations/review-clarification-20261106/stopped-backup/`，受限权限保存。

从已验证集成目录复制完整依赖树并核对 package-lock 字节一致，补齐两份官方认证二进制；macOS 文件 SHA256、执行权限、getVendorBinaryPath 和 login --help 均通过。原子切换插件链接并运行 `pnpm run install:dsh`；profile 仅插件 dependency 的发布路径改变，其他字段及 patch 字节不变，启动前 state 字节不变。

新进程 36466/36490、宿主端口 55584。真实原生“已安装插件”显示 dsh-amr-test-work 启用；原 Algo-Test-Platform 四张卡均保留，Schema 失败卡补充窗口可打开，Excel 失败卡显示继续调查和补充信息，两张确认合入卡保持原样。没有为验收编造回答、点击业务继续调查或确认合入。

保留 5 个项目、152 个事项、23 个运行及 1048 个原会话文件。原状态 5640 条消息中，4 条过期且无事项引用的消息由既有同步逻辑转入 controller/context/messages；逐条核对归档与原文对象相同，未丢失。账号摘要保留。认证、组件摘要、配置差异、原记录 ID、备份和最终接受记录存于上述环境证据目录；凭据与原始会话不进入 Git。

`pnpm test`：364/364；`pnpm build`：PASS。安装 Electron 执行 dsh-controller-contract.mjs、dsh-channel-contract.mjs、dsh-plugin-contract.mjs：均 PASS，SDK 合成契约与真实界面观察分别记录。具体问题尚未经过线上主控复核，不将补充入口可用等同于两项业务已解决。

## 推荐操作与按钮精细化

修改 `web/todo-row.tsx`，优先高亮需要回答的澄清，缺少项目时高亮关联项目，可继续调查时高亮继续调查，正常推进时高亮智能跟进，合入及失败验证继续使用明确主操作。没有具体问题且无法继续调查的失败卡高亮补充信息；暂停、关闭和改项目保留轻量样式。只调整操作层级，不改变任何接口、执行或权限条件。

修改 `web/theme.css`：待办卡片、批量栏和事项弹窗操作按钮使用 13px/20px 字体、30px 最小高度、10px 横向内边距和 8px 圆角，主题色继续来自宿主。主按钮使用轻微阴影，辅助操作弱化边框；120ms 背景/边框过渡，保留键盘焦点和禁用态，粗指针设备保持 36px 点击高度。

本地验证：`pnpm test` 364/364、`pnpm build`、`git diff --check` 通过。沿用既有浏览器入口执行 `--review-blockers-only`（4362）、`--todo-actions-only`（4363）、`--merge-confirmation-only`（4364）：PASS，覆盖失败卡回答、重载持久化、键盘、动态状态、合入版本检查、批量及 1920/1280/900/390 布局。截图已目视复核。日志在根工作区 `.runtime/todo-button-{tests,build,browser,actions-browser,merge-browser}.log`，截图在开发 worktree 的 `.runtime/verification/work-surface/`。

## 紧凑按钮本机生效：ee883da

样式提交 `ee883da` 已推送到 develop 和 codex/todo-recommended-action。发布目录 `.runtime/releases/ee883da`，上一版 `839be5cdecdb` 保留用于回滚。宿主 lib/index.js 的 SHA256 与已通过 SDK 契约的上一版本字节一致，依赖锁、完整依赖树、官方认证二进制和指令也保持相同输入；更新本轮已验证的客户端 bundle。组件清单与逐文件摘要见 `.runtime/environment-operations/compact-actions-20261106/plan.json`。

在原生 DSH 普通用户对话结束后正常退出；退出提示中的主控后台整理随宿主停止，原业务 worker 为零。确认 36466/36490 退出后完成独立的完整停机备份，再原子切换链接和运行安装脚本。profile 仅插件发布路径变化，其余字段与 patch 不变，启动前 state 字节不变。正常启动后新进程 77149/77173，实际插件指向新发布目录，构建文件摘要全部匹配。

真实原生 Algo-Test-Platform 页面目视确认：Schema 原卡“补充信息”深色高亮，Excel 原卡“继续调查”深色高亮，两条合入卡保持“确认合入”主操作；辅助按钮弱化边框且整体更紧凑。实际页面截图在本次工具会话中记录，未以模拟页面替代本机生效证明，没有代填回答或点击业务执行/合入。

最终原 5 个项目、152 个事项、23 个运行、1048 个会话文件与账号均保留；消息逐条验证仍在活动状态或既有归档，profile 非插件路径部分保持原样。受限备份、进程、摘要和验收位于 `.runtime/environment-operations/compact-actions-20261106/`，`acceptance.json` 为 passed。主控语义跟进仍依赖模型服务可用性，未将按钮更新宣称为两项业务已完成。
