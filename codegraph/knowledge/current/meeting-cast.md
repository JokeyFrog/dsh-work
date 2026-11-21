---
status: historical
updated: 2026-11-21
---
# 网页独立投屏与桌面投屏

> 已退役。会议室投屏功能已从工作台移除，下文仅作历史记录。

当前契约见[网页文件与投屏](../../../docs/browser-files-and-cast.md)，实现为[分发清单](../../../src/cast-portable-manifest.json)、[字节下载](../../../src/cast-portable.ts)、[Windows 启动器](../../../native/meeting-cast/)、[客户端](../../../src/client.js)，本轮边界见[验收](../../../docs/verification/2026-11-12-browser-files-cast.md)。适用于 amr-test-work 0.2.0 / DSH 0.2.2-rc.2。

- 网页端只下载 `AmrMeetingCast.exe`，不调用 DSH 主机的安装/启动接口。用户在自己的 Windows 10/11 x86/x64 电脑打开程序；DSH 在 Mac 上运行也可提供 Windows 下载。
- 独立 EXE 内置 2.3.0 原始 ZIP、Qt DLL、回环握手及进程管理，不依赖用户电脑安装 DSH、Node、Python 或启动后的在线取包。公司组件仍按历史 SHA256 校验；程序未做代码签名，Windows 运行及物理接收屏由用户验收。
- 优先提供随插件打包且摘要匹配的 EXE；缺少内置程序时读取宿主缓存或从清单固定的私有 Registry URL 获取，校验长度和 SHA256。在线下载使用既有 Git 凭据及受信任 CA，不把凭据交给网页或内置到程序。
- Go 启动器仅在本机 loopback 接受无浏览器 Origin 的原生连接，发送 getUserInfo/startHikWonderCast；本次组件及音频子进程归私有 Windows Job Object 管理，退出不影响 DSH 或其他已有程序。
- 桌面保留[原有安装与启动](../../../src/wondercast.ts)及[历史组件来源](../../../docs/verification/2026-11-06-cast-online.md)。原名含 multiplatform 的 ZIP 中 Mac 部分仍只是占位，没有新增 Mac、Windows ARM64 或 Linux 运行支持。
- 本轮完成交叉构建、真实组件解压与校验、合成 WebSocket 协议、浏览器下载及桌面流程回归；没有重启本机 DSH，没有声称物理大屏已验收。远程协助继续移除。

开发记录：[2026-11-12](../history/20261112-browser-files-cast.md)。
