---
status: evidence
updated: 2026-11-03
---
# 主控 Agent 本地验证

结论：PASS（实现和本地验证）；真实业务运行未开启。基线为 `d136d0b`，DSH 适配范围 `0.2.1-rc.5`。需求与边界见 [主控契约](../controller.md)。

## 已执行

| 命令或流程 | 结果 |
|---|---|
| `pnpm exec tsx --test tests/controller.test.ts` | 初轮 12/12 通过；随后增加待澄清和通道变更用例 |
| `pnpm test` | 最终后端 61/61 通过，其中主控专项 14 项 |
| `pnpm build` | TypeScript 检查与宿主、客户端、界面构建通过；最后的通道说明及紧凑对话布局也已重新构建 |
| `pnpm run test:copy` | 1/1 通过 |
| `pnpm run test:browser` + Chrome CUA | 生产构建与本地合成服务，1920×1080 和 320×800 实际渲染与操作通过 |

专项覆盖：主控项目唯一；UI/HikBot 并发串行化；宿主重载继续同一会话；来源全批校验；独立事项不误合并；跨会话补充同一待办；已完成不重开；用户习惯证据持久化；本地工具任务、云任务与无工具任务三种派发；规则快照、失效与关闭重验；待澄清不自动派发；执行容量排队；未绑定私聊/群的扫描与失败游标重试；未知启动不重发；HikBot 更换时舍弃在途结果；HTTP 严格输入边界。

原 47 项回归全部保留并通过，包括普通项目规则限制、账号隔离、Bot 回执去重、云执行协议、文档和文件访问。

## 浏览器证据

通过项目已有 `test:browser` 入口，不连接 HikLink、真实 DSH 或云端。主控配置、对话、派发使用真实 Controller 和 Workbench 逻辑，模型/worker/消息服务为合成适配器，Bot 关联为模拟返回。

已操作：配置主控模型与习惯 → 对话生成拆解待办及记忆 → 新建本地业务项目 → 选择目标并确认派发 → 验证执行中状态 → 配置包含测试、修改和工具能力的派发规则 → 保存后刷新确认仍在 → 关联模拟 HikBot → 窄屏编辑规则。

截图保存于 Git 忽略的 `.runtime/verification/controller/`：

- `desktop-chat.png`：唯一侧栏主控、持久对话、折叠的执行中事项。
- `desktop-settings.png`：模型、扫描周期、工作习惯和规则。
- `desktop-bot.png`：主控通道在线及对应说明。
- `mobile-settings.png`、`mobile-rule.png`：320 像素页面与规则编辑。

窄屏 `document.documentElement.scrollWidth === innerWidth === 320`；规则编辑同样通过；Chrome 捕获到的 error/warn 日志为空。

## 未执行与限制

- 未启用真实账号扫描、调用真实模型、创建真实 DSH 执行会话、连接真实 HikBot 或发送消息。此次 UI 写操作均为合成服务。
- 本机安装包只读核对了 `sessionController.agents.resolveAgent` 和模型选择能力；会话恢复及工具限制通过适配器回归，不冒充真实宿主端到端验收。
- 云端复用既有接口并模拟验证。此前记录的本机 SSO 证书失败未重新联调或绕过，不能声明真实云任务已可用。
- 大账号全量覆盖与模型语义归并质量未做真实压力或质量评估；接口分页、历史与批量上限见契约。
- 没有新增远端检查工作流，也没有运行真实业务写操作。

## 菜单位置调整（2026-11-03）

主控移为消息上方的同级入口，删除项目分组内旧入口；通道设置移至主控工具栏，并保持主控菜单选中。

- `pnpm build`：最终构建与类型检查通过。
- `pnpm exec tsx --test tests/auth.test.mjs`：1/1 通过，仅验证令牌本地过期判断。
- `pnpm run test:copy`：1/1 通过。
- `pnpm run test:browser` + Chrome CUA：1920×1080 合成服务验证未配置/已配置主控入口、保存配置、通道设置跳转、主控选中与返回消息通过。截图：`.runtime/verification/controller-nav/menu.png`。
- 未运行全量后端回归（本次仅导航与入口变更）；未修改认证实现、安装本机插件或复现真实账号失效。Python 环境无 Playwright，沿用已有 Chrome CUA 验证方式。
