---
status: evidence
date: 2026-11-12
---
# 历史加载优化的 develop 合入与本机重载

结论：PASS。用户在源码优化完成后明确要求“合入develop并重载”。[MR !33](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/33) 已合入 develop，选定合并提交 **a24e51bc60464844b3b078e44063713c7426e01e**；本机 DSH 已从 `.runtime/releases/a24e51bc6046/` 加载，应用和 SDK 保留 **0.2.2-rc.2**。实现及隔离数据性能对比见[源码验收](2026-11-12-history-loading.md)。

## 来源、备份及安装

- MR 使用已验证的源提交 89d67e519a6ce539aa96341fd4de2240c46224e9；合并版源码树与该提交相同。发布目录为该完整 develop 提交的独立干净 worktree，依赖锁与上一版一致。
- 正常退出 DSH 并确认进程停止后，备份 hikwork、sessions、storages、desktop profile、附件及现有凭据引用。停机备份 3,471,738,880 bytes，状态和 profile 与停机文件逐字节相同；备份权限 0600。原目录 `.runtime/releases/3c58735171c7/` 和旧构建另行保留，可恢复原安装链接。
- 从上一版补齐 Git 忽略的官方 Darwin / Windows HikLink CLI，逐项 SHA256 一致，发布目录的官方 CLI `login --help` 检查通过；未重新登录。
- `pnpm run install:dsh` 完成。45 项发布文件路径与上一版相同；变化为宿主、客户端和三个 Work 静态资源。实际提供的 HTML / JS / CSS、主控指令与发布目录一致，应用包未替换。
- 安装 SDK 核对唯一安装 bundle、已启用且仅一个工作台组件；原生插件列表显示启用，重启后产生新的主进程和后端进程，实际 Work 页面可用。

## 数据与配置保留

`python3 .runtime/environment-operations/history-loading-20261112/verify.py after` 通过以下核对：

| 原数据 | 保留结果 |
| --- | --- |
| 6 个项目、191 个待办 | 全部原 ID 存在 |
| 4,975 条消息、44 次执行、37 条回复 | 全部原 ID 存在 |
| 1,692 份压缩会话日志 | 每份原有字节前缀 SHA256 一致 |
| 主控分段、已完成输入、工作区会话 | 原 ID 与成员关系保留 |
| Bot 绑定与通道回执 | 原绑定代次及回执 ID 保留 |
| 全局与 profile 配置、凭据引用 | 原文件 SHA256 一致，仅插件依赖指向新发布目录 |
| 项目模型配置 | 保留原选择与已登记的待生效配置 |

停机前 HikBot 已离线；重载后实测恢复 **online**。业务 worker、合入、验证和发送队列在停机前均无运行项；未手动派发 worker 或向联系人发送验收消息。主控既有后台任务按正常启动逻辑接续。

## 本地验证与实际读取

- 在选定合并版执行 `pnpm test`：**742/742 PASS**；`pnpm build`：PASS。源提交此前的 `pnpm typecheck` 通过，源码树未变化。
- 四项安装 SDK 契约 `tests/dsh-controller-contract.mjs`、`tests/dsh-channel-contract.mjs`、`tests/dsh-plugin-contract.mjs`、`tests/dsh-image-contract.mjs` 在合并版构建阶段再次通过。
- 真实 DSH 首次状态读取 4,827 ms，响应约 2.34 MB；这是重启初始化阶段，不能作为稳定读取耗时。随后十次读取 **36–56 ms，中位数 42.5 ms**。期间业务状态变化，增量响应约 6.3 KB；项目字段改变时约 291 KB。此处是接口耗时，不等同完整首屏时间。
- 首次核对主控累计目录 1,588 段；Work 状态未再传输内部完整分段数组。实际派生数据库已建立，包含 25,768 个搜索文档。
- 从实际 Work 打开完整主控历史并点击“加载较早记录”，原生页面正常渲染且可继续翻页。另读取两页真实历史：分别为 **8 ms / 1 ms**，每页 40 条，分段读取错误均为 0，仍可加载更多；这些请求复用了已打开页面的展示缓存。
- 实际插件列表、Work 待办页面、主控历史及更早记录已通过原生界面核对。源码阶段另完成桌面、窄窗口、脚本延迟、重新加载和增量/304 的真实浏览器验证。

本次运行证据、制品摘要、脱敏汇总和备份位于 Git 忽略的 `.runtime/environment-operations/history-loading-20261112/`。没有上传原始业务数据或新增远端测试工作流。文档收尾执行 `node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export` 及 `git diff --check`。

## 验证边界

已验证合入、实际加载、界面读取、数据保留和网关在线。偶发长时间空白未在真实运行环境稳定复现，本次不将有限验收表述为所有白屏原因均已消除。首次或损坏索引重建仍有读取原文的成本。

原生冷分段按已验证的安全门禁逐批归档；初次重载核对前后宿主原生归档数同为 39，不能宣称全部历史归档已经追平。原始历史持续保留，未执行批量清除；归档门禁和失败退避由本地回归覆盖。

运行源固定为本次选定的 a24e51bc6046。其后其他任务合入 develop 的 MR 阶段显示改动不属于本次运行验收；后续文档提交也不改变运行代码。
