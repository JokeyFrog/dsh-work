---
status: current
updated: 2026-11-21
---
# 网页目录、文件与独立投屏

适用于 amr-test-work 0.2.0 / DSH 0.2.2-rc.2。用户已确认允许 DSH 认证及中转文件，最终文件选择/保存和投屏运行应发生在网页用户电脑；Windows 运行由用户自行验证。

## 目录

Work 项目目录从原生 useWorkspaces 快照读取已打开本地目标的当前标题及顺序，保持原有项目 ID、业务登记、Bot、历史和云项目。组件共用同一份网页/桌面代码；名称行使用固定图标列及左对齐文字，子会话独立限定缩进。各端原生分组/展开等查看偏好不做全局覆盖。

## 文件接口与保存

安装宿主通过 `ctx.connection.admit` 复用原生 Host/Origin、浏览器身份和 owner Peer 准入，静态页面与 API 均经过检查。API 仍要求 `X-Hikwork-Client: 1`。独立预览没有原生身份服务，继续限制回环/Host/同源。

| 接口 | 内容与边界 |
|---|---|
| GET files/content?key=… | 要求 OA 登录，只接受当前账号已登记的附件 key。复用内部下载缓存，返回原始字节、Content-Length、UTF-8 Content-Disposition 附件名；Content-Type 按实际返回文件名通过 mime 4.1.0 解析，未知类型保留 application/octet-stream。100 MB 上限，完成前重验账号。既有 files/download 和 files/preview 保留内部缓存/读图语义。 |
| POST messages/send-file | 接受当前账号的私聊、群聊和文件传输助手。浏览器选择、粘贴或拖入的 File 作为原始请求体。附件按顺序确认送达，未确认时保留待核对项。 |
| POST files/upload?folder=…&name=… | 从浏览器选择文件，官方 CLI 使用按账号的临时副本上传，完成后删除临时副本。 |

嵌入 Work 页面通过 `amr-test-work/download-file` 请求父客户端保存，只传 request id、附件 key 和建议名称。父客户端验证同源、当前 Work iframe 身份和请求长度，按 key 读取固定接口，使用原生 `ctx.fileActions.save`；普通浏览器走其浏览器下载分支，桌面走当前窗口的原生保存。父端返回 `amr-test-work/download-result`，包含同一 id、requested/saved/cancelled 和 canReveal 或错误。独立预览采用浏览器 Blob 下载。浏览器 requested 不等于已写入某个路径；界面不再调用宿主 files/open。

文件动作通过 `ctx.inject(["remote","remote.session"], child => …)` 在原生依赖就绪后注册。只有原生桌面窗口真实保存成功并返回本机路径，父端才按当前账号及附件 key 保存内存回执并返回 canReveal=true；实际路径不传给 iframe。`amr-test-work/reveal-file` 仅接受 id 和附件 key，沿用同源、当前 iframe 和单请求去重校验，使用已保存回执调用注入 child 中的 `remote.session.openWorkspacePath({path,action:"reveal"})`，返回同 id 的 `amr-test-work/reveal-result`（status=revealed 或 error）。iframe 提供的任意路径不参与调用，账号切换清除旧回执，普通浏览器不显示打开文件夹入口。

桌面真实保存完成后，文件名成为可用鼠标、Enter/Space 操作的紧凑文字按钮，使用系统默认应用打开已保存文件；`amr-test-work/open-file` 同样只接受 id 和附件 key，复用当前账号、本次客户端保存回执及 iframe 校验，调用 `remote.session.openWorkspacePath({path,action:"open"})`。返回同 id 的 `amr-test-work/open-result`（status=opened 或 error），不会重新下载，也不打开后台缓存。普通浏览器、下载前和取消首次保存时，文件名保持文字。打开/定位期间禁用同卡片文件操作；失败后保留回执并恢复重试。回执限当前客户端生命周期，重载后需重新保存。实现及验证见[文件名打开验收](verification/2026-11-17-message-open-downloaded-file.md)。

文件卡片的下载和打开所在文件夹复用 28px 图标按钮，16px 图标，保留可访问名称、悬停提示、忙碌禁用及失败恢复。下载状态通过读屏状态区宣布，不另占一排文字。PDF 后缀丢失的复现、安装 SDK 和浏览器证据见[下载修复验收](verification/2026-11-17-message-file-download.md)。

