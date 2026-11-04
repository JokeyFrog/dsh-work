---
status: evidence
updated: 2026-11-04
---
# DSH 状态保存崩溃修复与本机恢复

结论：PASS（本次文件保存崩溃、数据恢复和插件页面）；此前存在的模型 TRANSPORT 错误仍按原设置重试，不作为模型联调通过项。用户要求“刚才dsh插件崩了 定位问题并修复”。基线 develop / c51d489，目标为本机 macOS arm64、DeepSeek Harness 0.2.1-rc.5、插件 0.2.0。GitLab 无开放 Issue，以本次用户报告限定范围。

## 证据与原因

2026-11-04 16:25:08（Asia/Shanghai）的宿主崩溃日志报告 `fatal load failure: ENOENT`，操作为 `rename state.json.tmp -> state.json`，栈指向构建中的 Store.save。每个 Store 仅串行自己的写入，多个实例仍共用一个临时文件。8 个 Store 对同一隔离目录并发 load，修复前 7 个出现同样的 ENOENT/rename。单实例连续保存通过，复现不需要外部清理。

实际 state.json 还有 113 字节尾部残留，JSON.parse 报 Extra data；首个 JSON 主体完整，包含 4 个项目、128 个待办和 3 条执行记录。共享临时文件不仅可能被另一实例先重命名，也可能混写不同长度的快照。日志没有保留竞争实例的身份，不能据此断言由某一次热重载或第二个进程触发；隔离回归锁定已证实的共享临时文件缺陷。

[保存实现](../../src/store.ts) 改为每次写入独立 UUID 临时文件，以 wx 创建、0600 权限写入，在同目录原子重命名，并在 finally 清理本次临时文件。保留实例内快照顺序；失败继续抛出，旧正式文件保留，后续保存可继续。未引入损坏 JSON 的静默容错，也不将此实现声明为多业务写入者的事务合并机制。

## 本机恢复

临时证据：`.runtime/diagnostics/dsh-save-crash/`；部署清单、旧构建、停机备份及验收摘要：`.runtime/environment-operations/crash-save-20261104/`，私有文件权限 0600、目录 0700。

- 先备份旧 lib/dist/agent；确认没有 queued/running worker，通过应用菜单正常退出 PID 54368/54435，并确认均已退出。
- 停机备份 hikwork、sessions 和 desktop profile，保留符号链接；核对版本、记录 ID 唯一性和无运行中的 worker。
- 恢复严格保留 state.json 首个完整 JSON 主体的原字节，只移除尾部 113 字节；损坏原文件另存备份。没有回退到旧快照或删除业务记录。与近期部署备份比对，原项目及待办 ID 均存在。
- 构建、安装并重新启动；新应用/后台 PID 68302/68326，链接仍指向当前仓库。lib/dist/agent 摘要与源码基线记录在 manifest.json。
- 原生 CUA 核验主控、消息页和待办页可用，消息页显示 6638 条本地消息和 112 项待确认；主控自动重试并进入整理，之后模型仍报告原有 TRANSPORT 错误。
- 恢复后的 state.json 被后台再次更新且严格 JSON 解析通过；4/128/3 个原项目/待办/执行记录 ID 全部保留，38 份 session.v* 会话日志原字节前缀全部保留，profile 的 package.json 和 cordis.patch.yml 与停机备份逐字一致。无新增宿主崩溃日志。

## 本地验证

- `node --import tsx --test tests/store.test.ts`：修复前 1/4 通过，两个竞争场景及失败清理场景失败；修复后 4/4 通过。回归用真实文件系统和 rename 屏障确保两个实例写入重叠，检查各自完整快照、写入顺序、权限、失败保留和后续恢复。
- `node --import tsx --input-type=module`：原始 8 实例并发 load 场景修复后重复 100 轮，800 次全部通过，临时目录在本地 .runtime 下。
- `pnpm test`：226/226 通过。
- `pnpm build`：类型检查和宿主、客户端、页面构建通过。
- `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-controller-contract.mjs`：安装版 SDK 主控契约通过，使用合成模型。
- 同一 Electron 入口运行 `tests/dsh-channel-contract.mjs`、`tests/dsh-plugin-contract.mjs`：真实通道恢复、插件列表、唯一加载、安装迁移和保留契约通过。
- `pnpm run install:dsh`：通过，安装备份保留。
- `git diff --check`、`node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`、`node scripts/codegraph/bootstrap.mjs`：通过，open_local_gaps=0，local_gap_gate=PASS。

## 边界

没有人工发送业务消息或派发 worker，没有变更模型、凭据或远端环境。模型连接错误不是这次文件重命名崩溃的原因，未将完整积压整理或真实模型输出正确性列为验收项。仓库根指引引用的 docs/integration-standard/README.md 与 docs/development/local-checks.md 当前缺失；本次使用现有部署契约、package.json 脚本和已安装 SDK 契约，不推断缺失文档内容。
