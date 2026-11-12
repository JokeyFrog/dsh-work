---
status: evidence
updated: 2026-11-12
---
# 网页目录、文件与独立 Windows 投屏验收

任务来源为用户本轮两次指令：完成网页目录一致/留白、浏览器文件操作及独立投屏程序，允许 DSH 认证中转，Windows 实机由用户自行验证。基线 develop / 1e629894329c0f618ff73e03e53a8636ed078dfc，任务分支 codex/browser-workspace-files-cast-20261112。契约为[网页文件与投屏](../browser-files-and-cast.md)。

## 实现与自动验证

| 检查 | 实际结果与范围 |
|---|---|
| npm test | 783/783 通过，0 跳过；含原始字节、安全文件名、账号隔离/中途切换、远程准入和请求标识回归。日志 `.runtime/merged-tests.log`。 |
| npm run build | 通过，含 TypeScript 类型检查与 Host/客户端/页面构建；本机包含匹配 EXE 时带入 dist。日志 `.runtime/merged-build.log`。 |
| 当前安装 DSH / SDK 0.2.2-rc.2 | 主控、通道、图片、插件四项契约通过；通道契约实际运行 Cordis 插件生命周期和独立 HTTP 服务，使用合成 owner/guest Peer 校验 401/403/200，没有真实登录、模型或外部发信。日志 `.runtime/sdk-*.log`。 |
| Go 1.27.4 | go test -race、Windows/386 go vet 通过；真实原始组件 ZIP 摘要/解压检查、PE 及 DLL 完整性、协议消息、浏览器 Origin 拒绝、连接单飞和关闭通过。平台进程管理只交叉编译，未在 Windows 实际运行。 |
| 原始 EXE 字节接口 | 生产 createHandler 通过独立回环 HTTP 服务返回 46,774,272 字节，和构建文件逐字节/SHA256 相同；缺客户端标记拒绝，未调用宿主启动方法。日志 `.runtime/cast-portable-v2.log`。 |
| 真实 Chromium，1920×1080 | 新目录名称跟随原生快照、名称起点和宽度、消息与云文档浏览器下载及原始字节、云文档浏览器 File 上传通过；模拟 Mac Host 也能下载 Windows 程序，未发出 Host cast 写请求。日志 `.runtime/browser-files-browser-v3.log`。 |
| 桌面投屏及侧栏回归 | cast-only 7 组流程、sidebar-init-only 6 项通过，0 页面错误；前者拦截所有安装/启动接口，不会安装或运行真实投屏。日志 `.runtime/desktop-cast-browser.log`、`.runtime/sidebar-browser.log`。 |

浏览器服务仅使用仓库 test:browser 隔离数据，宿主组件为契约替身，不能代替真实 DSH 全部视觉验收。新流程截图位于 `.runtime/verification/browser-files/`，已目视复核目录、投屏弹窗、消息下载；生产页面与客户端代码参与实际渲染。补充使用 dsh.test 的普通 HTTP 页面（真实 isSecureContext=false、crypto.randomUUID 不存在），目录、投屏下载、消息下载、消息附件发送、云文档下载及上传六组流程全部通过，0 页面错误；消息发送及云上传由隔离后台核对原始字节/文件大小。日志 `.runtime/browser-files-http-v3.log`。

## Windows 制品

文件为 `.runtime/artifacts/AmrMeetingCast.exe`，版本 `1.0.0-20261112.2`，46,774,272 字节；SHA256 为 `e3922cc97e0de38e2eb43148c7cf5eb3ee223c483e268525dd13c07be0041fdf`。PE32/x86、GUI 子系统，内嵌原始投屏 ZIP；构建清单为 `.runtime/artifacts/meeting-cast.json`。原始组件 SHA256 `b505e1d6cf35638eb7ce277b9450f397ac03141e472184852d3a84077e2be76f`，未修改原始公司程序。

公司认证二进制从已有安装/原始下载档案补齐到本任务忽略目录，macOS 和 Windows SHA256 均与 vendor/PROVENANCE.md 一致。二进制未纳入 Git；程序凭据未写入分发物。完整程序已通过专用 Release 上传器发布至[私有 Release](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/1.0.0-20261112.2)，并从源码清单的数字项目 ID URL 实际回读，字节数及 SHA256 与构建文件一致。先前通用 API 上传连接中断的请求不计为成功；当前 Release EXE、校验文件和许可证已核对。

本机 Node 默认信任链无法验证公司 GitLab CA；原始 ZIP 使用已有 glab 客户端取得后按历史固定摘要校验。该客户端原有 skip_tls_verify=true 未修改，所以其文件传输不作为 TLS 信任链验收。插件运行时代码继续严格校验证书；随包 EXE 字节交付不需要再请求 Registry。没有全局安装 CA、关闭产品 TLS 校验或内置凭据。

## 未执行与交付边界

- Windows 10/11 上双击 EXE、无 DSH/Node/Python 场景、真实 Job Object/音频子进程、物理大屏发现及音视频投送，留给用户自行验证；程序未做代码签名。
- 没有重启/重载本机 DSH，没有修改现有账号、模型、项目、Bot 或会话；没有生产文件上传或对外消息实发。生产代理/隧道的具体配置未冒充已验收。
- 用户提到的“大段空白”未取得其现场截图复现；已修正名称行及嵌入容器布局并做浏览器几何断言，不宣称所有原生私有布局都已实机复现。

实现提交 1602c49；已将远端 develop 的 3e6d2ea 整合为 fc9bb7f 并推送任务分支。[MR !48](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/48) 的源/目标为 codex/browser-workspace-files-cast-20261112 → develop。整合后 783 项测试、构建、主控和通道 SDK 契约再次通过；图片和插件契约覆盖的路径未在整合中变化，沿用有效结果。代码图 bootstrap、文档严格审计与导出通过，0 本地引用缺口。远端最终合入状态以该 MR 记录为准；本机本轮代码未重载。