普通局域网 HTTP 页面没有 crypto.randomUUID 时，使用 getRandomValues 生成符合 UUID v4 格式的请求标识，文件选择、发送及项目表单与下载桥接使用同一实现；不使用弱随机数或改动已有幂等语义。其 HTTP 可用性依据 [MDN getRandomValues](https://developer.mozilla.org/en-US/docs/Web/API/Crypto/getRandomValues)，真实浏览器验收使用非 localhost 的 HTTP 主机别名。

## 独立 Windows 投屏

> 已退役（2026-11-21）：会议室投屏功能已从工作台移除，下文仅作历史记录。

| 接口 | 内容与边界 |
|---|---|
| GET cast/portable-status | available、version、fileName、bytes、platform、architectures，仅说明 Windows 分发程序，与 DSH 主机平台无关。 |
| GET cast/portable-download | 只提供清单固定的 EXE。优先验证插件内制品或宿主缓存，再从固定私有 GitHub Release 下载并校验 SHA256。不执行程序。 |

网页端依据当前窗口是否有 `window.dshDesktop.fileActions` 分流，不使用服务器 process.platform 判断下载者的系统；保留桌面 cast/status、cast/start、cast/download-online。网页所有投屏操作都是 GET 读取，下载后由用户明确打开。

程序源码位于 [native/meeting-cast](../native/meeting-cast/)。单个 x86 GUI EXE 内嵌 2.3.0 原始组件 ZIP，SHA256 固定为 `b505e1d6cf35638eb7ce277b9450f397ac03141e472184852d3a84077e2be76f`；包括 Qt DLL 和平台插件，无 DSH、Node、Python 或后续下载依赖。运行时在当前用户缓存目录建立本次独立目录，校验/解压后建立仅回环的 WebSocket，发送 getUserInfo、startHikWonderCast；拒绝浏览器 Origin、非回环和第二连接。Windows Job Object 只管理本次进程及其音频子进程，退出清理本次目录。错误窗口提供本地诊断日志路径。仅以当前 Windows 账户显示名初始化，不包含 OA 密码、令牌或 GitLab 凭据。

### 构建和分发

需要 Go 1.26+，使用 [Go 官方跨平台构建](https://go.dev/wiki/WindowsCrossCompiling)，依赖固定在 go.mod/go.sum；原始公司 ZIP 不纳入 Git。

```sh
# 可用 CAST_PAYLOAD 指定已有的原始 ZIP；否则使用既有受信任 HTTPS 下载。
# CAST_GO 可指定 Go 可执行文件。
pnpm run build:cast -- --write-manifest
pnpm run build
```

构建产生 `.runtime/artifacts/AmrMeetingCast.exe` 及摘要清单；`--write-manifest` 显式更新源码发布清单。构建器检查 PE32、内嵌原始包及 SHA256。普通插件 build 在本机存在匹配制品时将其带入 dist，网页可直接下载。没有内置制品时，DSH 主机按固定清单访问 [JokeyFrog/dsh-work](https://github.com/JokeyFrog/dsh-work) 的 `meeting-cast-v<版本>` release asset；旧版桌面组件及 `build:cast` 原始 ZIP 同样使用本仓 `v2.3.0-cast` 的固定资产。要求仓库已有相符资产及主机读取权限，缺失时提示错误，不回退旧地址。投屏资产另走授权分发，使用新标签、不覆盖已发布版本。程序未做代码签名。

### Windows 验证

1. 更新并正常重载插件后，从网页“更多 → 会议室投屏”下载程序，确认下载出现在浏览器所在电脑。
2. 在 Windows 10/11 x86/x64 上打开 EXE，确认不依赖本机 DSH、Node 或 Python，可打开投屏窗口并连接会议室物理大屏；关闭后检查本次投屏进程退出。
3. 验证网页消息附件和云文档下载保存到本机；上传选择本机文件，DSH 主机不弹文件打开或投屏窗口。后台认证、缓存和临时中转允许保留。

本机执行证据与未验证边界见[验收记录](verification/2026-11-12-browser-files-cast.md)。
