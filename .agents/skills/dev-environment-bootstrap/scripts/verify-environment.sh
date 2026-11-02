#!/usr/bin/env bash
set -uo pipefail

# 通用开发环境验收脚本
# 自动检测项目类型并验证对应的环境是否就绪
# 用法：bash <skill-path>/scripts/verify-environment.sh [项目根目录] [--dry-run]
# --dry-run: 只打印将要检查的项，不实际执行
# DEV_CONTAINER_MODE=required: 将 Dev Container 配置存在作为必要项

DRY_RUN=0
PROJECT_ROOT="."
for arg in "$@"; do
  if [ "$arg" = "--dry-run" ]; then DRY_RUN=1
  elif [ -d "$arg" ]; then PROJECT_ROOT="$arg"
  fi
done

if [ "$DRY_RUN" -eq 1 ]; then
  echo "=== DRY-RUN 模式：以下是将要检查的项 ==="
  echo "Phase 1: Git / Node.js or Python or Go / 包管理器 / Docker / Make / gh"
  echo "Phase 2: Git 仓库 / Husky 钩子 / commitlint / PR 模板 / Monorepo / node_modules"
  echo "Phase 3: Docker daemon / Compose 文件 / 运行中容器 / 端口可达性"
  echo "Phase 4: Dev Container 配置（.devcontainer/devcontainer.json）"
  echo "Phase 5: env.example 模板 / .env.local 本地配置"
  echo "Phase 5b: .gitignore 存在 / .env.local 和 .env 已忽略"
  echo "Phase 6: CI workflow / Husky 钩子 / ESLint / Prettier / 增量 lint 脚本"
  echo "Phase 7: Makefile / Vite 配置（信息项，不计 PASS）"
  echo "Phase 8: 应用端口可达性（可选）"
  exit 0
fi

cd "$PROJECT_ROOT" || { echo "无法进入 $PROJECT_ROOT"; exit 1; }

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
NC='\033[0m'
PASS=0
FAIL=0
WARN=0

check() {
  local label="$1"; shift
  if "$@" >/dev/null 2>&1; then
    echo -e "  ${GREEN}✔${NC} $label"; ((PASS++))
  else
    echo -e "  ${RED}✘${NC} $label"; ((FAIL++))
  fi
}

warn_check() {
  local label="$1"; shift
  if "$@" >/dev/null 2>&1; then
    echo -e "  ${GREEN}✔${NC} $label"; ((PASS++))
  else
    echo -e "  ${YELLOW}⚠${NC} $label (可选)"; ((WARN++))
  fi
}

info() { echo -e "  ${CYAN}ℹ${NC} $1"; }

# ===== Phase 1: 基础工具 =====
echo "=== Phase 1: 基础工具 ==="
check "Git 已安装" git --version

# 检测语言运行时
if [ -f package.json ]; then
  check "Node.js 已安装" node --version
  if grep -q '"pnpm"' package.json 2>/dev/null || [ -f pnpm-lock.yaml ]; then
    check "pnpm 已安装" pnpm --version
  elif [ -f yarn.lock ]; then
    check "yarn 已安装" yarn --version
  else
    check "npm 已安装" npm --version
  fi
fi

if [ -f requirements.txt ] || [ -f pyproject.toml ] || [ -f Pipfile ]; then
  check "Python 已安装" python3 --version
  if [ -f pyproject.toml ] && grep -q "poetry" pyproject.toml 2>/dev/null; then
    check "Poetry 已安装" poetry --version
  elif [ -f Pipfile ]; then
    check "Pipenv 已安装" pipenv --version
  fi
fi

if [ -f go.mod ]; then
  check "Go 已安装" go version
fi

if [ -f Cargo.toml ]; then
  check "Rust/Cargo 已安装" cargo --version
fi

