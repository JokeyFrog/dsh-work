---
status: evidence
updated: 2026-11-16
---
# 新增项目与插件升级界面验收

任务分支 `codex/dsh-project-upgrade-ui-20261116`，起点为远端 develop 的 `eb95cbf00c43032e006fb75c7cb2685638918a5b`；交付前整合最新 develop `a139cb3dd1e30fa0392a8363d0b38a173db484ed`，实现提交 `6c6fbe3`，保留同时合入的发布上传限速改动。包版本保持 0.3.2。本轮修改源码，未发布新包或重载真实 DSH。

## 行为与实现

- 新增项目原先调用 `showPage("projects", true)`，会替换主 iframe 并在项目列表上打开配置。现由宿主独立 dialog 承载配置 iframe，复用 ProjectBinding，保留当前消息、项目内容和原生对话。删除旧 projects 列表视图。
- 弹窗按内容自然高度调整，限制视口溢出；取消、关闭和 Escape 恢复触发控件焦点。创建成功后刷新导航、核验项目与来源存活，再转入新项目设置。
- 升级入口从至少 32px 收紧到 26px；无新版本时显示当前运行版本，有更新时显示下载图标及“新版本”。下载或安装为“更新中”，完成后为“待重启”。
- 更新窗口增加状态图标、版本对照、下载百分比及校验安装的不定进度，操作区分隔并显式设置 1px 主题边框；确认与重试兼容明暗主题。
- 新增配置 iframe 的三类消息均验证同源及当前窗口来源，创建完成还校验目录中的项目。事件定义见[设计](../design.md#新增项目弹窗2026-11-16)。

## 执行结果

系统 Node.js v24.15.0、pnpm 11.25.0，使用仓库配置的隔离浏览器服务，CSS 视口统一 1920×1080。

| 检查 | 结果 |
| --- | --- |
| `pnpm build` | 通过，包含类型检查、宿主及页面构建 |
| `pnpm test` | 初轮 1093 项、整合最新 develop 后 1102 项通过，包含当前 iframe 来源、未知项目拒绝和创建完成导航回归 |
| `pnpm run test:copy` | 通过 |
| `work_surface_browser.py --project-dialog-only` | 通过：消息 iframe 保留、原生对话保留、无项目列表、取消与焦点恢复、云端选择及 Escape |
| `work_surface_browser.py --project-harness-only` | 通过：模型兼容性、配置保存及侧栏实际创建 Codex 项目 |
| `work_surface_browser.py --plugin-updates-only` | 通过：darwin/win32 标识、默认版本、26px 高、用户名排布、键盘、下载和安装、失败重试、确认边框、深色主题与重启提示；四次模拟安装 |
| `work_surface_browser.py --styles-only` | 失败，已在未修改基线上复现相同设置页字号差异，见下文 |
| CodeGraph bootstrap、`audit --strict-all`、export | 通过，无阻断引用；文档图同步导出 |

原行为回归先在原始构建执行：默认版本入口缺失、宿主层独立新增项目弹窗不存在，两个针对性检查均失败；修改后相同入口通过。新增项目截图核实消息背景未切换，完成截图核实确认按钮有实际边框。

原始日志在忽略目录 `.runtime/`：`baseline-project-ui.log`、`baseline-update-ui.log`、`build.log`、`tests.log`、`copy.log`、`client-tests.log`、`project-ui.log`、`project-harness-ui.log`、`update-ui.log`、`styles-ui.log`、`baseline-styles-ui.log`。整合后证据为 `integrated-build.log`、`integrated-tests.log`、`integrated-copy.log`、`integrated-project-harness-ui.log`；知识检查见 `codegraph-bootstrap.log`、`knowledge-audit.log`、`knowledge-export.log`。结果与截图位于 `.runtime/verification/work-surface/`，包括 `project-dialog-results.json`、`project-harness-results.json`、`plugin-update-results.json`、`project-dialog-messages.png`、`project-dialog-native.png`、`plugin-version-darwin.png`、`plugin-update-progress-darwin.png`、`plugin-update-ready-darwin.png`、`plugin-update-ready-dark-darwin.png` 及 win32 对应截图。

## 已有问题与边界

完整样式检查在当前分支与独立的 `eb95cbf` 基线均停在设置页：六个按钮实测 13px / 预期 14px，两项标签实测 12px / 预期 13px，两项输入实测 13px / 预期 14px。两轮失败对象和数值一致，公共页面主题样式未在本轮修改。该已有问题保留，不能宣称完整样式回归通过。

两种平台标识均为同一台 macOS 的隔离 Chromium 验证，不代表 Windows 实机。真实 DSH 重载、GitLab 新版本发布及实际升级安装尚未执行；已发布 0.3.2 的稳定包不包含本次源码变更。
