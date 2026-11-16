---
name: release-dsh-workbench
description: 发布当前 amr-test-work DSH 插件到公司 GitLab，生成含运行依赖的更新包、校验清单和 Release。用于用户要求发布工作台插件或准备其发布包。
---

# 工作台插件发布

在 amr-test-work Git 工作区执行，先读项目 AGENTS.md 和 [发布契约](../../../docs/plugin-updates.md)。本技能发布插件包；本机 DSH 重载按用户另行授权执行。

- 用户只要求准备时执行 `pnpm run release:prepare`，交付 `.runtime/plugin-releases/<版本>/` 的 ZIP 与清单。
- 用户要求发布时，核对 package.json 的稳定版本号、本次提交及已核实的 origin/develop。版本变更连同锁文件提交；同版本已发布的不同内容需要增加版本号。
- 通过项目检查、提交推送并按仓库流程合入 develop，再执行 `pnpm run release:prepare` 和 `pnpm run release:publish`。脚本验证源码干净、制品对应当前提交且该提交已进入远端 develop，回读校验包后才创建 `workbench-v<版本>` Release。元数据沿用已有 glab 认证；报告只记录凭据引用。
- **所有发布文件上传固定限速 8000 kbit/s（1,000,000 字节/秒）**。`release:publish` 对 ZIP 和清单串行执行内置限速，手工恢复也必须保持该上限。上传沿用现有 Git 凭据管理器，元数据及回读继续使用 glab；执行规则和验证见[发布契约](../../../docs/plugin-updates.md#开发环境发布)。
- 发布中断时先读 `.runtime/plugin-releases/<版本>/published.json` 并查询远端同名 Release 和包。脚本允许复核相同字节的已有包，不覆盖不同内容。网络失败保留现场后停止本次发布，说明失败阶段。
- 以 Release 的源码提交、清单和 ZIP SHA256 回读一致为发布完成；交付 Release 链接、版本、提交和实际验证边界。Windows 实机验收由用户后续执行时，明确保留这一状态。

Mac 发布自动生成含 arm64/x64 登录组件的四目标包；其他构建机只声明实际构建的 Windows 目标。发布包自带生产依赖，用户更新时无需 npm、pnpm 或 Python。
