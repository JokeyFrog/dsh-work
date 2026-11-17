---
status: evidence
updated: 2026-11-17
---
# 消息 PDF 后缀与文件操作图标

用户报告消息中的《关于开展“智汇党建·AI赋能”主题征集活动的通知.pdf》无法成功下载，并要求下载及打开所在文件夹仅用紧凑图标。基线为远端 develop 的 `a9414023935ec4bb7d4a5f84123c49b18578172f`，分支 `codex/message-file-download-icons-20261117`。

## 复现与原因

在真实 DSH Work 消息中点击该文件的下载，界面显示“已保存”，Downloads 实际产生同名 `.bin` 文件。缓存及两份下载副本均为 262,793 字节，具有 `%PDF-` 文件头且 SHA-256 相同；文件内容完整，失败表象来自后缀被改写。

`GET files/content` 将全部附件标为 application/octet-stream。已安装 DSH 0.2.2-rc.2 的 file-actions 在保存时按 MIME 校正扩展名，因此把原 `.pdf` 替换为 `.bin`。实际接口回归先失败于 application/octet-stream / application/pdf 差异；真实文件存在性检查也明确失败于下载目录没有 `.pdf`。

接口改用 mime 4.1.0 按实际文件名返回 Content-Type，Content-Disposition 与文件字节沿用原值。此版本与当前安装 SDK 的 MIME 解析器一致。公开接口与客户端事件同步至[文件契约](../browser-files-and-cast.md#文件接口与保存)。没有修改 DSH 应用归档。

## 图标与文件夹边界

下载及文件夹操作复用公共 28px icon 控件、16px 线性图标，不显示按钮文字；保留名称、悬停提示、键盘、在途禁用和失败恢复，保存状态不另占一行。桌面真实保存成功后才显示文件夹按钮；父客户端保存账号隔离的路径回执，iframe 只提交附件 key，不能指定任意路径。网页保持浏览器下载，不打开后台主机目录。

## 本地验证

| 检查 | 结果 |
| --- | --- |
| `node --import tsx --test tests/browser-files.test.ts tests/client.test.mjs` | 26/26，通过原始字节/文件名/MIME、账号切换和回执保护 |
| `npm test` | 1138/1138 通过 |
| `npm run build` | 类型检查及宿主、客户端、页面构建通过 |
| 安装 Electron 运行 `tests/dsh-file-download-contract.mjs` | 真实文件路由与已安装 SDK 文件名归一化共同保留中文 `.pdf` 名及原始字节 |
| `work_surface_browser.py --file-download-only` | 配置 1920×1080 浏览器入口：双图标尺寸、名称/提示、键盘打开文件夹、取消保留回执、失败恢复及明暗主题 |
| `work_surface_browser.py --browser-files-only` | 配置入口复核普通浏览器附件/云文档下载、上传及不打开宿主目录的边界 |

浏览器使用 `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4341 npm run test:browser`，文件夹为受控原生服务替身，不操作真实文件夹。SDK 契约使用隔离的合成 PDF 和真实接口，不访问业务账号。原始复现、SDK 只读副本、构建及回归日志位于 `.runtime/file-download/`，浏览器截图位于 `.runtime/verification/work-surface/` 及 `.runtime/verification/browser-files/`。真实下载及本机生效在合入、重载后另行追加。

## 首次实机复核及原生依赖补齐

修复经 MR !133 合入 `9f6952b0c3a23f0b5c8b282d8c4741d488a7d6e1`，独立发布目录通过合并版 1138 项、构建及四项安装 SDK 契约后正常重载。原 PDF 已通过真实消息下载为原名 `.pdf`，262,793 字节及 SHA-256 与缓存原件一致，初始失败检查转为通过；下载图标已实际显示。

同次实机发现文件夹入口没有显示。继续按安装 SDK 的原生用法，通过 `ctx.inject(["remote","remote.session"], child => …)` 注册文件动作，在依赖就绪的 child 中调用目录服务；桌面能力从原生窗口适配器读取。回归替身改为只有注入 child 能访问 remote、保存服务仅暴露方法，覆盖先前过于宽松的根上下文替身。补齐后的实际目录定位在再次重载后复核。

## 最终本机加载与真实文件验收

原生依赖补齐经 [MR !134](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/merge_requests/134) 合入 develop 的 **3a3311dd8ace3d4a2b52b127be14b209b5032233**。最终合并版独立目录 `.runtime/releases/3a3311dd8ace/` 干净且锁定，1138/1138、构建及实际安装 SDK 文件下载契约通过。宿主制品与首轮已通过主控、通道和插件 SDK 契约的 9f6952b0c3a2 完全一致；最终变动为客户端原生依赖注入及相应回归。配置浏览器的文件图标和普通文件入口均再次通过。

沿用用户本会话本机升级及重启授权，等实际 worker 空闲后正常退出，完整停机备份后切换并启动。最终备份为 3,937,351,168 字节，SHA-256 `1c0e77601a6d0162105a6697d0246b6518bdce1594782c3ef53e73ae745f310f`；证据位于主克隆 `.runtime/environment-operations/message-file-download-20261117-r2/`，首轮备份及所有旧发布继续保留。

真实 Work 消息再次点击下载，出现下载及打开所在文件夹两个小图标；点击文件夹图标后，访达实际打开“下载”并选中《关于开展“智汇党建·AI赋能”主题征集活动的通知 (1).pdf》。原名文件和此次自动避重名文件均为有效 `%PDF-` 文件，262,793 字节，与附件缓存逐字节相同，SHA-256 均为 `1703e7f1c4b2d2b44a6bb121cdd26a7823a385bb85d4192e4c9d1db7a7d19d07`。初始缺少 PDF 的检查已转为通过。

最终 47 项运行制品、唯一原生安装身份、账号、偏好、记忆、模型、凭据及自动答复关闭/暂停配置核对通过；原 9 项目、227 待办、4386 消息、98 执行、63 回复全部 ID 保留，6074 个会话文件前缀无变化。原生变化仅为工作区和会话投影缓存。保存状态已标记本次激活完成；未发送测试消息或业务消息，清理零删除。最终 `acceptance.json`、构建清单和发布目录 `.runtime/file-download/live-verification.json` 分别记录真实操作与保留检查。
