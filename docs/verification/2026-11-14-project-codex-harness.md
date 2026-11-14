---
status: evidence
updated: 2026-11-14
---
# Work 项目 Codex CLI 底座验收

任务工作区 `worktrees/workbench/project-codex-harness`，分支 `codex/project-codex-harness-20261114`，基线 `e9a3287372bdc20a397124c56c3d443f9700eb03`。需求与接口见[项目执行底座](../project-harness.md)。

验收使用本机 Codex CLI **0.147.0**、已安装 DSH SDK **0.2.2-rc.2**、Node.js **24.15.0**，模型服务全部为回环合成 Responses 服务。原始日志在 `.runtime/verification/codex-harness/`；浏览器结果与截图在 `.runtime/verification/work-surface/`。

| 检查 | 结果与证据 |
| --- | --- |
| `npm test` | 922 项全部通过；覆盖模型来源、协议筛选、凭据保持、未授权内置工具阻断、底座持久化/快照、丢失启动回执的 unknown 状态及既有业务回归。原始结果见 `full-tests.log`。 |
| `npm run build` | 类型检查及宿主、客户端、前端和原生登录组件构建通过。 |
| `npm run test:copy` | 通过。旧基线仍要求已退役的公司程序钥匙串、打开所在目录及项目助理文案；本轮按既有原生凭据/浏览器下载/项目执行模型契约更新断言，并保留禁止虚假成功文案的检查。 |
| `node --import tsx tests/codex-runtime-contract.mjs` | 真实 Codex CLI 通过第三方模型名发出两次合成 Responses 请求，完成一次 DSH 动态工具调用并交回结果；扫描 Codex 数据目录未发现 DSH 合成密钥。 |
| `node --import tsx tests/dsh-codex-contract.mjs <SDK>` | 真实 Codex + 安装 SDK 的 Cordis、Session、ToolRuntime、原生执行器、作用域和 BlockAssembler：新建、续聊历史、模型选择、工具记录、守卫拒绝、无工具限制、未标记推理/摘要透传、派发快照、取消全部通过。 |
| 安装 SDK 的 controller / channel / image / plugin 四项契约 | 全部通过。SDK 由本机应用包只读提取至 `.runtime/dsh-sdk/`；插件契约传入绝对 SDK 路径。 |
| 配置浏览器检查 | 经项目既有 `work_surface_browser.py --project-harness-only` 入口，在 1920×1080 CSS 视口验证默认 DSH、Codex 协议筛选、不兼容模型禁止保存、模型/思考等级/底座刷新后保留、切回 DSH、主控配置以及原生侧栏新建项目。 |
| 额外 `--styles-only` 全页扫描 | 存在基线失败：设置页按钮/输入框实际 13px、标签 12px，规范分别要求 14px / 13px。从未修改的 `e9a32873` 导出、构建并运行独立 fixture，取得逐字相同的失败断言；本轮项目配置目标检查通过，未修改该既有设置页。对照日志为 `browser-styles.log`、`baseline-styles.log`。 |
| CodeGraph 与 Home 绑定 | 代码索引重建、`audit --strict-all`、文档图导出及本任务 `check_projects.py --checkout` 通过；缺失的历史忽略文件恢复方式如下。 |

本轮未重载正在运行的 DSH，未调用真实第三方 API，未进行 Windows 实机或真实生产业务执行。隔离成功不等于某个第三方网关已兼容 Codex 的全部 Responses 行为。基线 CodeGraph 缺少忽略的历史认证二进制证据，已从主克隆恢复并按 `vendor/PROVENANCE.md` 核对 SHA-256，仅供引用核验，未执行该程序。
