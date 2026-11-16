---
status: evidence
updated: 2026-11-16
---
# Windows 全量失败续修与 develop 集成

## 范围与基线

用户要求修复[上一轮验证](2026-11-16-codex-windows-interactions.md)剩余失败，验证后合入 develop。新任务分支为 `codex/fix-windows-full-suite-20261116`，从实际查询的 `origin/develop` `c89966503060b4b6860e6a65d1bb07fb65f40963` 建立，集成原 Codex 分支 `2f363449a843c53aff8621bc4c4e2e8d2fc17949`；合并提交为 `7c6d61a76b9dc2077728bdf983fdb9ef15e487e1`。保留上游通道命令和项目/原生会话隔离，未覆盖其他人的变更。提交前再次 fetch 发现远端推进至 `abc79fe351e876e3364208fa389b370c7d739206`（推荐回复覆盖修复）；无损集成该上游后重新执行全部门禁，不沿用旧基线的通过数。随后远端推进至 `1914bb05a52380c3e29c14b2466af1792345ab1e`（生成新推荐时保留原进展及本人草稿），由 `3dbd4ec` 再次无损集成，仅派生快照冲突并待重建；对最终组合再完整验收。

实机环境仍为 Windows 10 Enterprise `10.0.19044`、Node `22.22.0`、Codex CLI `0.169.0`，安装的 DSH 为 `0.2.2-rc.3`。本轮不是 profile 部署。

## 经真实红测确认的原因与修复

| 分组 | 原因与最小修复 |
| --- | --- |
| 远端 Git/API 取证 | Windows 无法直接启动 Unix 无扩展名 shebang fixture，部分测试还用冒号拼 PATH。[主机入口](../../src/host-platform.ts)按 PATH 逐目录选择原生程序或明确的 Node 脚本，通过 argv 启动，不解释 shell/shim；[取证入口](../../src/project-evidence.ts)复用，测试改用跨平台 Node fixture。仍保留固定 revision、仓库/请求绑定和私密内容拒绝。 |
| 本地记录与交付目录 | 硬编码 `/` 使 Windows 合法路径被误判越界。取证记录用 relative 边界，[代码交付](../../src/code-delivery.ts)用原生分隔符；真实子目录可执行，同名前缀兄弟目录、父目录和链接逃逸继续拒绝。 |
| Store 原子替换 | 唯一 UUID 临时文件无重名，但 Windows 并发 rename 至同一 state.json 偶发 EPERM。[Store](../../src/store.ts)仅对 Windows EPERM/EACCES/EBUSY 重试同一原子 rename，额外最多 8 次，退避等待上限约 455ms（不含 I/O）；每次检查 disposed，不 unlink 正式状态、不直写降级、不加跨实例业务事务。持续拒绝保留原错误和旧状态。 |
| 私有文件测试 | Windows stat 的合成 POSIX mode 不是 NTFS ACL。三项测试额外记录真实 writeFile 的 0600 意图及 rename 发布来源；POSIX 仍精确断言 0600，Windows 不伪装已验证 ACL。Store 另断言 0600/wx 的临时文件与迁移备份创建参数。 |
| 临时目录清理与停止 | Windows 短时 cwd 句柄造成 EBUSY，曾使 teardown 或 finally 掩盖原验证结果。[合入验证](../../src/merge-command.ts)和受影响 fixture 使用 fs.rm 原生有界重试，保留验证日志；新增真实子进程短时持有 cwd 的回归。最新组合还暴露 core fixture 未等待异步 stop，stop 后 save 因 disposed 并不等待旧 tail；新增真实 rm 调用边界反例先红，再等待 stop 的 Store drain、移除无效 save 后清理，不改生产业务。 |
| 并发测试同步 | 同会话两路预留及耐久输入测试以 100 次轮询替代真实文件 I/O 完成。分别改为等待第一路 review promise、观察真实 Store.save 成功信号；仍断言另一条预留存在，以及第二条输入在模型通道释放前已落盘，不改生产并发调度。最终组合另暴露原生通知测试固定等待 25ms，磁盘发布较慢时在 unref 的 AbortSignal.timeout 生效前就失去活动句柄而取消；加 40ms 发布延迟可确定复现，改等真实 flush settlement（现有有界 until 维护测试存活），不改生产 timeout/unref，仍断言独立通知与弃置调用上限。 |
| Windows 原生验收入口 | 原入口未创建隔离 CODEX_HOME，并把宿主完成态误作 completed。现在先建目录、收集 done 结果并在 settled 后断言；真实命令须 completed/exitCode=0，读取 stdout 须精确匹配。显式 --full-access 只作用于临时 fixture，默认 workspace-write 保留。完整回归发现原生清理会超过原 2.75s 退避预算；只扩展脚本的有限清理预算，清理失败仍非零、另记 cleanupError，且始终写最新报告，不覆盖主错误或无证改生产 harness。 |

