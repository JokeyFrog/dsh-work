---
status: evidence
updated: 2026-11-17
---
# 项目悬浮卡与退出按钮验收

## 范围与原因

用户截图显示浅色页面的项目概览仍为深灰底，正文同时采用浅色主题的深色文字；侧栏退出登录仅有文字，缺少按钮边界。

基线为远端 develop 的 `c6b28d1cb3b7ee064b3a2d6ec77f9701f9486ad9`，任务分支 `codex/sidebar-theme-logout-20261117`。只读核对本机 DSH 0.2.2-rc.2 的 `app.asar`：`dsh-web-frontend/dist/assets/index-CSAdOBx6.css` 中 HoverCard 的实际背景为 `var(--dsw-alias-hovercard-bg)`，原插件与浏览器替身均误用 `--dsw-hovercard-bg`。因此旧替身未暴露真实宿主问题。

先修正替身为真实变量，再运行 `work_surface_browser.py --sidebar-appearance-only`，明确失败于 `light: project card surface must follow the host theme`；未修改插件时截图保留在 `.runtime/verification/sidebar-theme/before-light.png`。该故障由单一变量名错误解释，使用最小主题切换场景直接复现和修复。

插件局部背景变量改为实际名称，卡片结构、显示延时和原生定位保留。退出登录改用公开的 outline Button，增加主题细边框、中性悬停与聚焦样式；用户名可收缩，版本和退出文字保持完整。退出请求与错误恢复沿用原操作。

## 实际验证

| 检查 | 结果 |
| --- | --- |
| `pnpm test` | 1136/1136 通过，零失败及跳过 |
| `pnpm run build` | 通过，包含类型检查及客户端构建 |
| `work_surface_browser.py --base-url http://127.0.0.1:4337 --sidebar-appearance-only` | 通过：1920×1080，同一页面浅色、深色、返回浅色的卡面/标题/正文/边框，退出按钮边界、悬停、键盘焦点，用户名/版本排布及无横向溢出 |
| 同一浏览器入口的退出操作 | Enter 发起请求；在途禁用及 aria-busy；模拟失败后恢复；成功退出后显示登录入口 |
| `work_surface_browser.py --styles-only` | 未通过：设置页已有字号差异，六个按钮 13px/预期14px，两项标签12px/预期13px，两项输入13px/预期14px；与[已登记基线问题](2026-11-16-project-upgrade-ui.md#已有问题与边界)一致，相关 web 页面本轮没有变化 |

针对性浏览器使用仓库 `test:browser` 服务及 `FIXTURE_CONTROLLER=1` 的合成项目、账号和接口；退出不操作真实账号。全部截图使用共享 1920×1080 配置，明暗卡片与按钮截图已人工查看。页面无 JavaScript 错误。全站样式检查不记作通过。

CodeGraph 索引重建、严格文档引用审计、文档图导出及 `git diff --check` 通过。已登记的两条历史来源缺失保留原状态，不影响本次宿主 CSS 原文与源码核对。

## 证据与生效边界

原始构建、1136 项测试、失败复现、浏览器日志和只读宿主 CSS 位于忽略目录 `.runtime/verification/sidebar-theme/`；定向检查的三种主题截图、焦点截图及 `sidebar-appearance-results.json` 位于 `.runtime/verification/work-surface/`。

本轮完成源码修复与本地隔离浏览器验收；未发布新 Release、更新安装目录或重载本机 DSH，真实运行版本继续以[环境记录](../environments/local-dsh.md)为准。
