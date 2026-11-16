---
status: evidence
updated: 2026-11-16
---
# Windows 桌面 DSH 加载 develop 84926ba

用户要求把 amr-test-work 最新 `develop` 安装到当前 Windows 桌面 DSH。本机安装的发布目录最终构建到 `84926ba2e76890d47e807bd50324f771d4e784c9`（插件版本 0.3.1）；桌面进程退出并重新打开后新版本才生效，重启后的界面与数据核对留待用户执行。

## 环境

| 项 | 实际值 |
|---|---|
| 主机 | Windows 10 企业版 10.0.19044，x64 |
| DSH 桌面 | 0.2.2-rc.3（`resources/runtime/primary-runtime/runtime.json`），安装目录 `D:\install\DeepSeekHarness` |
| 运行时 | 内置 Node 24.21.0、pnpm 11.28.5；PATH 上构建使用 Node 22.22.0 |
| 源码 | `repos/amr-test-work` 的 `develop`：安装期间该分支连续合入，从 `9f4dbbe` 经 `06068f3`、`995f511` 前进到 `84926ba`，发布目录随之重检出并重建 |
| 插件版本 | 0.3.1（`995f511` 起由 0.3.0 升版；GitLab 已发布 `workbench-v0.3.1`） |

## 安装

发布目录为本轮新建的锁定工作区 `.runtime/releases/9f4dbbe/`（detached HEAD，不含本机未提交改动）；目录名沿用首次检出提交，内容已更新为 `84926ba`。

| 步骤 | 结果 |
|---|---|
| `npm ci`、`npm run build`（含 `tsc --noEmit`）：`9f4dbbe`、`06068f3`、`995f511` 各一次 | 均通过；`84926ba` 相对 `995f511` 只有文档与知识库变化，未重新构建 |
| 原安装链接 | `~/.dsh/profiles/desktop/node_modules/dsh-amr-test-work` junction 原指向 `E:\知识汇总\projects\amr-test-work`（该目录 HEAD `f2501f6`，构建于 2026-11-06），未删除 |
| 切换 | 先建新 junction 再删除旧链接并改名落位，路径不变，仅目标改为 `.runtime/releases/9f4dbbe` |
| `node scripts/install.mjs` | 通过；`profile/package.json` 的依赖 link 指向新发布目录，`dsh.profile.bundles` 仍只含一次 `dsh-amr-test-work` |
| `cordis.patch.yml` | 安装器三次运行的读取内容与写入后内容逐次一致（SHA256 均为 `653996BF…10A83B`），未增删用户配置；文件中不存在旧 `insert` 加载块。会话期间该文件在 `yibu` provider 下多出 `retryPolicy.mode: always`（14:21 备份之后、首次安装之前已由运行中的 DSH 写入，YAML 结构与条目 id 未变），与本轮安装无关 |

制品摘要（`84926ba` 实际安装内容，与 `995f511` 构建一致）：

| 文件 | 字节 | SHA256 |
|---|---|---|
| `lib/index.js` | 930389 | `F35E5AE8A54A385617DBAFE4E9E7FBFFC0BAD951DDB8BFBBE6C7A681C006F4AC` |
| `lib/client.js` | 87140 | `337AAF718041D77A92090E57E0F1DED8CCE1B3C8101A789450A0A87A69BA315A` |
| `dist/app.js` | 572580 | `585F9E7F8DAA74405BB16BA1F0B23C73273AD125E9E17432A1FE0D4ACAC6346F` |
| `dist/index.html` | 989 | `F050ADAF092AD0A55EF536E778A64C81BBBE9AE7F9E3402EAA179FFE5BA374FE` |
| `cordis.patch.yml` | 114 | `C97CA49375C5CD9CD9E956E15074B4EE2E00A5551E6651C73D6BEDD2F4FCDE20` |

## 加载前验证

