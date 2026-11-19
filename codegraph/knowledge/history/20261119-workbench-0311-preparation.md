---
status: historical
updated: 2026-11-19
---
# 工作台 0.3.11 发布准备

基线 develop 为 `7ab6eb05d680d3243d1a7218d8c987848af9e3a3`，包含 Codex 模型 503 等待、主控调度让位和 CLI 修复。0.3.10 已由旧源码发布，因此更新器需要新的版本号。

发布前全量验证暴露更新器偶发提前显示 ready，安装锁尚未释放时重新检查可能得到旧版本。[更新器](../../../src/plugin-updates.ts)在更新操作及锁释放完成后才发布 ready；[回归](../../../tests/plugin-updates.test.ts)暂停锁释放并验证状态和后续检查。

Mac 测试结果为 1190 项通过，构建及类型检查通过。DSH SDK 的实际通道和 Codex 工作任务合成模型契约通过。发布与本机验收以发布回执和运行记录为准，Windows 实机待用户验收。

随后已发布并在 Mac DSH 加载。安装、完整停机备份、用户确认的任务中断和一条推荐草稿撤回见[发布验收](../../../docs/verification/2026-11-19-workbench-0311-release.md)。