## 红绿证据

原始文件保留于忽略的 `.runtime/`，隔离工作树产出的选定日志按原文件名复制回集成树。前一轮 1013 项中 976 过 / 37 败是历史基线，不因同名数量相等就推断没有回归。

| 检查 | 实际结果 | 原始记录 |
| --- | --- | --- |
| 最新 develop 与原 Codex 修复集成 | 构建通过，55/55 聚焦通过 | windows-suite-integration-build.log、windows-suite-integration-focused.log |
| 本地原失败回路 | 77 项，69 过 / 8 败；并发预留单例也红 | windows-suite-local-red.log、windows-suite-reservation-red.log |
| 新增公开路径/清理回归先红 | 2/2 失败：合法 nested 误拒、真实 cwd 锁 EBUSY | windows-suite-boundaries-red.log |
| 本地修复后 | 79/79，0 skipped；预留单例通过 | windows-suite-local-green.log、windows-suite-reservation-green.log |
| Store 原用例与新增回归 | 原 6 项 4 过 / 2 败；新增后 15 项 8 过 / 7 败，最终 15/15 | windows-store-existing-red.log、windows-store-regressions-red.log、windows-store-focused-final-2.log |
| Store 无屏障最小探针 | 原版 480 操作有 67 次拒绝；仅有限原子重试对照 480 操作 0 拒绝 | windows-store-minimal-probe.log |
| Store 三进程并发压力 | 7800 次成功发布，0 拒绝、0 临时残留；恢复 849 次原生暂态拒绝 | windows-store-stress-1.log、windows-store-stress-2.log、windows-store-stress-3.log |
| 集成树 Store 及恢复/迁移调用点 | 通过 | windows-suite-store-integration.log |
| 旧 Windows 验收入口 | 仅版本识别后 CLI 退出，未记为通过 | windows-suite-windows-helper-red.log |
| 修复后显式完全权限 Windows 实测 | 五组检查通过；两次命令 completed/exitCode=0，真实写入与读取 stdout 匹配，skill/同线程/停止/junction 回滚通过 | windows-suite-windows-helper-full.log |
| 第一次集成全量与构建 | 1047 项，1046 过 / 1 败：耐久输入测试另有固定 100 次轮询竞态；构建通过 | windows-suite-full-final.log、windows-suite-build-final.log |
| 第一次集成原生复核 | YOLO 原版/插件差分通过；Windows 验收清理超预算 EBUSY 且旧入口未落新报告，不记为通过 | windows-suite-yolo-final.log、windows-suite-windows-full-final.log |
| 第二轮完整全量与构建（c899 基线） | **1047/1047 通过，0 失败 / 0 skipped；构建通过（含类型检查）** | windows-suite-full-final-2.log、windows-suite-build-final-2.log |
| 最新 abc79fe 第一次组合全量 | 1075 项，1074 过 / 1 个 core teardown EBUSY；构建、Windows full 和 YOLO 原版/插件差分均通过；不沿用旧基线宣称全绿 | windows-suite-full-final-3.log、windows-suite-build-final-3.log、windows-suite-windows-latest-final.log、windows-suite-yolo-latest-final.log |
| core 停止契约回归先红后绿 | 旧 fixture 在真实 rm 边界断言 stop 未完成而失败，修后该回归及原 overview 用例 2/2 通过 | windows-suite-core-stop-red.log、windows-suite-core-stop-green.log |
| abc79fe 停止修复后整轮 | 1076/1076，0 skipped；新增回归类型在构建被检出为 Promise<void> 不符合 stop 的 Promise<undefined>，已按原契约精确修正；未把构建失败算作门禁完成 | windows-suite-full-final-4.log、windows-suite-build-final-4.log、windows-suite-build-final-5.log |
| 1914bb0 第一轮完整组合 | 构建通过；1078 项中 1077 过、0 fail / 1 cancelled，不记为全绿；Windows full 与 YOLO 差分通过 | windows-suite-build-final-6.log、windows-suite-full-final-6.log、windows-suite-windows-final-6.log、windows-suite-yolo-final-6.log |
| 原生超时测试存活先红后绿 | 延迟实际发布到 40ms，旧固定等待 25ms 在 123ms 确定取消；改等真实 flush 完成且保留拒绝传播 | windows-suite-runtime-liveness-red.log、windows-suite-runtime-liveness-green.log |
| 1914bb0 第二轮完整组合 | 构建通过；1078 项 1077 过 / 1 个远端取证 fixture 的 repo 目录 teardown EBUSY，其行为断言通过；未记全绿 | windows-suite-build-final-7.log、windows-suite-full-final-7.log |
| 远端取证共享 fixture 清理 | 两个既有共享 Git fixture 统一使用同一原生有界 rm 预算，持续拒绝仍失败，不改取证逻辑或断言；整文件复核 | windows-suite-evidence-cleanup-green.log |
| 最终 1914bb0 组合完整门禁与稳定性复验 | **连续两轮 1078/1078，0 失败 / 0 cancelled / 0 skipped；构建（含类型检查）通过** | windows-suite-full-final-8.log、windows-suite-full-final-9.log、windows-suite-build-final-8.log |
| 最终原生 Windows full / YOLO 差分 | **均通过**；完全权限仍显式且隔离，生产源与两轮全量间未再变更 | windows-suite-windows-final-7.log、windows-suite-yolo-final-7.log |
| 历史失败逐名闭环 | **37/37** 在最终完整日志中通过；Store 一项改名显式映射，不以总数推断 | windows-suite-failure-closure.json、windows-suite-failure-closure.log |
| 报告落盘真实故障对照 | 旧/新入口都因注入的永久 cleanup 拒绝退出 1；旧入口保留 sentinel 旧报告，新入口写 failed/cleanupError 并保留五组命令证据；对照 passed | windows-suite-cleanup-report-probe-final.log、windows-suite-cleanup-report-before.log、windows-suite-cleanup-report-after.log |
| 最终原生 Windows 完全权限连续三轮 | **3/3 通过**，每轮五组检查和两条真实命令均通过；耗时 3.61 / 34.20 / 37.45 秒 | windows-suite-windows-full-final-1.log、windows-suite-windows-full-final-2.log、windows-suite-windows-full-final-3.log |
| 最终代码图 bootstrap / commandLaunch explore | 通过 | windows-suite-codegraph-terminal.log、windows-suite-explore-terminal.log |
| 最终文档严格 audit / export | **通过**，blocking/actionable/open local gaps 均为 0；提交快照从最终暂存内容的 LF 副本重导出，避免 Windows CRLF 全量噪声 | windows-suite-knowledge-terminal-audit.log、windows-suite-knowledge-terminal-export.log、windows-suite-terminal-canonical-audit.log、windows-suite-terminal-canonical-export.log |

