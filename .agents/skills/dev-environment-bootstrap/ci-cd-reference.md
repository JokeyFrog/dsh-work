# CI/CD 与质量门禁详细参考（EI Robot 项目实例）

> **定位说明**：本文件是 SKILL.md Step 2"方案生成"阶段的产物示例。
> 每个项目执行 `dev-environment-bootstrap` Skill 时，Agent 应把 CI/CD 配置细节写入
> `docs/environment-setup/搭建方案-<YYYYMMDD>.md`，而不是修改本文件。
> 本文件仅作为"EI Robot 项目的历史参考"，供回溯对比。

## CI 流水线架构

```
push/PR → master/develop
    │
    ▼
┌─ Detect Changed Paths (dorny/paths-filter) ─┐
│  backend: platforms/business-app/backend/**   │
│  frontend: platforms/business-app/frontend/** │
│  + package.json, pnpm-lock.yaml, Makefile     │
└───────────┬──────────────┬──────────────────┘
            ▼              ▼
    ┌── Backend ──┐  ┌── Frontend ──┐
    │ pnpm install│  │ pnpm install │
    │ build types │  │ lint-incr.   │
    │ prisma gen  │  │ lint full    │
    │ lint-incr.  │  │ vitest+cov   │
    │ lint full   │  │ build        │
    │ jest+cov    │  └──────┬───────┘
    │ build       │         │
    └─────────────┘         ▼
                     ┌── E2E (Playwright) ──┐
                     │ chromium install      │
                     │ pnpm run test:e2e     │
                     └──────────────────────┘
                            │
              ┌── 任一 job 失败 ──┐
              │ Failure Logs      │
              │ → artifact 打包   │
              └──────────────────┘
```

## 增量 Lint 策略

脚本：`scripts/lint-incremental.sh`

工作原理：
1. 计算 `LINT_BASE_SHA` 与 HEAD 的 diff 文件列表
2. 过滤 `.ts`/`.tsx` 文件（排除 `src/generated/**`）
3. 仅对变更文件执行 ESLint
4. `--max-warnings` 按目标分支区分

| 目标分支 | max-warnings | GitHub Variable |
|----------|-------------|-----------------|
| master | 0（零容忍） | `CI_LINT_MAX_WARNINGS_STRICT` |
| develop/feature | 20 | `CI_LINT_MAX_WARNINGS_RELAXED` |

本地模拟 CI 行为：

```bash
git fetch origin master --depth=1
export LINT_BASE_SHA=$(git merge-base HEAD origin/master)
export LINT_INCLUDE_WORKTREE=1   # 包含未提交文件
export LINT_MAX_WARNINGS=0       # 严格模式
bash scripts/lint-incremental.sh frontend
bash scripts/lint-incremental.sh platforms/business-app/backend
```

## release-please 配置

### 文件

- `.github/workflows/release-please.yml`：workflow 定义
- `release-please-config.json`：simple 模式，维护 CHANGELOG.md
- `.release-please-manifest.json`：版本号 `".": "0.1.0"`

### 流程

```
master push
  → release-please 分析 Conventional Commits
  → 有可发布变更 → 创建/更新 Release PR（版本 bump + CHANGELOG）
  → 审核合并 Release PR
  → 自动打 tag + 创建 GitHub Release
```

### 操作命令

```bash
REPO="gll8209944/ei_robo_app"

# 查看 Release PR
gh pr list -R "$REPO" --state open --head "release-please--branches--master"

# 手动触发
gh workflow run release-please.yml -R "$REPO"

# 合并 Release PR
gh pr merge <PR_NUMBER> -R "$REPO" --merge --delete-branch

# 验证发布
gh release list -R "$REPO" --limit 5
```

## 日常开发 SOP

```bash
# 1. 创建功能分支
git checkout develop && git pull origin develop
git checkout -b feature/<功能名>

# 2. 开发 → 本地预检 → 提交
# ... 编码 ...
bash scripts/lint-incremental.sh frontend
bash scripts/lint-incremental.sh platforms/business-app/backend
make lint && make test-coverage && make build
git add . && git commit -m "feat: <变更说明>"
git push -u origin HEAD

# 3. PR → develop
gh pr create --base develop --title "feat: <变更说明>" --body "<描述>"

# 4. 发版（develop → master）
gh pr create --base master --head develop --title "chore: release" --body "集成测试通过"

# 5. release-please 自动创建 Release PR → 合并 → tag
```

## Conventional Commits 速查

| type | 说明 | 示例 |
|------|------|------|
| feat | 新功能 | `feat(frontend): add ontology relation filter` |
| fix | 缺陷修复 | `fix(backend): handle null uri in template parser` |
| refactor | 重构 | `refactor(sdk): simplify API client` |
| docs | 文档 | `docs: update CI 说明` |
| test | 测试 | `test(backend): add template service tests` |
| ci | 流水线 | `ci: add E2E job` |
| chore | 杂项 | `chore: update dependencies` |
| perf | 性能 | `perf(frontend): lazy load map component` |
| revert | 回退 | `revert: revert feat xxx` |

## CI 失败排查

| 现象 | 原因 | 处理 |
|------|------|------|
| `ESLint found too many warnings` | 增量 lint 超阈值 | 本地先跑 `lint-incremental.sh` |
| `tsc --noEmit` 报错 | Build 类型检查失败 | `make build` 本地复现 |
| `npm ci` 失败 | lockfile 缺失/不一致 | `pnpm install --frozen-lockfile` |
| Backend/Frontend 被跳过 | 变更不在对应路径 | 预期行为 |
| Actions 不触发 | 分支不是 master/develop | 推送到正确分支或创建 PR |
| 本地通过 CI 失败 | dev 不做类型检查 | 必须跑 `make build` |

## 权限与安全

### Actions 权限

```bash
# 检查
gh api "repos/$REPO/actions/permissions/workflow"

# 修复（需要 write + 允许创建 PR）
gh api -X PUT "repos/$REPO/actions/permissions/workflow" \
  -f default_workflow_permissions=write \
  -F can_approve_pull_request_reviews=true
```

### 软门禁（私有仓库无 Branch Protection 时）

1. Husky `pre-push` 禁止直接 push master/develop
2. CI 必跑全部门禁
3. 流程约束 `feature/* → develop → master`

紧急放行：`ALLOW_PROTECTED_PUSH=1 git push`
