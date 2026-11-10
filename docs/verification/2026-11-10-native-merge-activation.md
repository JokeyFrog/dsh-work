---
status: evidence
updated: 2026-11-10
---
# 合入状态、分支调整与并行的本机生效

用户明确要求“重载 DSH 让修改生效，并继续刚才失败的合入任务，两个分支合入事项的状态调整一下”。本轮授权涵盖本机插件重载、在原事项继续两个已批准业务 MR 的原生合入，以及根据实际回执跟踪状态。部署来源为远端 develop 的完整提交 `df7fa4ded7265631db30db3c9e4054fde2e496ea`，没有修改其已验证代码。

## 发布与恢复

- macOS arm64、DSH 0.2.1-rc.5；旧安装为 `.runtime/releases/38596546d31b/`，新安装为干净发布工作区 `.runtime/releases/df7fa4ded726/`。源提交、依赖锁、宿主、客户端、页面、指令、资源和官方认证程序共 45 个文件绑定 SHA256 清单。
- 原生对话均已结束、无 queued/running/unknown 业务 worker 后，正常退出应用，确认主进程及后端停止；备份完整 hikwork、sessions、desktop profile 及旧构建，保留符号链接。持久数据备份为 1,205,528,846 字节，原发布目录继续保留供回滚。
- 核对原安装链接与已登记目录一致后原子切换，再在新发布位置执行 `pnpm run install:dsh`。profile 除插件依赖路径外与停机前一致，固定配置和凭据文件摘要保留。
- 通过原应用入口重新启动 DSH，新进程替代旧进程；原生“已安装插件”中唯一工作台卡片存在且开关为 on。真实确认窗口显示审查基线、允许分支调整/冲突解决及同项目并行；真实待办“执行中”同时显示两项“合入执行中”。

私有计划、完整备份、回滚路径、组件清单、摘要、重载后观察与保留核对位于主仓库 `.runtime/environment-operations/native-merge-df7fa4d-20261110/`，目录 0700、文件 0600。没有将凭据、完整 profile 或原始业务响应写入 Git。

## 构建与兼容性

| 实际操作 | 结果 |
| --- | --- |
| `git worktree add --detach .runtime/releases/df7fa4ded726 df7fa4ded7265631db30db3c9e4054fde2e496ea` | PASS，干净发布来源。 |
| `npm ci --no-audit --no-fund`、`npm ci --offline --no-audit --no-fund` | 未通过：公司依赖镜像 ECONNRESET，离线缓存 ENOTCACHED；保留失败日志。 |
| 复用原部署实际使用的主仓库依赖 | package.json 和 package-lock.json 与选定版本逐字相同；复制 5,429 个文件/链接并逐项核对摘要，独立保留于新发布位置。未更改依赖版本或锁文件。 |
| `pnpm build`（新发布目录） | PASS，包含类型检查、宿主、客户端及页面完整构建；发布目录 tracked 状态干净。 |
| `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-controller-contract.mjs` | PASS，安装 SDK 的会话压缩/恢复、原生上下文、模型参数和大输入回归；合成模型。 |
| 同一 Electron 入口运行 `tests/dsh-channel-contract.mjs` | PASS，真实 Cordis 依赖恢复、回执持久化、重复加载及私有输入边界。 |
| 同一 Electron 入口运行 `tests/dsh-plugin-contract.mjs` | PASS，原生插件发现、唯一启用、安装迁移、重复安装及配置/数据保留。 |
| 新发布目录调用官方 `getVendorBinaryPath()` 与 `execVendor(['login','--help'])` | PASS；Mac/Windows 官方程序 SHA256 与[来源](../../vendor/PROVENANCE.md)一致，未发起真实登录。 |
| 文件摘要、安装链接、进程及真实页面核对 | PASS；45/45 发布文件一致、依赖路径正确、新进程和原生插件启用，原事项同屏展示实际执行中状态。 |

选定源码此前的 496 项串行全量及四项浏览器回归见[整合验收](2026-11-10-native-merge-parallel.md)，本次复用其代码验证证据，另在实际发布目录完成构建及安装 SDK 检查。

## 事项接续与状态

真实 GitLab 只读核对确认两条 MR 均开放且存在冲突、源提交仍与原确认一致。通过真实原事项“确认合入”入口逐条提交新确认，保留旧失败记录，没有直接修改 state.json 或调用托管平台的合入写 API。

