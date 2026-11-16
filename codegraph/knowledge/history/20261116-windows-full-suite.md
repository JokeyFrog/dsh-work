---
status: historical
updated: 2026-11-16
---
# Windows 全量失败续修

用户在[前轮权限任务](20261116-codex-windows-interactions.md)的 1013 项 / 37 败后要求修复剩余失败，验证后合入 develop。任务分支 `codex/fix-windows-full-suite-20261116` 从实际远端 `c899665` 建立，通过 `7c6d61a` 集成原 `2f36344`，保留上游通道命令及原生会话隔离。

## 诊断与实现

- Windows 取证原 14 项中 13 败、关联 controller 11 项全败。根因包括 PATH 错用冒号和无扩展名 Unix shebang；同脚本直接 execFile 失败、显式 Node 成功。仅迁移 fixture 后公开取证仍红，进一步修复[无 shell 命令入口](../../../src/host-platform.ts)及[本地 records 路径边界](../../../src/project-evidence.ts)。源提交 `5762a38`，主树集成 `15cea62`；聚焦 33/33 与关联 11/11 通过。
- [Store](../../../src/store.ts)真实失败为并发 rename 唯一临时文件至同一正式目标的 EPERM，不是 UUID 冲突。最小探针原 480 操作拒绝 67 次，仅有限原子重试对照 480 操作全过。源提交 `f563254`，主树集成 `6e43d38`；15/15 及三进程 7800 次完整发布通过，恢复 849 次原生暂态拒绝。保留旧状态、原错误、dispose、同实例顺序和独立快照，不引入正式文件 unlink 或跨实例事务。
- 合法 nested 验证目录和真实子进程 cwd 锁两条公开回归先红，修复原生分隔与有界 rm。私有文件测试保留 POSIX 0600，并观察真实 Windows 创建参数，不宣称据此证明 ACL。并发预留测试改等真实 review 完成。上述及首次 Windows 验收入口修复为 `c2decac`；本地 79/79、预留用例、构建通过。
- Windows 验收原入口 CODEX_HOME 未建即退出，还误用宿主 completed 状态。修为 done 结果外部断言、真实 commandExecution 完成/退出码、实际文件与精确读取 stdout。显式 --full-access 对应临时 fixture 的 danger-full-access/never，默认受限策略保留；首次五组检查通过。
- 第一次集成全量为 1047 项、1046 过 / 1 败：另一个耐久输入测试也以 100 次轮询替代真实 save 完成。核对 ControllerInbox 确认生产在模型调度前 await save，测试改为等待真实成功保存信号，不改生产调度。同期原生验收 cleanup 超预算 EBUSY 且未更新报告；稍后目录自行消失、无 fixture 进程，不能确认 orphan/wrapper 因果。独立复核确认报告落盘为阻断，修为有界清理、失败非零、保留主错误并始终写新报告。

提交前远端由 `c899665` 推进至 `abc79fe`（推荐回复覆盖），以 `939062e` 无损集成。只冲突源映射和生成快照，保留双方事实并重导出；生产与测试自动合并后独立复核确认上游 232 行变更未回退。重新完整运行 1075 项有 1074 过 / 1 个 core teardown EBUSY；构建、原生 full 和 YOLO 差分均通过。进一步在真实 fixture 的 rm 调用边界构造“stop 还未完成”确定性反例，旧版 20ms 红测；改为 await stop 的 Store drain 并有界清理，移除 disposed 后无效 save，不改生产业务。随后再完整运行组合门禁，结果以验证记录为准。

## 验证与交付

最终全量、构建、真实 CLI、故障注入对照、知识检查及 MR 状态统一按[验证记录](../../../docs/verification/2026-11-16-windows-full-suite.md)核对，不把前一轮红测改写成绿测。两个隔离工作树均通过 Home 接入校验；缺少 PyYAML 时仅向项目忽略运行目录安装 Home 已声明的依赖，未更改全局 Python。

交叉只读复核覆盖命令/PATH、固定 SHA 与私密拒绝、路径逃逸、Store 原子替换与 dispose，以及实际 Windows 命令回执。报告落盘阻断已修复并复核；没有为未证实的进程树归因改生产 harness。保留完全权限→YOLO 映射、自动任务受限快照和未知结果不自动重试。没有安装/重载桌面、发布 Release、修改系统策略/ACL，或向业务通道发消息。
