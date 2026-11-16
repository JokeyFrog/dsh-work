---
status: evidence
updated: 2026-11-16
---
# Windows 桌面 DSH 加载 develop 06068f3

用户要求把 amr-test-work 最新 `develop` 安装到当前 Windows 桌面 DSH。本机安装指向的发布目录已构建到 `06068f317a7b5d3af60c48c09c16a660ebc07232`；桌面进程退出并重新打开后新版本才生效，重启后的界面与数据核对留待用户执行。

## 环境

| 项 | 实际值 |
|---|---|
| 主机 | Windows 10 企业版 10.0.19044，x64 |
| DSH 桌面 | 0.2.2-rc.3（`resources/runtime/primary-runtime/runtime.json`），安装目录 `D:\install\DeepSeekHarness` |
| 运行时 | 内置 Node 24.21.0、pnpm 11.28.5；PATH 上构建使用 Node 22.22.0 |
| 源码 | `repos/amr-test-work` 的 `develop`：`9f4dbbeaaefe3878c27b9164d50582520022429c`，安装过程中该分支合入回复复核改动后前进到 `06068f3`，发布目录随之重检出并重建 |
| 插件版本 | 0.3.0 |

## 安装

发布目录为本轮新建的锁定工作区 `.runtime/releases/9f4dbbe/`（detached HEAD，不含本机未提交改动）；目录名沿用首次检出提交，内容已更新为 `06068f3`。

| 步骤 | 结果 |
|---|---|
| `npm ci`、`npm run build`（含 `tsc --noEmit`），在 `9f4dbbe` 与 `06068f3` 各执行一次 | 两次均通过 |
| 原安装链接 | `~/.dsh/profiles/desktop/node_modules/dsh-amr-test-work` junction 原指向 `E:\知识汇总\projects\amr-test-work`（该目录 HEAD `f2501f6`，构建于 2026-11-06），未删除 |
| 切换 | 先建新 junction 再删除旧链接并改名落位，路径不变，仅目标改为 `.runtime/releases/9f4dbbe` |
| `node scripts/install.mjs` | 通过；`profile/package.json` 的依赖 link 更新为新发布目录，`dsh.profile.bundles` 仍只含一次 `dsh-amr-test-work` |
| `cordis.patch.yml` | 安装器读取内容与写入后一致（SHA256 均为 `653996BF…10A83B`），未增删用户配置；文件中不存在旧 `insert` 加载块 |

制品摘要（`06068f3` 构建）：

| 文件 | 字节 | SHA256 |
|---|---|---|
| `lib/index.js` | 929334 | `060B3C77C42984511B7999B79F28FC1AF871304222A4BC929B36486B3CB753FF` |
| `lib/client.js` | 87140 | `337AAF718041D77A92090E57E0F1DED8CCE1B3C8101A789450A0A87A69BA315A` |
| `dist/app.js` | 572511 | `8C73FF561164AEA9DFAF7560BFB940FBDA9126940ED5D365A6650D840CFAE928` |
| `dist/index.html` | 989 | `F050ADAF092AD0A55EF536E778A64C81BBBE9AE7F9E3402EAA179FFE5BA374FE` |
| `cordis.patch.yml` | 114 | `C97CA49375C5CD9CD9E956E15074B4EE2E00A5551E6651C73D6BEDD2F4FCDE20` |

`lib/index.js` 在 `9f4dbbe` 时为 929122 字节，摘要 `F62ECBF8…074E31C18`；客户端制品两版相同，与只改宿主回复复核逻辑的差异一致。

## 加载前验证

- 真实宿主启动：把 profile 复制到隔离 `DSH_HOME` 后以 `dsh isolated --no-open --host 127.0.0.1 --port 52991/52992` 启动两次（对应两版构建），插件路由实际可访问：`/amr-test-work/` 200 且 989 字节（等于 `dist/index.html`），`/amr-test-work/app.js` 200 且 572511 字节（等于 `dist/app.js`），`/amr-test-work/api/status` 403 表明 owner 准入生效。验证后仅结束隔离进程，端口已释放，原桌面实例未受影响。
- 安装 SDK 契约（SDK 由 `app.asar` 按真实偏移解出 0.2.2-rc.3 后运行）：`dsh-plugin-contract`、`dsh-channel-contract`、`dsh-controller-contract`、`dsh-memory-contract`、`dsh-credentials-contract` 在两版构建上均 PASS，覆盖 bundle 发现、单次加载与迁移、幂等安装、卸载、自定义配置拒绝、通道收发、主控适配、记忆工具与原生凭据。
- `dsh-plugin-contract` 原有 Windows 测试装置缺陷：以裸绝对路径作为子进程 `--import` 参数，Windows 上必须传 `file://` URL（`ERR_UNSUPPORTED_ESM_URL_SCHEME: 'e:'`）。本轮已在测试中改为 `pathToFileURL(...).href`，POSIX 行为不变，修正后直接运行通过。
- `dsh-image-contract` 未执行：解出的 `sharp` 原生模块在应用包外无法加载，属于运行环境限制，不是插件结果。

## 项目测试在 Windows 上的结果

`npm test` 在两版构建上分别运行：`9f4dbbe` 共 979 项，939 项通过、40 项失败（同一提交的另一次运行为 39 项失败加 1 项取消）；`06068f3` 共 985 项，944 项通过、41 项失败。失败均集中在 Windows 平台差异，与本次安装动作无关：

- 4 项为 POSIX 文件模式断言：期望 384（`0600`），实际 438（`0666`），Windows 不按 POSIX 位限制权限。
- 8 项为 `EBUSY`/`EPERM`/`ENOENT`：测试并行写入或收尾删除临时仓库时被占用；`06068f3` 新增失败项 `overlapping Store loads do not steal each other's pending state file` 也属此类，两次运行间该测试结果不稳定。
- 1 项为 `spawn gh ENOENT`：本机未安装 GitHub CLI。
- 其余为取证读取、Git 合并历史与 Codex 桥接断言差异（含 `failed` 与 `unknown`）；本机 Codex CLI 为 0.169.0，项目此前按 0.147.0 验收。

项目文档已将 Windows 实机验收保留给用户后续执行，本轮不把上述失败当作发布阻断，也不声称 Windows 全量测试通过。

## 保留与回滚

- 原安装目录 `E:\知识汇总\projects\amr-test-work`、原 profile 文件与旧链接目标均有记录：profile 备份在 `.runtime/environment-operations/9f4dbbe/`（`profile-package.before.json`、`profile-cordis.patch.before.yml`、`previous-install-link.txt`），安装器备份在 `.runtime/releases/9f4dbbe/.runtime/install-backups/` 的 `2026-11-16T06-34-56.733Z` 与 `2026-11-16T06-45-30.606Z`。
- 回滚只需把 junction 指回原目录并在该目录重跑安装脚本。
- 安装前持久数据：项目 3、待办 1、消息 473、会话 94、事件 200、DSH 会话日志 18 份；本轮只改链接与 profile 注册，未写入业务数据。

## 验证边界

桌面进程本次未重启，当前运行实例仍是旧构建；插件加载、Work 页面、原生“已安装插件”卡片、账号与模型配置、原会话在新的桌面会话中才能核对。真实业务请求、Codex 原生对话、投屏与云端联调未执行。`develop` 在本轮之后若继续前进，需要重新构建发布目录才会生效。
