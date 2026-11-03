---
status: evidence
updated: 2026-11-03
---
# 粘贴截图发送原生 HikLink 图片消息

结论：PASS（本次实现与针对性本地验证）。完整检查有既存文案测试失败；真实投递、HikLink 收件端预览及重启后 DSH 加载未验证。

## 范围与证据

用户反馈收到的图片可预览，但粘贴截图发送后成为文件。当前 GitLab 没有开放关联 Issue。仓库引用的 docs/integration-standard/README.md 与 docs/development/local-checks.md 缺失，依据当前内置 CLI 1.2.0、现有发送实现及可执行本地入口实施。

最小复现直接启动真实 HTTP handler、Workbench 和 vendored CLI，以本地模拟上游接收上传和发送请求。`node --import tsx --test --test-name-pattern='HTTP pasted PNG' tests/core.test.ts` 修复前明确失败：实际 `msgType=file`，期望 `image`。根因是前端没有传递图片类型，且 CLI 的文件发送分支固定使用 file。

对当前账号已接收的三条图片消息进行只读查询，只提取结构与尺寸。消息类型均为 image，content 字段为 name、size、imageOriginalHeight、imageOriginalWidth、aspectRatio、imageName、sendImageType、imageSize、flag、fileId、fileid。aspectRatio 是宽/高保留三位小数的字符串，sendImageType 为 1；两份名称、大小和文件标识分别一致。只读样本不等于真实发信验收。

## 实现

- 编辑框识别 PNG、JPEG、GIF、WebP、BMP，展示可移除缩略图及“将作为图片发送”；切换/移除附件及卸载时释放预览 URL。
- HTTP 接口校验 kind=file/image，工作台把类型纳入持久化请求摘要，并选择 CLI 的 --image / --file。既有无 kind 的文件请求保持相同摘要，重复投递不会重新发送。
- CLI 沿用文件上传和发送接口，图片分支读取字节宽高，携带已观察的原生图片字段并发送 msgType=image；普通文件仍为 file。文件伪装为图片、图片/文件参数冲突均在上传前拒绝。
- 使用锁定的 image-size 2.0.4 解析尺寸；来源与 API 见 [上游文档](https://github.com/image-size/image-size#usage)。尺寸解析读取图片头，不声称检测所有损坏像素数据。
- 保留单附件 100 MB、账号/会话校验、临时文件清理、不确定结果不自动重发等原有行为。

## 实际命令与结果

- `node --import tsx --test tests/hiklink-send.test.ts tests/core.test.ts`：39 项通过；覆盖真实 CLI 上传/发送、完整 PNG 消息字段、归一化图片类型、重复请求、类型冲突、非法 kind、非图片字节拒绝、GIF、文字和普通文件。
- `pnpm build`：通过类型检查和前后端构建。
- `pnpm test`：119 项通过。
- `node --test vendor/hiklink-cli/src/client.test.mjs vendor/hiklink-cli/src/docCal.test.mjs`：7 项通过。
- `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4336 pnpm run test:browser`，随后 `PATH="$PWD/.runtime/ui-venv/bin:$PATH" pnpm run test:ui --base-url http://127.0.0.1:4336 --composer-only`：通过。1920×1080 Chromium 真实剪贴板写入/粘贴 PNG、缩略图加载、kind=image 请求、成功清空、回显图片类型、普通文件 kind=file、拖入图片与移除；无横向溢出及浏览器异常。
- `FIXTURE_CONTROLLER=1 FIXTURE_SEND_FAIL=1 FIXTURE_PORT=4337 pnpm run test:browser`，随后 `PATH="$PWD/.runtime/ui-venv/bin:$PATH" pnpm run test:ui --base-url http://127.0.0.1:4337 --composer-only --expect-send-failure`：通过。失败保留缩略图与未确认提示，发送按钮锁定。
- `pnpm run test:copy`：失败。检查仍要求“项目助理模型”“助理与自动处理”，已核对本轮基线 58ab451 的 web 源码也不存在这两处文案；本次没有修改该检查或相关页面。
- `git diff --check`：通过。
- 检测到同工作区有其他读图任务的并行修改，按明确文件列表暂存后用 `git checkout-index --all --prefix="$PWD/.runtime/image-send-check/"` 创建独立副本；其中 `pnpm test` 再次 119 项通过。复用依赖的 pnpm tsc 相对路径失效后，改用 `pnpm exec node ../../node_modules/typescript/bin/tsc --noEmit` 和 `pnpm exec node scripts/build.mjs`，均通过；没有将其他任务文件加入提交。
- `node scripts/codegraph/bootstrap.mjs`、`node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`：通过；本地引用缺口 0、blocking 为空，导出完整性 ok。

原始本地日志位于 `.runtime/image-send-*.log`，截图位于 `.runtime/verification/work-surface/image-composer-*.png`。成功与失败截图已人工视觉复核。没有向真实联系人发测试消息、没有重启 DSH。运行中的 DSH 需正常退出并重新打开，加载本次前后端构建。

## 修改文件

发送实现：web/composer.tsx、web/style.css、src/project-http.ts、src/workbench.ts、vendor/hiklink-cli/src/cli.mjs。依赖及来源：package.json、package-lock.json、vendor/hiklink-cli/package.json、vendor/PROVENANCE.md。回归：tests/core.test.ts、tests/hiklink-send.test.ts、tests/browser-fixture.ts、tests/work_surface_browser.py。文档：README.md、本验证记录、codegraph/knowledge/current/work-surface.md、codegraph/knowledge/sources/project-source-map.md、codegraph/knowledge/history/20261103-image-message-send.md、codegraph/snapshots/documents.jsonl。
