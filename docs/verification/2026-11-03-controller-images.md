# 主控读取消息图片验证 · 2026-11-03

结论：本地实现、回归、界面与已安装 SDK 契约验证 PASS。真实 HikLink 下载及真实视觉模型语义验收未执行；未重启或部署真实 DSH。基线为 develop / ee07edd，适用插件 0.2.0 与 DSH 0.2.1-rc.5。

## 验收与实现

- [图片管线](../../src/controller-images.ts)复用账号隔离下载与缓存，单图结合相同会话文字读取，再把摘要交给[主控](../../src/controller.ts)做完整上下文分析。实际图片进入 [DSH](../../src/dsh.ts) 的 image attachment 内容块；纯文本/未声明能力模型拒绝读图，工具为空。
- 四种状态和原因/摘要保留到消息附件；成功摘要持久复用，失败保留未处理状态、5 分钟冷却重试，额度不足延后。当前窗口内旧的“已整理但未读图”图片补处理。单张 10 MiB、每轮 8 次和 20 MiB；校验实际文件大小。
- 同会话有未读图片时，本轮待办强制待澄清并阻止规则派发；文字继续整理；该会话不提炼记忆。取消、账号变化或屏蔽后丢弃迟到结果。模型错误、损坏/不支持图片、空识别结果均为失败。
- [附件卡片](../../web/attachments.tsx)显示四种结果并可展开详情；新拉取的上游历史按附件 key 关联本地识别记录。

## 本地验证

| 命令 | 结果 |
|---|---|
| `node --import tsx --test tests/controller.test.ts` | 针对性回归通过；最终两项边界回归包含在全量测试中 |
| `pnpm test` | 134/134 通过 |
| `pnpm run build` | 类型检查、宿主与前端构建通过 |
| `pnpm run test:browser` | 启动隔离模拟服务，127.0.0.1:4318 |
| `PATH="$PWD/.runtime/ui-venv/bin:$PATH" pnpm run test:ui --base-url http://127.0.0.1:4318 --controller-images-only` | Chromium 1920×1080 与 390×844：四状态、详情、失败提示、历史关联、无横向溢出、无页面异常，通过 |
| `DSH_TEST_UNPACKED_NATIVE=1 ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-image-contract.mjs` | 使用已安装 SDK 的 LocalAttachmentStore，真实 PNG 解码、规范化、sha256 引用、请求图片字节与损坏图片拒绝通过；模型 stream 为模拟回执 |
| `git diff --check` | 通过 |
| `node --test scripts/codegraph/test_knowledge.mjs scripts/codegraph/test_references.mjs scripts/codegraph/test_closure.mjs` | 96/96 通过 |
| `node scripts/codegraph/knowledge.mjs audit --strict-all` | PASS，0 个本地引用缺口、0 个阻断 |
| `node scripts/codegraph/knowledge.mjs export` | 文档图刷新成功 |
| `node scripts/codegraph/bootstrap.mjs` | 代码索引重建、符号探测与文档引用检查通过 |

原始证据统一位于 `.runtime/`：`controller-images-all-tests.log`、`controller-images-build.log`、`controller-images-ui.log`、`controller-images-sdk.log`。截图位于 `.runtime/verification/work-surface/controller-images-desktop.png` 和 `controller-images-mobile.png`，已人工视觉检查。

首次浏览器命令使用系统 Python，因未安装 Playwright 失败；改用已有 `.runtime/ui-venv` 并使用 fixture 实际端口后通过。首次 SDK 独立执行因 Electron Node 模式把 asar 中的 sharp 原生库解到临时目录，找不到相邻 libvips 而失败；测试入口支持 `DSH_TEST_UNPACKED_NATIVE=1`，仅在该测试进程内使用应用现有的已解压原生库，未修改应用安装或生产配置。此结果验证 SDK 图片契约，不能当作正在运行的 DSH 图片能力或真实视觉模型准确率验收。

知识审计、文档图导出及代码索引重建结果记录在同目录 `controller-images-knowledge-*.log`。仓库引用的集成标准和本地检查说明当前缺失；本次依据现行[主控契约](../controller.md)、已安装宿主源码及本地测试，不推断其他项目的约束。

后续用户授权本机加载时发现并修复了真实运行进程同样存在的原生库加载问题；已正常重启并观察到真实图片读取成功。见[本机生效与运行修复记录](2026-11-03-controller-images-activation.md)。上表 DSH_TEST_UNPACKED_NATIVE 命令保留为本报告当时的测试证据，当前测试入口已经删除该开关，由生产适配负责正确加载宿主原生库。
