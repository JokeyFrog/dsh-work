---
status: evidence
updated: 2026-11-04
---
# 本机 DSH 插件列表修复与重新安装

结论：PASS。用户授权修复、重新安装、正常重启并保留现有配置及数据。源码基线 `0f3546f`，修复分支 `codex/fix-dsh-plugin-list`；目标 DeepSeek Harness 0.2.1-rc.5 / macOS arm64，插件版本 0.2.0。

## 原因和实现

原安装只建立依赖链接并在 desktop profile 的 `cordis.patch.yml` 中直接插入插件。DSH 的 `PluginManager.listBundles()` 跳过未声明 bundle 且未选为 bundle 的普通依赖，导致 Work 能运行但原生插件列表没有卡片。

包新增 `dsh.bundle.patch` 和随包发布的根 `cordis.patch.yml`。安装将包加入 `dsh.profile.bundles`，移除旧的精确匹配加载块，保留其他字段和补丁；自定义过的旧加载块拒绝自动覆盖。卸载同时移除 bundle 选择。真实 SDK 组合验证只有一个加载实例。

## 本地检查

- `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-plugin-contract.mjs`：修复前在实际 `listBundles()` 路径断言失败；修复后通过。覆盖实际安装/卸载脚本、包发现、启用、唯一实例、旧块迁移、重复安装、其他设置和数据保留、自定义旧配置拒绝覆盖。使用隔离目录，未操作真实账号。
- `pnpm test`：214/214 通过。
- `pnpm build`：通过，含 TypeScript 检查及服务端、客户端、Web 产物。
- 同一 Electron 入口运行 `tests/dsh-controller-contract.mjs`、`tests/dsh-channel-contract.mjs`：均通过；隔离 SDK/合成模型，非真实业务验收。
- `npm pack --dry-run --json`：确认分发包包含 `cordis.patch.yml`。
- `pnpm run install:dsh`：通过；重装后实际 profile 经真实 SDK 枚举为 installed/enabled，无错误，组合实例数为 1。
- `git diff --check`、CodeGraph audit/export/bootstrap：通过。

## 停机部署和真实界面

部署前无 queued/running worker。原应用/后台 PID 为 79255/79279，通过菜单正常退出并确认两者消失。构建前保留 lib/dist/agent 与安装文件；停机后复制 hikwork、sessions、storages、desktop profile（保留链接），对附件另做完整文件摘要。未改变 DSH 应用包或 SDK。

安装前后 profile 对比：只新增 `dsh-amr-test-work` bundle 选择并移除本插件旧直接加载块。其余 package.json 字段、用户补丁内容、cordis.yml、pnpm-workspace.yaml 保留。

正常启动后新应用/后台 PID 为 77313/77341。真实原生界面确认“插件 → 已安装插件”出现 `dsh-amr-test-work`，描述为“amr-test-work 智能测试工作台 · DSH 本地插件”，启用开关为 on。Work 页面和既有主控历史对话可打开。未点击卸载/禁用，未提交业务消息或派发 worker。

## 数据保留与边界

- 4 个项目、128 条待办、3 条执行记录完整一致；5 个 Bot ID 保留，重启同步只更新 `localTarget` 运行关联字段。
- 74 份原会话文件内容前缀全部保留，207 份附件摘要全部一致；38 份宿主存储中 37 份内容一致，当前主控会话的衍生投影缓存重新生成，原会话日志不变。
- MOA 和平台凭据文件逐字一致；account、模型配置和暂停设置保留。
- 重启后 Work 提示 HikLink 登录过期、主控 TRANSPORT 连接错误。停机备份中已为 `account.status=expired`、`paused=true`，主控已存同样连接错误。本次未修改登录和模型设置；业务同步恢复不属于插件列表验收。

备份、构建摘要、测试日志和脱敏比较结果位于 `.runtime/environment-operations/plugin-list-20261104/`，安装脚本另有 `.runtime/install-backups/` 副本。未回滚，未清理历史或备份。仓库没有开放的关联 Issue；根指引引用的集成标准入口与本地检查文档缺失，本次依据当前本机部署契约与实际 SDK 完成验证。
