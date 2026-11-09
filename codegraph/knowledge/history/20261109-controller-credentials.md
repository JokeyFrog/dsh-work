---
status: history
updated: 2026-11-09
---
# 主控 SSH 密码存储与取用

主控工作记忆原先能记录项目和登录入口，后续对话可能从历史消息再次读到原始密码。新增本机系统凭据库和项目引用，原生输入先登记再向模型提供脱敏回执，按项目核验时由后端读取密码。旧版迁移只处理本人明确要求且仍有有效记忆来源的原生输入。

使用同一业务接口，并按桌面系统自动选择 Windows 凭据管理器或 macOS 钥匙串。通过本地回归、macOS 系统凭据读写与 Electron 验证。Windows 已核对打包组件，未运行 Windows 实机。未部署到业务桌面或连接生产 SSH。[契约](../../../docs/controller-context.md)及[验证](../../../docs/verification/2026-11-09-controller-credentials.md)。

合入 develop 后的本机迁移验证发现旧图片识别、复核、事件和通知文本中还保留账号及口令组合。补充按登记来源、账号及项目凭据引用核验的脱敏步骤，兼容已经迁入凭据库的状态。原始宿主档案与备份保留。[验证记录](../../../docs/verification/2026-11-09-controller-credentials.md)
