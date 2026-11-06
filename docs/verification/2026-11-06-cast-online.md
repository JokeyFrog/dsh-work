---
status: evidence
updated: 2026-11-06
---
# 会议投屏在线安装与本机试用准备

## 授权、目标和结论

用户要求采用 GitLab Generic Package Registry / Release 在线下载投屏组件，移除本机已安装的组件，留给本人点击验收；之前明确移除远程协助。目标为当前 Windows x64 桌面、公司项目 `chenzhijie5/amr-test-work`（项目 9123）、开发分支 `develop`。不改项目可见性，不创建或内置共享令牌，不关 TLS，不停止 DSH，不接收消息或派发 worker。

本轮结论 **PARTIAL PASS**：真实 HTTPS 下载、包校验、隔离安装、原生启动/握手/发送打开指令以及隔离 UI 流程通过；当前运行宿主仍是旧后端，需要正常重启或由用户重新加载插件才能使用新接口；没有物理接收屏验收，macOS 二进制未补齐，全量测试有 Windows 失败。

本机投屏运行目录和插件 vendor 旧投屏目录均保留为不存在。实际下载/启动验证仅使用 Git 忽略的隔离目录，结束后删除该目录和自身进程树；未卸载官方 HikLink，也未删除 DSH 配置、账号、会话或历史。

## 事实更正与包来源

前序答复声称已提取 macOS App、完成双平台打包，这是错误的。现有 GitLab 归档的 `darwin/HikWonderCast.app/` 只有 65 字节 README 占位，不能启动 Mac 投屏。当前实现仅对 Windows x86/x64 提供下载；Mac、Windows ARM64、Linux 明确不可用，不提供误导性下载按钮。

| 证据 | 实际值 |
|---|---|
| 原始用户提供的 integration-kit ZIP | 67,781,242 字节；SHA256 `a4df6b42805c9b710ed72bce313f722f0bf1bc779c5ff8b266b630b7e43b044f` |
| 已有 Registry 包 | `wondercast-kit/2.3.0/wondercast-multiplatform-kit.zip`；39,393,935 字节 |
| 本地、Registry 元数据、实际下载三方一致的 SHA256 | `b505e1d6cf35638eb7ce277b9450f397ac03141e472184852d3a84077e2be76f` |
| Windows 有效载荷 | 131 文件，展开 84,191,159 字节；与原始包对应文件逐 SHA256 相同 |
| 主程序 | x86 PE32 (`0x014c`)，不是原生 x64；附带 x86/x64 驱动工具 |
| 主程序 SHA256 | `d73b527001584899bb626019290ba5184f15223621f4d7de274751cbb276ec27` |

