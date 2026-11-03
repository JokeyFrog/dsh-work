# 主控读图在本机 DSH 生效 · 2026-11-03

结论：PASS。用户明确要求本地 DSH 实际加载最新插件。插件 0.2.0，DSH 0.2.1-rc.5，macOS arm64，源码基线 develop / b72e172；本次包含一个真实运行问题修复。

## 实际加载与修复

已核对桌面 profile 的插件链接和依赖均指向当前仓库。重新构建并通过原生退出/启动替换旧主进程与后端，Work 主控页面实际渲染，保持已配置的 Grok 4.7 和自动整理设置。没有执行中的 worker 或启用的自动派发规则，未改模型、凭据、登录态、会话或应用安装包；profile 两份配置的摘要前后一致。

首次重启后，真实后台 8 张图片记录 recognition_failed：sharp 的原生库在 asar 中缺少 unpacked 标记，被 Electron 提取到临时目录后找不到相邻 libvips。应用同时存在匹配的 app.asar.unpacked 原生库及依赖。上轮测试入口的手动加载只验证了 SDK 数据契约，并没有修复实际进程。

[宿主适配](../../src/dsh.ts)在 macOS Electron 读图前，根据宿主 sharp 平台包版本定位原生二进制，使用应用自带的 unpacked 文件，并把该已加载模块关联到宿主的 packed 模块缓存键；原图校验和规范化仍由 DSH 完成。不引入新的图片库或图片解码后备路径，不修改应用包。测试入口删除手动预加载环境开关，直接覆盖生产读图方法。

再次构建和正常重启后，真实主控已有 **5 张图片**记录 read 和非空识别摘要（记录时快照），其余按已有额度和冷却继续处理。此前失败图片已陆续通过重试转为 read，观察窗口没有新的原生库加载错误。证据仅记录消息摘要 ID、结果摘要哈希和长度，不将业务图片/正文写入仓库。未宣称全量历史图片处理完成或识别准确率逐图验收。

## 验证命令与结果

- `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-image-contract.mjs`：修复前复现原生库错误，修复后直接通过真实 SDK 解码、规范化、请求图片字节与损坏图片拒绝；不再使用 DSH_TEST_UNPACKED_NATIVE。
- `pnpm test`：134/134 通过。
- `pnpm run build`：类型检查、宿主、前端和认证窗口构建通过。
- 原生 DSH 操作：正常退出旧进程并重新打开；真实 Work 主控页渲染，后台图片逐张返回成功结果。
- `git diff --check`、CodeGraph 审计、文档导出与索引重建：通过。

证据及回滚用构建备份位于 `.runtime/environment-operations/dsh-images-activation-20261103/`：`record.json`、对应校验摘要、`native-before.log`、`native-after.log`、`tests.log`、`build.log`、`before-artifacts/`。该目录被 Git 忽略。直连 HTTP 接口返回正常的 403 授权限制，没有绕过；运行版本通过链接路径、构建摘要、新进程及真实新行为共同确认。

仓库尚无环境 profile，按用户本次明确的本机加载授权、README 安装入口及核实的安装链接执行；容器生命周期工具不适用于该桌面进程。没有进行部署清理、真实发信、任务派发或凭据变更。