- 真实宿主启动：把 profile 复制到隔离 `DSH_HOME` 后以 `dsh isolated --no-open --host 127.0.0.1 --port 52991/52992/52993` 启动三次（对应 0.3.0 两版与 0.3.1 构建），插件路由均实际可访问：`/amr-test-work/` 200 且 989 字节（等于 `dist/index.html`），`/amr-test-work/app.js` 依次为 572511、572580 字节（等于对应构建的 `dist/app.js`），`/amr-test-work/api/status` 403 表明 owner 准入生效。验证后只结束隔离进程，端口已释放，原桌面实例未受影响。
- 安装 SDK 契约（SDK 由 `app.asar` 按真实偏移解出 0.2.2-rc.3 后运行）：`dsh-plugin-contract`、`dsh-channel-contract`、`dsh-controller-contract`、`dsh-memory-contract`、`dsh-credentials-contract` 在各版构建上 PASS，覆盖 bundle 发现、单次加载与迁移、幂等安装、卸载、自定义配置拒绝、通道收发、主控适配、记忆工具与原生凭据。
- `dsh-plugin-contract` 原有 Windows 测试装置缺陷：以裸绝对路径作为子进程 `--import` 参数，Windows 上必须传 `file://` URL（`ERR_UNSUPPORTED_ESM_URL_SCHEME: 'e:'`）。本轮已在测试中改为 `pathToFileURL(...).href`（POSIX 行为不变），修正后直接运行通过。
- `dsh-image-contract` 未执行：解出的 `sharp` 原生模块在应用包外无法加载，属于运行环境限制，不是插件结果。

## 项目测试在 Windows 上的结果

`npm test` 在 `9f4dbbe`、`06068f3`、`84926ba` 三版构建上各运行一次：

| 提交 | 用例 | 通过 | 失败 |
|---|---|---|---|
| `9f4dbbe` | 979 | 939 | 40（同提交另一次为 939 通过、39 失败加 1 取消） |
| `06068f3` | 985 | 944 | 41 |
| `84926ba` | 988 | 949 | 39 |

失败均集中在 Windows 平台差异，与本次安装动作无关：

- 4 项为 POSIX 文件模式断言：期望 384（`0600`），实际 438（`0666`），Windows 不按 POSIX 位限制权限。
- 8–9 项为 `EBUSY`/`EPERM`/`ENOENT`：并行写入或收尾删除临时仓库时被占用；`Store` 并发用例在多次运行间结果不稳定。
- 1 项为 `spawn gh ENOENT`：本机未安装 GitHub CLI。
- 其余为取证读取、Git 合并历史与 Codex 桥接断言差异（含 `failed` 与 `unknown`）；本机 Codex CLI 为 0.169.0，项目此前按 0.147.0 验收。

项目文档已将 Windows 实机验收保留给用户后续执行，本轮不把上述失败当作发布阻断，也不声称 Windows 全量测试通过。

## 保留与回滚

- 原安装目录 `E:\知识汇总\projects\amr-test-work`、原 profile 文件与旧链接目标均有记录：profile 备份在 `.runtime/environment-operations/9f4dbbe/`（`profile-package.before.json`、`profile-cordis.patch.before.yml`、`previous-install-link.txt`），安装器备份在 `.runtime/releases/9f4dbbe/.runtime/install-backups/`（`2026-11-16T06-34-56.733Z`、`06-45-30.606Z`、`06-50-15.255Z`）。
- 回滚只需把 junction 指回原目录并在该目录重跑安装脚本。
- 安装前持久数据：项目 3、待办 1、消息 473、会话 94、事件 200、DSH 会话日志 18 份；本轮只改链接与 profile 注册，未写入业务数据。

## 验证边界

桌面进程本次未重启，当前运行实例仍是旧构建；插件加载、Work 页面、原生“已安装插件”卡片、账号与模型配置、原会话在新的桌面会话中才能核对。真实业务请求、Codex 原生对话、投屏与云端联调未执行。`develop` 在本轮之后若继续前进，需要重新构建发布目录才会生效。