下载链接：[Generic Package](https://iris.hikvision.com.cn/api/v4/projects/9123/packages/generic/wondercast-kit/2.3.0/wondercast-multiplatform-kit.zip)。[现有 Release](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/releases/v2.3.0-cast) 的平台描述已纠正，保留原标签、归档、文件名和私有权限，不将重命名视作双平台支持。

官方 [HikLink 下载页](https://moa.hikvision.com.cn/abouthiklink/) 指向 [Mac 完整客户端介质](https://moa.hikvision.com.cn/download/electron/HikLink_Mac_Setup.dmg)。已只读下载核实 SHA256 `ddebfc931051ed69fd984f524db3a4f6e91b926e48b7a51b6c2197999cd340e0`，188,488,580 字节；Windows 现有 tar 不支持其 APFS 镜像，尚未可靠提取/核实投屏 App、架构、签名或权限。完整客户端介质不等于已获得可发布的 Mac 投屏组件。

## 实现及风险边界

- 原生“更多 → 会议室投屏”先读状态；已有组件直接启动，缺包仅显示“下载并投屏”和取消。
- 安装与启动由同一后台请求完成，成功自动关闭弹窗；无路径输入、系统选择或成功确认。取消不写入、不跳页；加载时防重复，错误可显式重试。读请求允许一次连接重试，写请求不自动重发，网络响应丢失提示结果待核对。
- 后端固定 GitLab HTTPS URL，不接受客户端 URL/本地路径。不跟随重定向，不跨域传凭据。复用本机 Git 凭据管理器内已保存的该主机凭据，仅在内存使用；屏蔽 terminal、GCM、Git/SSH askpass 交互；找不到凭据/无权限时明确报错，不内置 PAT、不改变仓库可见性。
- 使用系统受信任 CA 和 Node 默认 CA，强制 `rejectUnauthorized:true`，不采用前序脚本的 TLS 绕过。
- 流式下载，80 MiB 上限、180 秒总期限、30 秒连接空闲超时，固定 SHA256；未通过验证不会解压安装。
- 使用标准 `yauzl` 校验路径、类型、重复大小写路径、加密、符号链接、设备条目、文件数和展开大小；仅提取 Windows 子树。核对 PE 和 Qt 平台插件等依赖，暂存后原子发布到用户数据目录 `components/wondercast/2.3.0-win32`。恢复失败保留旧组件恢复副本，不在插件只读目录写入。
- 用标准 `ws` 替代手写 WebSocket。真实组件路径是 `/hiklinkWonderCastrelease`，非根路径；仅接收 loopback、无浏览器 Origin 的单客户端，消息上限 64 KiB。10 秒超时、早退、错误、停止均释放连接；拒绝未升级 HTTP 连接遗留。
- Windows 组件会启动音频辅助工具，停止时按本次拥有的活进程 PID 清理其进程树，不按进程名结束 DSH 或官方客户端。用户系统安全确认不被绕过。
- 打包白名单仅包含既有 HikLink CLI 与来源说明，不把残留的 ezDesk 文件或按需安装的投屏组件带回 npm 归档。

## 本地验证

### 聚焦回归与界面

- `pnpm exec tsc --noEmit`：通过。
- `node --import tsx --test tests/cast.test.ts tests/cast-client.test.mjs tests/client.test.mjs`：45/45 通过（后端 19、投屏客户端 12、原生客户端 14）。不依赖本机安装目录。
- `pnpm build`：通过，宿主、客户端和 iframe 资产全部重建。
- `node --check src/client.js`、`python -m py_compile tests/work_surface_browser.py`、`git diff --check`：通过。
- 既有浏览器入口 `tests/work_surface_browser.py --cast-only`：7 组流程通过，1920×1080，页面错误和原生提示框均为空。覆盖取消/Escape/焦点/页面保留、下载单飞与自动启动、加载防重复、错误重试、已有安装、结构化 422、Mac 不可用；浅色/深色等 5 张截图已目视。接口在 Playwright 路由拦截，绝不安装真实用户目录。

浏览器命令（临时 fixture 已停止，不是替代 DSH 服务）：

```powershell
$env:FIXTURE_PORT='4357'
python .agents/skills/webapp-testing/scripts/with_server.py --server "pnpm run test:browser" --port 4357 --timeout 45 -- python tests/work_surface_browser.py --base-url http://127.0.0.1:4357 --cast-only
```

临时证据位于 `.runtime/verification/cast-client/`。旧常驻 fixture 启动时的 shell bundle 缺当前 primitive，已调查该环境错误；改用重新编译的隔离 fixture 验证，不修改既有服务。

### 真实下载与原生组件

`node --import tsx .runtime/cast-online-smoke.ts`：通过。默认可信 TLS、已有 Git 凭据、Registry GET 下载 → 固定 SHA → 隔离安装 → Windows 主程序启动 → 实际 WebSocket 握手 → 发送 `startHikWonderCast` 返回 `{ok:true}` → scoped 进程树停止 → 隔离目录删除。

前两次启动验证暴露根路径假设导致超时，握手元数据证明真实路径后修正；第三次暴露音频辅助进程占锁，按精确隔离路径核对并仅清理自建进程，加入 scoped process-tree 清理后最终 smoke 退出 0。原始失败不得作为通过证据。最终结果文件为 `.runtime/cast-online-smoke-result.json`，不包含凭据或真实消息。

此验证证明原生本地通道和打开指令成功，不证明完成了物理大屏发现、连接或视频/音频投送。

### 全量回归与既有 Windows 缺口

本轮全量 `pnpm test` 第一次：345 项，336 通过、9 失败。6 个失败文件及其相关非投屏源码与基线 `fe51040` 无差异。在 `.runtime/cast-baseline-fe51040/` 隔离归档上只跑 9 个精确用例，8 失败/1 通过：

- 2 个 code-delivery 清理 EBUSY；另一个同类 EBUSY 单例本次基线未复现，不能称 9/9 全部已证明是基线失败。
- 2 个 Windows 无符号链接权限 EPERM。
- 3 个 POSIX mode 0600 与 Windows 返回 0666 不符。
- 1 个 project-evidence Windows 路径和 shell mock 不兼容。

第二轮全量（新增两项缺陷回归后）：347 项，337 通过、10 失败；除上述 9 项外，overlapping Store loads 并发加载出现一个 fulfilled、一个 rejected，具体底层错误未在断言中展示，不能据此断言是占锁。未声称该新增单例已在基线复现。源码和精确基线结果不支持“全量测试通过”的结论；本轮不改这些范围外功能或弱化断言。日志位于 `.runtime/cast-full-tests.log`、`.runtime/cast-full-tests-final.log`、`.runtime/cast-baseline-fe51040-tests.log`。

### 整合远端 develop 后的最终回归

本轮远端由 `fe51040` 前进到 `d78e7b6`，包含 8 个并行提交（待办跟踪、审查合并和 worker 报告展示）。投屏实现 rebase 后为 `bb9b5b3`；浏览器入口冲突保留两个独立分支，文档图从合并后的源文档重新生成，没有覆盖远端功能。

- 聚焦测试再次通过 **46/46**（后端 19、投屏客户端 12、原生客户端 15）；`pnpm build` 通过。
- 相同既有浏览器入口在端口 4362 的全新 fixture 上再次通过 7 组流程，浅色/深色等截图复核；临时 fixture 按独占端口和进程命令核实后清理，未停止桌面。
- 全量 `pnpm test` 最终为 **360 项，347 通过、13 失败**。除早先列出的失败外，涉及旧 core overview 清理 EBUSY、远端新增 merge-command 用例失败/清理 EBUSY、Store 两个并发用例失败。没有在新远端基线逐项复现这 13 项，因此不能概称全部为基线问题，更不能把聚焦通过当作全量通过。范围外源码和断言保持原样。
- 最终日志为 `.runtime/cast-focused-rebased.log`、`.runtime/cast-build-rebased.log`、`.runtime/cast-browser-rebased.log`、`.runtime/cast-full-tests-rebased.log`。先前结果保留用于追溯，不覆盖为新数字。
- 归档白名单 dry-run 不含 ezDesk 或按需投屏二进制。实际用户投屏目录继续不存在；隔离原生 smoke 和 UI 验证不会消除首次下载场景。

## 实际宿主生效与未执行项

当前插件链接指向本工作树，原生 DSH URL 为 `http://127.0.0.1:51514`。本轮只读 `GET /amr-test-work/api/cast/status` 仍返回 404“操作不存在”，说明实际宿主尚未加载最新后端；浏览器 root 无认证返回 401，未提取用户 Cookie 或握手密钥绕过认证。没有把文件构建成功当作实际热重载成功，也没有再次强杀桌面。

用户正常退出并重新打开 DSH（或通过正常插件重新加载）后，在 Work 更多菜单点击会议室投屏即可试用缺包链路。本轮已移除旧 vendor 投屏目录，真实数据目录未安装组件；请勿把隔离 smoke 自动安装进真实目录，否则会破坏用户希望的初次点击场景。

知识 `audit --strict-all` 与 `export` 通过，`bootstrap` 已成功建立本工作树代码图（109 文件、1,867 节点、7,844 条边）；最初 explore 无索引时使用了定向源码核对，没有把空命中当作不存在。环境契约中引用的集成标准与 local-checks 文档目前缺失，保留为文档证据缺口。

未执行：重新加载后的真实宿主浏览器点击、物理大屏投屏、Mac 二进制提取/签名/运行、其他用户 GitLab 权限、断网/代理/所有安装回滚故障注入。
