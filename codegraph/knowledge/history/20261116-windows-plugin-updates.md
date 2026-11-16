---
status: historical
updated: 2026-11-16
---
# Windows 识别统一与 GitLab 更新发布

用户要求补齐 Windows Codex 安装识别、统一插件平台判断，并仿照 DSH 在用户名右侧显示更新入口；同时提供开发环境发布能力。用户明确 Windows 实机由其后续验证。

从 origin/develop 的 5069fd8948d2cf70c25a02caa1a5e4c98611dafe 建立 codex/windows-plugin-updates-20261116。0.3.0 将平台能力与实际可执行入口分开复用，Windows npm/pnpm shim 作为数据解析，官方脚本由 Node 启动。客户端布局读取宿主标识，投屏和平台 SSO 仍遵循各组件真实支持范围。

更新采用 workbench-v 稳定 Release 和 Generic Package，清单绑定源码提交与 ZIP 摘要；完整包在隔离目录验证后切换当前插件安装，保留旧目录与配置备份，并提示重启。用户点击即执行更新，不额外增加批准步骤。开发发布脚本先复核干净源码和制品，再上传并回读，最后创建指向确切提交的 Release；项目专属发布入口通过拆分原共享技能目录链接接入，公共技能仍全部引用 Home。

977 项、构建、文案、实际 CLI/driver、六 SDK、1920×1080 两种平台标识的更新交互通过。SDK 契约发现并补齐实际 Cordis profileContext 注入，测试包同步正式目录布局。完整证据与边界见[验证记录](../../../docs/verification/2026-11-16-windows-plugin-updates.md)，当前事实见[安装与更新](../current/plugin-updates.md)。本轮不宣称 Windows 实机、正式 GitLab 发布或真实 DSH 重载通过。

发布器补齐既有 Windows 投屏分发文件，真实下载与固定清单校验通过，并明确 Release JSON 内容类型。干净源码实际生成完整四目标包并经真实更新服务安装到临时 profile，保留数据与无关配置。真实 GitLab HTTPS 检查暴露当前 Mac 缺少公司根 CA；用户随后明确允许忽略公司 GitLab 证书校验，范围限定固定 HTTPS 主机与项目 API，随包提供可恢复严格校验的配置。真实版本检测与原始文件下载通过，正式 Release 包的远端安装仍待发布后取证。

合入前同步远端 04c9f98 的对话 CLI 与手选模型改动，解决共用文档和浏览器入口冲突；客户端统一入口同时导出原生投影、对话 CLI 和平台能力，合并版 977 项与实际 driver 验证通过。更新与对话 CLI 两个浏览器入口均通过；对话 CLI 测试改为明确匹配读取及保存路径，避免保存请求落入通用 fixture。
