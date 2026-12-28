---
name: release-dsh-workbench
description: 准备或发布 dsh-amr-test-work 插件。生成含运行依赖的更新包和校验清单；用户明确要求发布时才创建 GitHub Release。
---

# 工作台插件发布

在 [JokeyFrog/dsh-work](https://github.com/JokeyFrog/dsh-work) 的 Git 工作区执行，先读项目规则和[发布契约](../../../docs/plugin-updates.md)。安装或重载本机 DSH 不等于远程发布。

- **准备**：运行 `npm run release:prepare`，交付 `.runtime/plugin-releases/<版本>/` 的 ZIP 与清单。
- **发布**：核对稳定版本号和对应提交，确认 origin 指向上述 GitHub 仓库。版本与锁文件连同变更通过项目检查并合入 `develop`；再运行 `npm run release:prepare` 和 `npm run release:publish`。脚本核对当前提交已进入远端 `develop`，创建 `workbench-v<版本>` 草稿，回读 ZIP 与清单后才正式发布。使用具有仓库写权限的 GitHub 认证，报告只记录凭据引用。
- **所有发布文件上传固定限速 8000 kbit/s（1,000,000 字节/秒）**。`release:publish` 串行限速上传；手工恢复也遵守该上限。中断时先核对远端同名草稿和资产，再读取本地回执（如果已生成）；只复用字节一致的资产，不覆盖不同内容或修改已发布版本。
- 交付 Release 链接、版本、标签实际提交、ZIP SHA256 和真实验证边界；Windows 实机未验时明确标记。
- **本机安装与验收（含 Windows）**：本机安装或重排到 `link:` 方式时，正常退出 DSH 后运行 `npm run install:dsh`（Node 脚本，写入 profile 清单并同步 `pnpm-lock.yaml` 中的 `link:` 条目）。禁止用 Windows PowerShell 5.1 的 `Set-Content`、`Out-File` 或 `[Text.Encoding]::UTF8` 写 profile 的 `package.json`、`pnpm-lock.yaml`、`cordis.patch.yml`，这些入口可能写入 UTF-8 BOM，DSH 的 `readProfileManifest` 直接 `JSON.parse` 会启动崩溃。写入后核对 `package.json` 前 3 字节非 `EF BB BF` 且 `JSON.parse` 通过；脚本只自动修复 UTF-8 BOM 并保留备份，其他 JSON 损坏保留备份报错。

发布包支持 macOS/Windows 的 x64 与 ARM64，自带生产依赖；用户更新时无需 npm、pnpm 或 Python。
