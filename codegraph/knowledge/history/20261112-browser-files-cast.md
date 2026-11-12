---
status: historical
updated: 2026-11-12
---
# 网页目录、文件与独立投屏

用户先要求评估网页目录不一致/留白、文件操作跑在 DSH 主机及网页投屏的修改风险，随后明确授权全部实现，并确认允许 DSH 认证及中转，Windows 由其自行验证。实现起点为 develop 的 1e629894329c0f618ff73e03e53a8636ed078dfc，任务分支 codex/browser-workspace-files-cast-20261112；实现提交 1602c49，整合远端 develop 的 3e6d2ea 后为 fc9bb7f，已推送；[MR !48](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/48) 目标 develop，最终合入状态见验收记录。

Work 本地项目显示名/顺序从原生 workspace 快照投影，图标/名称列固定，子会话使用原生语义工具栏标记和限定缩进。原生查看偏好、业务项目、Bot 和历史不迁移。文件新增原始字节读取，保留缓存与读图语义；父客户端验证 iframe 后调用原生 fileActions，网页选择/保存发生于用户电脑。普通局域网 HTTP 补齐 UUID v4 请求标识。

独立 Windows x86 GUI EXE 由 Go 交叉编译，内嵌摘要固定的 2.3.0 原始 ZIP、Qt 依赖及回环握手，不需要用户电脑安装 DSH/Node/Python。Windows Job Object 限定本次进程树。网页不启动 Host 上的投屏；桌面原流程保留。程序与插件分发包均在忽略目录构建，不将公司二进制提交 Git。

原生 Connection.admit 为插件静态资源和 API 提供 Host/Origin、浏览器身份及 owner Peer 准入；独立预览保留回环限制。新文件接口重验账号并提供安全文件名，不接受任意本地路径或下载 URL，不暴露服务凭据。

当前接口与测试入口见[契约](../../../docs/browser-files-and-cast.md)，实际证据、制品摘要及尚未执行的 Windows/物理大屏验证见[验收](../../../docs/verification/2026-11-12-browser-files-cast.md)。本轮不重启本机 DSH，不修改账号、模型或会话，不向真实联系人发送消息。
