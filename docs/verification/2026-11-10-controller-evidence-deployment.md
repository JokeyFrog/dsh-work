---
status: evidence
updated: 2026-11-10
---
# 主控证据复核及群图片修复的本机发布

结论为 PASS，覆盖 develop 合入、选定源码发布、真实 DSH 重载及配置和数据保留。真实模型对业务图片和推荐正文的判断仍按具体回合验证。

用户明确要求“合入develop并重载”。origin/develop 从 f72e138 快进至 df183deeef62571be94db252e7cc16600ae8353c，包含 add89f0 的历史、推荐与事项复核修复，以及 df183de 的群连续图片取证修复。部署使用当时选定的完整远端 develop 提交，干净 detached 发布目录为 .runtime/releases/df183deeef62。旧安装 .runtime/releases/18ea163dc401 保留。

## 构建与预检

- 发布目录执行 `pnpm test`，577 项通过，失败 0 项。`pnpm build` 通过类型检查和宿主、客户端及界面构建。
- 安装 DSH / SDK 保留 0.2.2-rc.1。使用其 Electron Node 入口分别执行 tests/dsh-controller-contract.mjs、tests/dsh-channel-contract.mjs、tests/dsh-image-contract.mjs 和 tests/dsh-plugin-contract.mjs，四项通过，使用隔离模型和通道响应。
- 官方 macOS 与 Windows 认证二进制按 vendor/PROVENANCE.md 核对来源摘要后补入发布目录。macOS 调用 getVendorBinaryPath() 和 execVendor(['login','--help'])，code=0。
- 宿主、客户端、dist、agent、assets、CLI、包配置和锁文件共 45 个运行文件记录 SHA256，发布目录 Git 状态干净。重启后 45 个摘要逐项一致。

## 停机、安装与真实桌面

预检没有 queued/running/unknown worker。通过原生菜单正常退出 DSH，确认旧主进程 12941、宿主 13124 均结束。构建前保存旧 lib、dist、agent，停机后备份 hikwork、sessions、desktop profile、storages 和 attachments，保留符号链接。备份为 2,955,161,600 字节 tar，位于 Git 忽略的 .runtime/environment-operations/controller-evidence-20261110，目录 0700、敏感文件 0600。

仅在旧安装链接精确匹配 18ea163dc401 时原子替换为新发布目录，然后执行 `pnpm run install:dsh`。启动前核对原状态逐项一致，profile package.json 仅插件来源路径改变，其他配置、凭据及 connector-id 摘要一致。

通过原应用入口启动，新主进程 2341 于 2026-11-10 17:07:55（上海）启动，新宿主 2365 于 17:07:56 启动。实际原生插件页确认 dsh-amr-test-work 已启用、共一个组件且一个运行中，代码来源为 link:/Users/czj/Documents/hikdev/amr-test-work/.runtime/releases/df183deeef62。返回 Work 的原 AI专项-iwms5.0自动化 群，消息、附件卡片与输入区正常，保持空输入。

原先缺失的 20120260724945303:702 图片已由新推荐通道补读并保存至本地消息证据。现场后续存在其他发言及本人回应，本次未强制生成或发送针对旧问题的回复。图片可入库与图片语义已正确理解分别验收。本轮没有手动派发业务 worker、发送联系人消息、更改模型或凭据、清理数据。

## 保留核对

17:10 的核对结果如下。

| 数据 | 停机前 | 重载核对 |
|---|---:|---|
| 项目 | 6 | 原 ID、名称、目标、助理与策略保留 |
| 待办 | 163 | 全部原 ID 及补充 answers 保留 |
| 执行 | 43 | 全部原 ID 保留 |
| 回复 | 38 | 全部原 ID 保留 |
| 消息 | 4,641 | 当前 4,708 条，9 条原消息到期后进入归档，逐条原文一致 |
| 原生会话文件 | 2,146 | 2,134 份字节不变、12 份仅追加，没有缺失或重写 |
| 主控设置、记忆和历史分段 | 原有内容 | 启用、时间窗、并发、规则、偏好、自动推进及全部原记忆/分段保留 |

账号和暂停状态保留。所有原凭据文件及 profile 的其他配置摘要与停机前一致。到期消息已逐个匹配主控 context/messages 的原始归档对象。本次没有恢复过期消息到实时窗口。

## 证据与边界

证据目录含 plan.json、四项 SDK 日志、tests.log、build.log、vendor-check.json、artifacts.json、acceptance.json、安装日志、停机备份和真实界面截图/可访问性记录。原始状态和截图保留在忽略目录，知识文档只引用脱敏结果。

收尾执行 `node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`、`node scripts/codegraph/bootstrap.mjs` 和 `git diff --check`。回滚路径为正常退出并恢复旧安装链接与必要 profile 配置，同时保留部署后新增的业务数据。本次没有执行回滚。后续文档记录提交只更新此发布事实，运行源码绑定上述 df183de。
