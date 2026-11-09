# 主控项目 SSH 凭据验证

2026-11-09，macOS arm64 本地验证。测试使用临时账号标识与假密码。当前桌面安装未重载，无生产凭据写入或 SSH 登录操作。

| 检查 | 结果 |
| --- | --- |
| `npm run build` | 类型检查、宿主、Web 和本机打包通过 |
| `npm test` | 432 项通过。覆盖主控原生输入在模型前登记、多项目共用、单项目更新、重载后的精确取值、账号隔离、内部通知不登记、凭据库锁定、歧义输入、本人有效历史来源迁移及历史文本脱敏 |
| `node tests/system-credential-store.mjs` | 当前 macOS 用户钥匙串真实新增、独立进程读取、换密、独立进程再读取、删除及确认不存在均通过 |
| `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/system-credential-store.mjs` | 同一组操作通过本机 DSH Electron 可执行程序验证 |
| 同一 Electron 程序运行 `tests/dsh-controller-contract.mjs` | 安装 SDK 的原生上下文、压缩与模型请求契约回归通过，模型为合成服务 |
| Windows 组件 | 平台选择测试与锁文件核对覆盖 x86、x64、ARM64。解包固定版本的三种 Windows 原生组件，核对各自 PE 架构及 CredWriteW、CredReadW、CredDeleteW 符号。Windows 实机读写待验收 |

在 Windows 项目根目录可运行 `node tests/system-credential-store.mjs` 做同一项跨进程验收；脚本只操作随机标识的临时凭据。安装须保留当前系统对应的原生可选依赖。插件没有文件明文回退路径。旧 DSH 宿主原始输入、已有附件、历史日志和备份未执行清除。

[主控上下文契约](../controller-context.md) · [系统存储适配](../../src/system-credential-store.ts) · [登记和读取](../../src/controller-credentials.ts)

## 合入 develop 后的本机迁移

首次安装完整 develop 合并版本后，主控为三个关联项目登记同一系统凭据。用安装版本的后端读取入口核对，各项目的主机、端口、用户名和钥匙串中的原始密码均与登记来源一致。首次核验在工作台当前数据中另发现五条历史业务文本仍含该口令，来自图片识别、待办复核、事件和通知。补充迁移处理这些业务文本，并覆盖已登记但尚未脱敏的升级路径；测试用临时凭据复现两阶段迁移，校验无关业务文本保留。真实远端服务器未连接。

本机最终验收通过。桌面从远端 develop 完整提交 `8536409` 构建并重启。主控迁移标记已持久化，三个项目共用同一凭据引用。重启后，使用 DSH Electron 运行该版本的后端读取和 `/ssh-credential` 处理入口，逐个项目与停机备份中的本人原始登记在内存比对，三组连接入口与密码均完全相同，回执均不含原值。此前五处业务文本中的同一密码已全部遮蔽，对当前工作台状态逐字段核对后剩余零处。原有 6 个项目、156 条待办、31 条执行记录、4783 条消息的 ID 均保留，747 个原有会话日志文件仍可访问。受限的停机备份和原始宿主会话档案按部署契约保留。

本次在最终发布目录执行 `pnpm run build`、`pnpm run test`（432 项）、DSH 安装 SDK 的主控、通道及插件契约、系统凭据跨进程读写和官方认证程序帮助入口检查，全部通过。运行验收覆盖本机 macOS 钥匙串；未建立生产 SSH 连接，未测试 Windows 实机。
