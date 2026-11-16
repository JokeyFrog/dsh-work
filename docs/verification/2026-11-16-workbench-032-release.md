---
status: evidence
updated: 2026-11-16
---
# 工作台 0.3.2 发布

## 来源与范围

用户明确要求发布 GitLab 新版本。从实际查询的远端 develop `35b2c03466150bcb1324e2037576ca38cc9b5558` 建立 `codex/release-workbench-0.3.2-20261116`。发布前稳定版为 0.3.1（源 `9f34aa9ebaf11388e4e07ec28f5ee5af6c41d705`），本轮同步 package.json、package-lock.json 为 0.3.2，保留其后已合入的完整源码。

版本内容包括：

- Codex 原生会话权限服务访问、每回合权限映射、审批回答范围与取消处理、有界进程退出；见[完整性评审](2026-11-16-codex-permission-audit.md)。
- Windows 路径、原子文件替换及相关全量门禁修复；见[Windows 续修](2026-11-16-windows-full-suite.md)。
- 项目默认模型与已有原生对话隔离、HikBot 对话指令、推荐覆盖及草稿保留；按各自当前契约及原始验证记录核对。

本轮发布包含运行依赖、Mac arm64/x64 通用登录组件和 Windows 投屏程序的完整 ZIP、校验清单与 `workbench-v0.3.2` GitLab Release。源码版本先通过检查并合入 develop，再由干净提交执行现有 release:prepare/release:publish。认证使用现有 glab 管理方式，记录不保存凭据。

## 验证与发布状态

原始结果保存在本次工作区忽略目录 `.runtime/release-032/` 和 `.runtime/plugin-releases/0.3.2/`。发布前检查、包内验证、上传回读与 Release 源提交核对将在完成后追加实际回执；本段不代表已经发布。

版本变更后的 `npm test` 为 **1092/1092**，0 failed/cancelled/skipped；`npm run build`（含类型检查）、`npm run test:copy`、CodeGraph bootstrap 与严格 audit/export 通过。原始日志为 tests.log、build.log、copy.log、codegraph.log、knowledge-audit.log、knowledge-export.log。生产源码相对上述 develop 基线无改动。

Windows 受限模式 1385、最新桌面权限菜单到工具、人工审批与完整进程树仍由实机后续验收。macOS 检查和包目标声明不代替 Windows 实测。本轮不切换本机安装或重启 DSH；用户安装更新并正常重启后才加载新版本。
