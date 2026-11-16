---
status: evidence
updated: 2026-11-16
---
# 工作台 0.3.2 发布

**最终结果：2026-11-16 19:22（Asia/Shanghai），[0.3.2](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/workbench-v0.3.2) 已成功发布。** 按用户要求限速 8000 kbit/s 上传原始制品，ZIP/清单回读、Release/标签源码和真实更新发现均通过。首次中断记录保留于下文，最终回执见文末。

## 来源与范围

用户明确要求发布 GitLab 新版本。从实际查询的远端 develop `35b2c03466150bcb1324e2037576ca38cc9b5558` 建立 `codex/release-workbench-0.3.2-20261116`。发布前稳定版为 0.3.1（源 `9f34aa9ebaf11388e4e07ec28f5ee5af6c41d705`），本轮同步 package.json、package-lock.json 为 0.3.2，保留其后已合入的完整源码。

版本内容包括：

- Codex 原生会话权限服务访问、每回合权限映射、审批回答范围与取消处理、有界进程退出；见[完整性评审](2026-11-16-codex-permission-audit.md)。
- Windows 路径、原子文件替换及相关全量门禁修复；见[Windows 续修](2026-11-16-windows-full-suite.md)。
- 项目默认模型与已有原生对话隔离、HikBot 对话指令、推荐覆盖及草稿保留；按各自当前契约及原始验证记录核对。

本轮发布包含运行依赖、Mac arm64/x64 通用登录组件和 Windows 投屏程序的完整 ZIP、校验清单与 `workbench-v0.3.2` GitLab Release。源码版本先通过检查并合入 develop，再由干净提交执行现有 release:prepare/release:publish。认证使用现有 glab 管理方式，记录不保存凭据。

## 验证与发布状态

原始结果保存在本次工作区忽略目录 `.runtime/release-032/` 和 `.runtime/plugin-releases/0.3.2/`。以下记录准备与首次上传中断，最终成功回执在文末独立保留。

版本变更后的 `npm test` 为 **1092/1092**，0 failed/cancelled/skipped；`npm run build`（含类型检查）、`npm run test:copy`、CodeGraph bootstrap 与严格 audit/export 通过。原始日志为 tests.log、build.log、copy.log、codegraph.log、knowledge-audit.log、knowledge-export.log。生产源码相对上述 develop 基线无改动。

Windows 受限模式 1385、最新桌面权限菜单到工具、人工审批与完整进程树仍由实机后续验收。macOS 检查和包目标声明不代替 Windows 实测。本轮不切换本机安装或重启 DSH；用户安装更新并正常重启后才加载新版本。

## 实际结果：包已完成，上传中断，未发布

本节为首次上传中断时的历史结果，后续已按下方最终回执完成发布。

[MR !118](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/118) 已合入 develop。版本提交 `7436a94665cbe869c34d9cc48da9e20924c00602`，合并及包源码提交 **`4867c5b5e5b6f7987ea3c8153285fae2da8e8f92`**。在该干净提交执行 `npm run release:prepare` 成功，脚本再次完成测试、构建和文案检查。

- ZIP：`dsh-amr-test-work-0.3.2.zip`，**58,311,770 字节**，9,473 项，解压大小 111,726,356 字节。
- SHA256：`77e4eba414d499c72321e794d24cbf71b28aff98bd120b911cd8d677f3f3eb65`。
- 清单声明：win32-x64、win32-arm64、darwin-arm64、darwin-x64。
- 真实更新器使用本次完整 ZIP 在隔离 profile 安装通过，含生产依赖真实导入、包/清单/源码一致、原模型配置与合成业务数据保留；Mac 登录组件 `x86_64 arm64`，Windows 投屏程序摘要及随包验收入口 `--help` 通过。Windows 实机未执行。

`npm run release:publish` 在第一个 ZIP 的 Generic Package PUT 上传请求上发生 **network read timeout**，退出 1；保留 `.runtime/release-032/publish.log`，本次停止发布，未重复上传。随后只读查询确认：`workbench-v0.3.2` Release 为 404；版本 0.3.2 的 Generic Package 列表为空；本地 `published.json` 不存在。**0.3.2 尚未发布，最新稳定 Release 仍为 0.3.1。**

完整制品在 `.runtime/plugin-releases/0.3.2/`；原始检查为 `.runtime/release-032/prepare.log`、`package-check-final.log`、`package-check.json`、`interrupted-state.json`。首次临时包检查脚本的相对导入路径错误已修正，失败日志 package-check.log 保留，不计为包验证结果。

后续从同一固定提交和相同 ZIP 恢复发布，先查询同名 Release/包并确认字节一致；不重新生成不同内容覆盖 0.3.2。待上传及远端回读全部成功后才创建 Release。本轮版本与记录变更可回滚，没有切换运行中的 DSH。

## 限速恢复与最终发布

用户要求继续上传 0.3.2 并尝试 8000 kbit/s 限速。重试前重新查询同名 Release/Package 均不存在，校验原始 ZIP 的大小及 SHA256、确认固定源提交仍包含于远端 develop，没有重新构建或改变包内字节。

限速采用 **1,000,000 字节/秒 = 8000 kbit/s**。沿用现有 Git 凭据管理方式，认证仅在内存中取得并经标准输入传递，不写入参数或日志；只访问固定公司 GitLab 项目 9123。该次授权下先以限速客户端上传两个固定文件，再由原发布脚本对已上传的同字节制品复核、创建 Release。

| 文件 | 上传结果 | 完整回读 |
| --- | --- | --- |
| dsh-amr-test-work-0.3.2.zip | HTTP 201，58,311,770 字节；59.136 秒，平均 986,056 字节/秒，约 7888 kbit/s | 逐字节相同，SHA256 `77e4eba414d499c72321e794d24cbf71b28aff98bd120b911cd8d677f3f3eb65` |
| dsh-amr-test-work-manifest.json | HTTP 201，362 字节 | 逐字节相同，SHA256 `394d79ab6351bd84ce6bd0ab539a278b629f936dfc3f350a929949f79d71b671` |

随后切回干净的固定源提交 **`4867c5b5e5b6f7987ea3c8153285fae2da8e8f92`** 执行 `npm run release:publish`。脚本复核两个远端文件相同，没有重复上传，返回 `published` 并落盘 `.runtime/plugin-releases/0.3.2/published.json`。

- GitLab Release：[workbench-v0.3.2](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/workbench-v0.3.2)，发布时间 `2026-11-16T19:22:14.511+08:00`。
- Release commit、远端 tag 解引用结果、清单 commit 和 ZIP 内 release.json 均为上述固定提交；远端 develop 包含该提交。
- Release 附带完整 ZIP 和校验清单两项下载链接，说明已包含主要修复、实际验证和 Windows 未验边界。
- 使用真实 GitLab 网络与既有更新器，隔离模拟已安装 0.3.1，实际发现 **0.3.2 / available**；未修改真实安装链接或重启 DSH。

原始回执：`.runtime/release-032/retry-preflight.json`、`limited-upload.json`、`limited-upload.log`、`publish-retry.log`、`release-verified.json`、`remote-check.json`。首次中断现场继续保留；用户级凭据、业务数据和桌面运行状态没有参与本次发布。