| 原事项 | MR | 新原生对话 | 启动后的实际状态 |
| --- | --- | --- | --- |
| Excel 草稿导入与显式提交，`f2ed315e45122920a70a31fe` | Algo-Test-Platform !1 | `session-5b09eb52-9838-4e01-a9d4-0858a9bd8f64` | sent/running；执行中列表显示“合入执行中”。 |
| ILR 单深位 binGroupCode，`b8301de2e7a67e882da4259c` | Algo-Test-Platform !2 | `session-d99eab80-7cb0-4927-a61f-59ff7e8e1521` | sent/running；第一项仍运行时已经启动，同屏显示“合入执行中”。 |

已从这两个新会话的实际用户提示中核实本事项冲突解决、必要分支更新和提交推送授权存在。两项对话实际继续处理旧冲突，并进入本地验证流程；原生对话的结束、托管平台实际合入提交和平台的合入后版本验证仍分别记录。

### 实际合入与版本验收

11:17（北京时间）核对：Excel !1 已合入 develop，平台返回合入提交 `82908f43571ddbd6f0dc68202ef15d6e94de40ac`。原生对话在独立工作树中更新目标分支并重新生成冲突的文档快照后完成合入；工作台随后在独立副本验证该实际版本，`frontend pnpm run build`、`frontend pnpm run test`、`. python3 -m pytest backend/tests -q` 全部通过。原事项自动成为 done，界面状态按当前规则为“合入验证通过”，没有手工置完成。

同次观察 ILR !2 仍在原生会话进行后端全量测试，原事项保持 tracking / 合入执行中。其前端类型检查和冲突解决已完成；对默认测试数据库跨运行保留导致的固定 ID 冲突，原生会话正在用纯净 develop 对照核实。

11:42（北京时间）真实 GitLab 回读确认 ILR !2 也已合入，实际合入提交 `ecd11e7bd3a1925e9bf1585a6402f41edca7ef00`，源分支最终提交 `bf80c05f89aebbc13473083286fbe89c5043224b`；后者以原源基线 cb892dd 和刚合入 Excel 的 develop 82908f4 为父提交，正常快进推送，没有强制推送。原生会话自行接续目标分支前进后的组合冲突、重建快照并核对最终树的一致性。

原生回执：ILR 相关 84 项测试、合并后终态树的后端全量 1186 passed / 7 skipped / 41 subtests passed、前端 tsc、20 个文件 / 220 项测试均通过。早先 1183 passed / 1 failed 的全量结果保留：失败来自原任务工作树中 2026-11-05 遗留的 artifacts/test-input-agent.db，纯净 develop 上重复运行同一模块可复现同类冲突；清理测试库后终态全量通过，没有把旧测试状态当作未经授权的业务改动。

原生会话结束后，工作台对 ecd11e7 建立独立的实际版本验证。11:53 核对后端全量也已通过，与前端构建、前端测试组成非空且全部通过的检查记录；原事项自动转为 done。托管平台合入与本地版本验收保持分开的回执，不因原生对话声称完成就跳过验收。

11:56 最终验收再次逐项比较真实 GitLab 合入提交、原事项 requestTracking、mergeVerification.commit、每条本地检查和真实界面。结果如下，原生 Work 页面已切至“本轮结束”，两个原卡片均显示“合入验证通过”。

| 原事项 | 实际合入提交 | 最终状态 | 合入后检查 |
| --- | --- | --- | --- |
| Excel !1 | `82908f43571ddbd6f0dc68202ef15d6e94de40ac` | done / 合入验证通过 | 前端 build、前端 test、后端全量 pytest，3/3 通过。 |
| ILR !2 | `ecd11e7bd3a1925e9bf1585a6402f41edca7ef00` | done / 合入验证通过 | 前端 build、前端 test、后端全量 pytest，3/3 通过。 |

验收状态为 PASS；没有为修饰状态直接编辑持久数据，没有遗留本次合入/重载阻塞。业务生产部署不在本次合入任务范围内。最终不可变验收摘要保存在私有证据目录的 acceptance-final.json；本机安装链接和 45 个发布文件在最终核对时仍与 df7fa4d 一致。

## 数据保留

停机前 163 个事项、40 条执行记录、6 个项目的全部原 ID 保留；旧合入确认 ID 全部保留，新增确认另记。备份中的 1,978 个原生会话文件在启动后全部存在。

消息缓存继续按已有 15 天窗口滚动，观察时移出的消息时间均为 2026-10-26 10:54–11:00（北京时间），不是数据迁移清理；原同步代码先将未被事项引用的过期消息持久归档，再从活动缓存移出。完整停机备份同样保留原记录；本轮没有删除消息、会话或备份。
