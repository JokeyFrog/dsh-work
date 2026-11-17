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
