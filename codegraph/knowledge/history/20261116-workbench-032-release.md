---
status: historical
updated: 2026-11-16
---
# 工作台 0.3.2 发布

用户要求在 GitLab 发布新版本。基线为远端 develop `35b2c03466150bcb1324e2037576ca38cc9b5558`，任务分支 `codex/release-workbench-0.3.2-20261116`。当前稳定 0.3.1 已发布，增加补丁版本为 0.3.2，package 与 npm 锁文件同步。

本版包含已合入的 Codex 权限完整性修复、Windows 文件处理修复、原生模型隔离与推荐覆盖/草稿保留。按现有 release:prepare/release:publish 构建完整运行包，经检查、合入、远端字节回读后创建固定源码 Release。

验证与实际发布结果见[发布记录](../../../docs/verification/2026-11-16-workbench-032-release.md)。Windows 待验范围保留；本轮不更新本机运行链接或重启桌面。

实际回执：!118 已合入，版本提交 7436a94665cbe869c34d9cc48da9e20924c00602，包源码 4867c5b5e5b6f7987ea3c8153285fae2da8e8f92。1092 项、构建、文案、prepare 和完整包隔离更新安装通过；ZIP 58,311,770 字节，SHA256 77e4eba414d499c72321e794d24cbf71b28aff98bd120b911cd8d677f3f3eb65。publish 在 ZIP 上传时网络 read timeout 退出，已停止本次发布。只读核对无 0.3.2 Release/Package，published.json 不存在；稳定 Release 仍为 0.3.1，制品保留待后续原样恢复。

后续用户明确要求重试并尝试 8000 kbit/s 限速。复核远端无同名资源和原制品字节一致，使用 1,000,000 字节/秒上传：ZIP HTTP 201，59.136 秒，平均 986,056 字节/秒，大小与 SHA256 不变；清单 HTTP 201。两项远端完整回读相同后，在干净的固定提交复用原 release:publish，2026-11-16 19:22 创建 workbench-v0.3.2 并写 published.json。Release/标签/清单/包源码一致，既有更新器真实网络发现 0.3.1→0.3.2 available。当前稳定发布为 0.3.2；前段中断事实保留为历史，不再作为当前状态。

最终回执、限速记录和 Windows 未验范围见[发布记录](../../../docs/verification/2026-11-16-workbench-032-release.md#限速恢复与最终发布)。恢复上传仅使用已有凭据管理方式，未修改生产源码、原 ZIP 或桌面安装状态。