# 容器运行时
if ls docker-compose*.yml */docker-compose*.yml */*/docker-compose*.yml 2>/dev/null | head -1 | grep -q .; then
  check "Docker CLI 可用" docker --version
  check "Docker Compose 可用" docker compose version
  warn_check "Docker daemon 运行中" docker info
fi

warn_check "Make 已安装" make --version
warn_check "GitHub CLI (gh) 可用" gh --version

# ===== Phase 2: 仓库与 Git =====
echo ""
echo "=== Phase 2: 仓库与 Git ==="
check "当前目录是 Git 仓库" git rev-parse --is-inside-work-tree

if [ -d .husky ]; then
  check "Husky 钩子目录存在" test -d .husky
  warn_check "commit-msg 钩子存在" test -f .husky/commit-msg
  warn_check "pre-commit 钩子存在" test -f .husky/pre-commit
fi

warn_check "commitlint 配置存在" bash -c 'test -f commitlint.config.cjs || test -f commitlint.config.js || test -f commitlint.config.mjs || test -f .commitlintrc.json || test -f .commitlintrc.yml'
warn_check "PR 模板存在" bash -c 'test -f .github/PULL_REQUEST_TEMPLATE.md || test -d .github/PULL_REQUEST_TEMPLATE'

# Monorepo 检测
if [ -f pnpm-workspace.yaml ]; then
  info "检测到 pnpm Monorepo"
  check "pnpm-workspace.yaml 存在" test -f pnpm-workspace.yaml
fi
if [ -f lerna.json ]; then info "检测到 Lerna Monorepo"; fi
if [ -f nx.json ]; then info "检测到 Nx Monorepo"; fi
if [ -f turbo.json ]; then info "检测到 Turborepo"; fi

# 依赖安装检查
if [ -f package.json ]; then
  check "node_modules 已安装" test -d node_modules
fi
if [ -f requirements.txt ]; then
  warn_check "Python venv 存在" test -d .venv -o -d venv
fi

# ===== Phase 3: 中间件 =====
echo ""
echo "=== Phase 3: 中间件 ==="

if docker info >/dev/null 2>&1; then
  # 用 find 代替 ls，避免路径含空格断裂
  COMPOSE_FILES=$(find . -maxdepth 3 -name 'docker-compose*.yml' -o -name 'docker-compose*.yaml' 2>/dev/null || true)

  if [ -n "$COMPOSE_FILES" ]; then
    while IFS= read -r cf; do
      info "发现 Compose 文件: $cf"
    done <<< "$COMPOSE_FILES"

    # 检测常见服务容器
    for svc in postgres mysql mongodb redis minio neo4j rabbitmq emqx; do
      CONTAINER=$(docker ps --filter "name=$svc" --format '{{.Names}}' 2>/dev/null | head -1)
      if [ -n "$CONTAINER" ]; then
        check "$CONTAINER 运行中" docker ps --filter "name=$svc" --filter "status=running" --format '{{.Names}}' | grep -q .
      fi
    done

    # 端口可达性检测
    for port_label in "5432:PostgreSQL" "3306:MySQL" "27017:MongoDB" "6379:Redis" "9000:MinIO" "7474:Neo4j" "5672:RabbitMQ" "1883:EMQX"; do
      port="${port_label%%:*}"
      label="${port_label##*:}"
      if docker ps --format '{{.Ports}}' 2>/dev/null | grep -q ":${port}->"; then
        warn_check "$label (端口 $port) 可达" bash -c "echo > /dev/tcp/localhost/$port" 2>/dev/null
      fi
    done
  else
    info "未发现 docker-compose 文件"
  fi

  # Makefile 健康检查
  if [ -f Makefile ]; then
    if grep -q "cloud-verify" Makefile 2>/dev/null; then
      info "Makefile 包含 cloud-verify 目标，可运行 'make cloud-verify'"
    fi
  fi
else
  echo -e "  ${YELLOW}⚠${NC} Docker 未运行，跳过中间件检查"
  ((WARN++))
fi

# ===== Phase 4: 开发环境 =====
echo ""
echo "=== Phase 4: 开发环境 ==="

# 用户若选择 Dev Container 模式，配置文件存在是必要项
DEV_CONTAINER_MODE="${DEV_CONTAINER_MODE:-auto}"  # 可通过环境变量覆盖
if [ -f .devcontainer/devcontainer.json ]; then
  check "Dev Container 配置存在 (.devcontainer/devcontainer.json)" test -f .devcontainer/devcontainer.json
  info "可通过 Cmd+Shift+P → 'Dev Containers: Open Folder in Container' 使用"
elif [ "$DEV_CONTAINER_MODE" = "required" ]; then
  # 明确要求 Dev Container 但配置不存在
  echo -e "  ${RED}✘${NC} Dev Container 配置不存在（DEV_CONTAINER_MODE=required）"; ((FAIL++))
fi

# 检测其他 devcontainer 配置
while IFS= read -r dc; do
  info "发现额外 Dev Container: $dc"
done < <(find . -maxdepth 4 -name 'devcontainer.json' -not -path './.devcontainer/*' 2>/dev/null)

# ===== Phase 5: 环境变量与数据库 =====
echo ""
echo "=== Phase 5: 环境变量与数据库 ==="

# 检测 env 文件
ENV_EXAMPLES=$(find . -maxdepth 4 \( -name 'env.example' -o -name '.env.example' -o -name '.env.template' \) 2>/dev/null | head -10)
for ef in $ENV_EXAMPLES; do
  check "模板 $ef 存在" test -f "$ef"
  dir=$(dirname "$ef")
  base=$(basename "$ef")
  local_env=""  # 防止未初始化引用
  if [ "$base" = "env.example" ]; then
    local_env="$dir/.env.local"
  elif [ "$base" = ".env.example" ]; then
    local_env="$dir/.env"
  elif [ "$base" = ".env.template" ]; then
    local_env="$dir/.env"
  fi
  if [ -n "$local_env" ]; then
    warn_check "本地配置 $local_env 已创建" test -f "$local_env"
  fi
done

# ORM/迁移检测
if [ -f prisma/schema.prisma ] || find . -maxdepth 4 -name 'schema.prisma' -print -quit 2>/dev/null | grep -q .; then
  info "检测到 Prisma，迁移命令：npx prisma migrate deploy"
fi
if find . -maxdepth 3 -name 'ormconfig*' -print -quit 2>/dev/null | grep -q .; then
  info "检测到 TypeORM"
fi
if find . -maxdepth 3 -name 'alembic.ini' -print -quit 2>/dev/null | grep -q .; then
  info "检测到 Alembic"
fi

# 安全：.gitignore 应包含敏感文件
echo ""
echo "=== Phase 5b: 密钥安全 ==="
if [ -f .gitignore ]; then
  check ".gitignore 存在" test -f .gitignore
  check ".env.local 在 .gitignore 中" bash -c 'grep -qE "^\.env\.local$|^\.env\*" .gitignore'
  check ".env 在 .gitignore 中" bash -c 'grep -qE "^\.env$|^\.env\*" .gitignore'
  warn_check "node_modules 在 .gitignore 中" bash -c 'grep -q "node_modules" .gitignore'
else
  echo -e "  ${RED}✘${NC} .gitignore 不存在，存在密钥泄漏风险"; ((FAIL++))
fi

# ===== Phase 6: CI/CD =====
echo ""
echo "=== Phase 6: CI/CD ==="

if [ -d .github/workflows ]; then
  check "GitHub Actions workflow 目录存在" test -d .github/workflows
  for wf in .github/workflows/*.yml .github/workflows/*.yaml; do
    [ -f "$wf" ] && info "Workflow: $(basename "$wf")"
  done
fi

if [ -f .gitlab-ci.yml ]; then
  check "GitLab CI 配置存在" test -f .gitlab-ci.yml
fi

if [ -f Jenkinsfile ]; then
  check "Jenkinsfile 存在" test -f Jenkinsfile
fi

# 质量工具
for tool_file in ".eslintrc.js" ".eslintrc.cjs" ".eslintrc.json" "eslint.config.js" "eslint.config.mjs"; do
  if find . -maxdepth 4 -name "$tool_file" -print -quit 2>/dev/null | grep -q .; then
    info "ESLint 配置: $(find . -maxdepth 4 -name "$tool_file" 2>/dev/null | head -1)"
    break
  fi
done

for tool_file in ".prettierrc" ".prettierrc.json" ".prettierrc.js" "prettier.config.js"; do
  if find . -maxdepth 4 -name "$tool_file" -print -quit 2>/dev/null | grep -q .; then
    info "Prettier 配置已就绪"
    break
  fi
done

# 增量 lint / CI 脚本
if [ -f scripts/lint-incremental.sh ]; then
  check "增量 lint 脚本存在" test -f scripts/lint-incremental.sh
fi

# ===== Phase 7: 网络 =====
echo ""
echo "=== Phase 7: 网络配置 ==="

# Vite 代理检测（只报告是否存在，不计入必要 PASS，实际代理配置正确性需人工确认）
VITE_CONFIGS=$(find . -maxdepth 4 -name 'vite.config.*' 2>/dev/null | head -5)
for vc in $VITE_CONFIGS; do
  info "Vite 配置: $vc （代理配置是否正确需人工核查）"
done

# Makefile 目标检查
if [ -f Makefile ]; then
  check "Makefile 存在" test -f Makefile
  if grep -q "^dev:" Makefile 2>/dev/null; then
    info "可用 'make dev' 启动开发"
  fi
fi

# ===== Phase 8: 应用可达性（可选，需先启动应用）=====
echo ""
echo "=== Phase 8: 应用可达性（可选） ==="
_any_app_up=0
for port_label in "3000:App" "3001:Frontend" "3002:Backend-L3" "3003:Frontend-L3" "3010:Backend" "8080:App" "8000:App"; do
  port="${port_label%%:*}"
  label="${port_label##*:}"
  if bash -c "echo > /dev/tcp/localhost/$port" 2>/dev/null; then
    echo -e "  ${GREEN}✔${NC} $label (端口 $port) 可达"; ((PASS++))
    _any_app_up=1
  fi
done
if [ "$_any_app_up" -eq 0 ]; then
  echo -e "  ${YELLOW}⚠${NC} 无应用端口可达（应用未启动属正常，先 make dev 再重跑此检查）"; ((WARN++))
fi

# ===== 总结 =====
echo ""
echo "==========================================="
echo -e "结果：${GREEN}${PASS} 通过${NC}  ${RED}${FAIL} 失败${NC}  ${YELLOW}${WARN} 可选/跳过${NC}"
if [ "$FAIL" -gt 0 ]; then
  echo -e "${RED}存在必要项未通过，请按 SKILL.md 对应 Phase 排查${NC}"
  exit 1
else
  echo -e "${GREEN}所有必要项通过！环境就绪。${NC}"
  exit 0
fi
