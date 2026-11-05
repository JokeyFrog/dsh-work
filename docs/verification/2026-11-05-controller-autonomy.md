---
status: evidence
updated: 2026-11-05
---
# 主控持续推进、自动答复与 PR 交付验证

范围：amr-test-work 0.2.0 / DSH 0.2.1-rc.5。验收来源为用户本轮反馈与 [Issue #1](https://iris.hikvision.com.cn/chenzhijie5/amr-test-work/-/work_items/1)。在 `codex/controller-autonomy` 实现；禁止把自动修改直接提交或合入 develop/main/master。本记录不代表新版本已部署。

## 事实与改动

只读核对原问题：截图显示 ilr_308 的 binGroupCode 为空，发起人随后已说明单深位字段应为 JSON null，但旧入口没吸收补充；报告又因礼貌问句与规范问题不同被拒绝。协议截图已提示 HTTP 被发到 HTTPS 端口，且会话已有人工解释及对方确认，不应再次自动答复。原图/会话原文仅在忽略目录保留；仓库仅记录必要结论。

实现有来源的补充归入原事项，运行中不另派 worker，旧报告不覆盖新要求；稳定问题 ID、规范问题和礼貌措辞分离，已发送问题集合缩小不重问。格式修复限一次且核对原结论/证据/验收，不重试真实执行。生命周期 followup 经程序校验后继续调查、执行或等待。

高置信度即时答复使用 0.99 双重阈值、独立无工具原图复核和最新会话快照；加【工作台助理】，人工已回答、等待、风险、冲突或证据缺失时抑制。发送持久化、账号/开关/版本检查和 unknown 不重发复用现有通道。

本地代码任务在独立 clone 的 codex/work-* 分支实现，平台重跑固定本地验证，再提交/推送任务分支并创建关联 PR。Todo 保存 URL、分支和 commit，MR 正文包含 Todo ID。旧精确规则也进入此流程；不能旁路直接写原项目，云端自动代码任务保持待处理。源工作区、受保护分支不变，不执行 merge API。

## 本地验证

- `pnpm run typecheck`：PASS。
- `pnpm test`：281/281 PASS。日志 `.runtime/controller-autonomy/all-tests.log`。覆盖无逐项授权的推进、补充与旧报告竞争、单次修复、真实图片字节传入复核、低置信度/人工已答复/等待/风险/新消息/停用/发送超时、持久工具限制、PR 前不完成及发布途中变化不覆盖新需求。
- `tests/code-delivery.test.ts` 使用真实临时 Git 源仓库与裸仓库，托管 API 模拟：正常验证与关联 MR、重试复用、验证失败不推送、protected/切换分支拒绝、验证期间切到 main 不提交、符号链接越界拒绝；源仓库和远端 develop commit 均保持不变。
- 隔离树 `node node_modules/typescript/bin/tsc --noEmit && node scripts/build.mjs`：PASS。产物仅写 `.runtime/controller-autonomy/build`，未覆盖真实插件 lib/dist。
- `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-image-contract.mjs`：PASS。真实安装 SDK 解码、规范化、持久附件重读及独立复核输入原图；模型流为合成回执，tools=[]。
- 同一 Electron 入口执行 `tests/dsh-controller-contract.mjs`：PASS。安装 SDK 压缩、重放、token 与上下文契约；未调用真实模型。
- 隔离树使用既有 `with_server.py` 启动 `FIXTURE_CONTROLLER=1 FIXTURE_PORT=4344 node --import tsx tests/browser-fixture.ts`，运行 `tests/work_surface_browser.py --base-url http://127.0.0.1:4344 --auto-progress-only`：PASS。1920×1080 Chromium 检查来源澄清、单项/批量跟进和暂停、项目记忆，以及完成事项的 PR 链接与“等待审查，未自动合并”；无页面异常/横向溢出。截图 `.runtime/controller-autonomy/build/.runtime/verification/work-surface/linked-pull-request.png` 已目视核对。
- `node scripts/codegraph/knowledge.mjs audit --strict-all`、`node scripts/codegraph/knowledge.mjs export`、`node scripts/codegraph/bootstrap.mjs`、`git diff --check`：PASS，文档引用本地缺口为 0。

## 验证中发现与修正

默认推进改变了旧测试假设：无结构化报告不再把代码标记 done，改为 report 失败并释放执行容量；真实 Git 验证补上验证结束、提交之前的分支重查。GitLab JSON 文件请求首次返回 HTTP 415，补上显式 Content-Type 后成功创建本次关联 Issue，发布模块使用相同请求头并回归。

## 边界

未部署/重启 DSH，未修改真实待办、重派历史调查、向真实联系人试发或在真实业务项目自动开 PR。模型语义判断采用合成回执验证控制逻辑，0.99 未经线上准确率校准。工作副本和工具限制防误操作，不是恶意脚本的操作系统隔离。项目须提供可执行本地验证入口与依赖，Git 和对应托管 CLI 须已配置；默认检测 package 的 typecheck/test，其他项目可预先配置 .amr-validation.json。手动直接执行保持原入口，不属于自动 PR 路径；部署及合并仍留待人工处理。
