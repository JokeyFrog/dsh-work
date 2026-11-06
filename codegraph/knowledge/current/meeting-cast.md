---
status: current
updated: 2026-11-06
---
# 会议投屏按需安装（0.2.0 / Windows）

来源：[实现与验收](../../../docs/verification/2026-11-06-cast-online.md)、[组件安装](../../../src/cast-package.ts)、[原生生命周期](../../../src/wondercast.ts)、[客户端](../../../src/client.js)。

- 会议室投屏位于 Work 原生“更多”。缺包只需点击“下载并投屏”，后台安装并直接启动；取消不修改状态。已有安装直接启动；不再要求选择系统或输入本地 ZIP 路径。
- 当前 Registry 包的主程序为 Windows x86，附 x86/x64 驱动工具。归档名含 multiplatform，但 Mac 目录只是 README 占位，不是真正的 App。当前 Windows x86/x64 提供下载，Mac/Windows ARM64/Linux 明确不可用；不能用官方完整 Mac 客户端介质证明投屏组件已提取或验证。
- 复用固定 GitLab 主机的本机已保存 Git 凭据，只在内存使用、禁止交互 askpass，不内置共享令牌、不改项目私有权限。HTTPS 使用受信任 CA，固定 URL、不重定向，流式限大小/超时、固定 SHA256，安全解压到用户数据目录 `components/wondercast/2.3.0-win32` 后原子发布，不写插件目录。
- WebSocket 使用标准库，真实路径 `/hiklinkWonderCastrelease`。启动/安装单飞，停止清理本次拥有的进程树，不按进程名停止桌面或官方客户端。
- 本轮真实 Registry 下载、校验、隔离安装、原生握手/打开指令及隔离浏览器流程通过；未验收物理接收屏。当前运行桌面仍使用旧后端，需要正常重新加载；真实用户目录保留未安装用于首次点击试用。全量回归仍有独立 Windows 失败，不能称全量 PASS。
- 远程协助已移除；分发白名单不含 ezDesk 或按需投屏目录。本地未清除的锁定文件不能因为 gitignore 而被打入新包。

开发记录：[2026-11-06](../history/20261106-cast-online.md)。
