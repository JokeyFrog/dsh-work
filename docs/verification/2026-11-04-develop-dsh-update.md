---
status: evidence
updated: 2026-11-04
---
# develop 更新与本机 DSH 应用

结论：PASS（源码同步、插件部署、消息界面、图片放大和数据保留）。用户要求“develop有新的更新 拉倒本地并应用到dsh”。本地 develop 从 c43d1da5d24abc6b6a83e6ce096f4408c5742507 快进至 3f5e265be856631f8e816b7bb93f71642b8d790d，无冲突。目标为 macOS arm64 / DeepSeek Harness 0.2.1-rc.5，插件 0.2.0。

## 范围与执行

上游提交修改 src/client.js、web/attachments.tsx、web/controller-images.css、web/messages.tsx 和 web/style.css：Work 默认进入消息页，模式切换按钮样式调整，工作概览间距收紧，消息文字加大，“全部会话”移入搜索行，已下载图片可点击放大。

预检没有 queued/running worker。先备份 lib、dist、agent，再正常退出应用和后端 PID 34285/34309；停机后备份 hikwork、sessions 和 desktop profile，保留符号链接。构建宿主与客户端、页面及本机登录辅助程序；agent 与所选源码一致，DSH/SDK 保留安装版本。安装链接仍指向当前仓库。应用重新启动为 PID 41856，后端为 PID 41880；主控原有自动整理按既有设置继续运行。

本次授权、组件清单、回滚边界、旧构建、停机备份、构建 SHA256 和截图均保存于 Git 忽略目录 `.runtime/environment-operations/develop-3f5e265-20261104/`，目录 0700、文件 0600。构建摘要绑定上述源提交、package.json、package-lock.json 和 cordis.patch.yml。回滚仅恢复旧构建并保留新增数据；本次未回滚或清理备份。

## 验证命令与结果

- `git fetch origin develop`、`git merge --ff-only origin/develop`：通过，新增 1 个上游提交。
- `pnpm test`：226/226 通过。
- `pnpm build`：类型检查、宿主、客户端与页面构建通过。
- `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-controller-contract.mjs`：安装 SDK 的主控契约通过，使用合成模型。
- 同一 Electron 入口分别运行 `tests/dsh-channel-contract.mjs`、`tests/dsh-plugin-contract.mjs`：通道恢复、追加与去重，bundle 发现、唯一激活、安装迁移和配置保留契约通过。
- `pnpm run install:dsh`：通过；安装前后 profile 的 package.json、cordis.patch.yml 逐字一致。
- 原生 CUA：真实 Work 消息页、收紧后的工作概览、搜索行内“全部会话”、消息文字及模式按钮正常渲染；点击已有下载图片打开 image.png 放大窗口，关闭后消息页可继续使用。原生“已安装插件”存在 dsh-amr-test-work 卡片，启用状态为 on；DSH / Work 往返后回到消息页。
- 本地只读保留核对：4 个项目、128 个待办、4 条执行记录的全部原 ID 仍在；40 份原 session.v* 文件保留完整字节前缀；downloads.json 的 SHA256 未变化，点击预览没有增加下载记录；state.json 严格 JSON 解析通过，执行中的 worker 为 0。
- `git diff --check`、`node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`、`node scripts/codegraph/bootstrap.mjs`：通过，文档引用缺口为 0。

## 边界与未执行项

主控页面仍可见既有 `TRANSPORT: Connection error` 和进展通知失败提示，随后按原设置自动重试。本次不宣称模型连接恢复、积压整理完成或真实模型语义验收通过。未人工发送业务消息、启动 worker、修改凭据或操作远端环境。

系统 python3 没有 Playwright；仓库已有 `.runtime/ui-venv` 可运行浏览器入口帮助。本次采用真实原生 CUA 页面与交互验收，没有运行合成浏览器回归。根指引引用的 docs/development/local-checks.md 当前缺失；验证使用现有 package.json 入口、安装 SDK 契约与本机部署契约。