## 复核命令与权限边界

```powershell
npm.cmd test
npm.cmd run build
npm.cmd run test:windows -- --full-access
node --import tsx tests/codex-sandbox-contract.mjs --full-access
node scripts/codegraph/bootstrap.mjs
node scripts/codegraph/knowledge.mjs audit --strict-all
node scripts/codegraph/knowledge.mjs export
```

Windows full 实测是实际原生 CLI 配合回环合成 Responses，不是业务提供方真实 API 或当前桌面端到端部署。报告记录 `danger-full-access` / `never`；默认受限沙箱与只读 1385 是不同场景，不要求用户为完全权限修改 Windows 登录权。未改系统策略、ACL、全局 Codex 配置或现有会话，未向业务通道发送测试消息。此前 wrapper 整进程树收尾的 P2 未取得专项证明，不以这次临时目录清理成功扩大为完整进程树验收。

## 交付状态

最终两轮全量、构建、原生验收与历史 37 项闭环已通过。交付入口为 [MR !114](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/114)，源分支 `codex/fix-windows-full-suite-20261116`，目标 `develop`；合入状态及 source/merge SHA 按 MR 实际回执与远端 develop 包含关系核对。MR 关联后的文档变更与 LF 快照再次通过严格 audit/export（windows-suite-mr-canonical-audit.log、windows-suite-mr-canonical-export.log），不改变两轮所验生产代码。未发布 Release、安装或重载桌面插件。
