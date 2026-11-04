---
status: evidence
updated: 2026-11-04
---
# 主控继承 DSH 模型输出配置验证

结论：PASS（实现、本地回归与安装 SDK 契约）；未重载真实宿主，不作为真实主控恢复验收。适用工作台 0.2.0 / DSH 0.2.1-rc.5。用户指出 Gemini 已配置 64k，要求主控以 DSH 模型参数为准。当前 GitLab 无开放关联计划或待办 Issue，本次直接要求为验收依据；源码基线 develop / 1988b547ce774b5a1b5844df1b9c7287ded98a88。收尾时工作树已包含远端既有 7e80b9e（概览界面改动，不属于本次修改），并重新执行本地检查。根指引中的 integration-standard/local-checks 文件仍缺失，使用已有 DSH 适配与本地验证入口。

## 原因与实现

原主控 modelJson 将 maxTokens 显式设为 8192，覆盖 DSH 模型设置返回的 defaultMaxTokens=64000；输入装配与后台发送同样按固定 8192 预留，和原生会话参数不一致。

现在每次请求读取当前模型元数据，整理、读图、项目职责提炼及交接总结共享实际 maxTokens 与输入上限。只有模型未声明输出值时才使用 8192 默认值；DSH 模型声明的 64000、32768 等数值原样使用。最终发送校验对实际消息内容使用 tokenMeter，在相同输出预留下判定输入是否超限。主控会话组装、摘要分批、轮换和原生资料共用宿主 controllerBudget；原 controllerCapacity / controllerNativeBudget 接口及引用全部删除。

输入上限仍按 floor(contextWindow × 0.7) - maxTokens - 2048 计算。1M/64000 对应 633952，500K/64000 对应 283952。原生步骤继续优先采用当前会话选择的 maxTokens，后台不替代原生会话选择；没有修改用户的模型配置、超时参数或网络设置。

## 验证命令及结果

所有命令在本机执行，运行日志和隔离构建在 `.runtime/controller-model-output-20261104/`。

| 命令 | 结果 |
|---|---|
| `node --import tsx --test --test-name-pattern='structured requests inherit\|configured output is reserved' tests/controller.test.ts` | 修复前 2/2 失败，首个断言 8192 !== 64000；修复后 2/2 通过 |
| `pnpm run typecheck` | PASS |
| `pnpm test` | 228/228 通过，包含输出配置变更、未声明默认值、后台组装及发送前输入边界；首次主控回归暴露读图 fixture 缺失 tokenMeter，补齐真实宿主依赖后全量通过 |
| `ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' tests/dsh-controller-contract.mjs` | PASS；安装的 PiAiAdapter 实际编码 Responses 请求，合成 profile 两个模型的 maxTokens=64000/32768，拦截并断言 max_output_tokens 完全一致；没有真实网络请求 |
| 同一 Electron 入口执行 `tests/dsh-image-contract.mjs` | PASS；安装的附件库、tokenMeter、图片规范化与 64000 输出参数通过，模型流为合成回执 |
| 隔离目录内 `node node_modules/typescript/bin/tsc --noEmit` 与 `node scripts/build.mjs` | PASS；宿主、客户端、页面资源及原生登录工具构建完成 |
| `node scripts/codegraph/knowledge.mjs audit --strict-all` / `export` / `node scripts/codegraph/bootstrap.mjs` | PASS；open_local_gaps=0、local_gap_gate=PASS，代码索引已刷新 |
| `git diff --check` | PASS |

没有页面变更，不新增浏览器回归。安装 SDK 契约在隔离目录编译当前适配器，使用合成 profile、合成密钥及 Responses SSE，无账号读取、外部调用、真实消息或业务状态写入；这些结果不能冒充真实模型完整整理。

## 修改文件

- 实现：`src/dsh.ts`、`src/context-budget.ts`、`src/controller-sessions.ts`、`src/types.ts`。
- 回归与 SDK：`tests/controller.test.ts`、`tests/dsh-controller-contract.mjs`、`tests/dsh-image-contract.mjs`。
- 契约和知识：`docs/controller-context.md`、本验证记录、`codegraph/knowledge/current/controller-context.md`、`codegraph/knowledge/sources/project-source-map.md`、`codegraph/knowledge/history/20261104-controller-model-output.md`、文档图导出。

## 生效和剩余边界

生产构建在上述 runtime 子目录以 7e80b9e 的已提交源码加本次四份实现文件执行，依赖复用现有 node_modules；其他并行界面改动未进入该构建；没有覆盖真实安装链接的 lib/dist，没有重启 DSH，没有修改模型/凭据/VPN，也没有重放真实业务批次。需要后续重载才能让已运行的宿主采用本次实现。先前诊断中的 VPN 路径约 30 秒无响应断连问题独立存在，本次不将调整输出额度当作网络修复或完整整理恢复。
