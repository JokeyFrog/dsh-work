---
name: dev-environment-bootstrap
description: 通用开发/测试环境搭建引导。先用可执行命令自动侦察项目技术栈，通过两轮结构化提问确认关键决策，生成并输出适配当前项目的搭建方案文档，最后逐阶段执行并验收。覆盖基础工具、Git 与分支策略、容器化中间件、Dev Container、数据库迁移、CI/CD 门禁、网络配置，直至应用可启动开发。在完成 PRD 和系统架构设计后、进入编码前使用。触发词：搭建环境、初始化环境、配置开发环境、新机器接入、环境搭建、setup environment、bootstrap。
---

# 开发环境全栈搭建 Skill

```
Step 0: 执行侦察命令 → Step 1: 两轮确认提问 → Step 2: 生成方案文档 → Step 3: 逐阶段执行与验收
```

---

## Step 0：技术侦察（执行以下命令，不要跳过）

按顺序执行，把输出整理为"项目技术画像"再进入 Step 1。

```bash
# 0-A: 语言/运行时/包管理器
cat package.json 2>/dev/null | python3 -c "import sys,json; d=json.load(sys.stdin); print('engines:', d.get('engines',{}), '\npackageManager:', d.get('packageManager',''))" || echo "无 package.json"
ls .nvmrc .node-version go.mod Cargo.toml pyproject.toml requirements.txt Pipfile 2>/dev/null

# 0-B: Monorepo 类型
ls pnpm-workspace.yaml lerna.json nx.json turbo.json 2>/dev/null

# 0-C: Docker 服务（数据库/缓存/存储）
find . -maxdepth 3 -name 'docker-compose*.yml' -o -name 'docker-compose*.yaml' 2>/dev/null

# 0-D: 环境变量模板
find . -maxdepth 4 \( -name 'env.example' -o -name '.env.example' -o -name '.env.template' \) 2>/dev/null

# 0-E: CI/CD 平台
ls .github/workflows/ .gitlab-ci.yml Jenkinsfile .circleci/ 2>/dev/null

# 0-F: Git 规范工具
ls .husky/ commitlint.config.cjs commitlint.config.js .commitlintrc.json 2>/dev/null
ls .github/PULL_REQUEST_TEMPLATE.md 2>/dev/null

# 0-G: Dev Container
find . -maxdepth 4 -name 'devcontainer.json' 2>/dev/null

# 0-H: ORM/迁移
find . -maxdepth 4 -name 'schema.prisma' -o -name 'ormconfig*' -o -name 'alembic.ini' 2>/dev/null

# 0-I: 前端构建工具 + 代理配置
find . -maxdepth 4 -name 'vite.config.*' -o -name 'next.config.*' -o -name 'webpack.config.*' 2>/dev/null | head -5

# 0-J: 部署目标
ls k8s/ Dockerfile fly.toml vercel.json Procfile 2>/dev/null

# 0-K: 本机端口占用侦察（避免 compose 启动失败）
lsof -nP -iTCP -sTCP:LISTEN | egrep ':(5432|6379|5672|15672|7474|7687|9000|9001|8080|9200|9092|8123|9090|3000) ' || true

# 0-L: ARM64 镜像兼容性侦察（Apple Silicon 必做）
docker manifest inspect nacos/nacos-server:v2.3.2 2>/dev/null | jq '.manifests[].platform' 2>/dev/null || true
```

将结果填入以下画像表后继续 Step 1：

```markdown
## 项目技术画像

| 维度           | 侦察结果 |
|----------------|----------|
| 语言/运行时     |          |
| 包管理器        |          |
| Monorepo 类型  |          |
| 前端框架        |          |
| 后端框架        |          |
| 数据库/缓存     |          |
| ORM/迁移        |          |
| 对象存储/消息   |          |
| 容器化          |          |
| Dev Container  |          |
| CI/CD 平台      |          |
| Git 规范工具    |          |
| 部署目标        |          |
```

---

## Step 1：两轮结构化确认

### 轮 1（先问，2 题，必须等用户回答再进入轮 2）

使用 AskQuestion 工具，一次展示以下 2 题：

```
题 1: 目标开发机器的操作系统？
  A. macOS (Apple Silicon M1/M2/M3)
  B. macOS (Intel x86)
  C. Ubuntu / Debian (Linux)
  D. Windows + WSL2 (Ubuntu)
  E. 其他（说明）

题 2: 容器运行时偏好？（选错会导致后续所有 Docker 命令失败）
  A. Colima（推荐，轻量，无需 Docker Desktop License）
  B. Docker Desktop
  C. Podman
  D. 已有可用的 Docker 环境，跳过安装
```

### 轮 2（根据技术画像动态生成，仅展示相关的题）

收到轮 1 答案后，使用 AskQuestion，按以下条件过滤展示：

| 条件 | 展示的题 |
|------|---------|
| 画像中有 `.devcontainer/` | 题 3: 开发模式（Dev Container / 本机直接 / 两者都配）|
| 画像中有多个层/平台 | 题 4: 本次搭建哪些层？（多选，从侦察结果动态生成选项）|
| 画像中有 `env.example` | 题 5: 数据库状态（首次初始化+迁移 / 已有实例只配连接串 / 使用云服务跳过 Docker）|
| 画像中有 CI 配置文件 | 题 6: CI/CD 配置范围（完整 / 仅本地门禁 / 仅 CI 流水线 / 跳过）|
| 仓库状态不明 | 题 7: 仓库状态（全新 / 需克隆 / 已克隆需配置 / 仅验证修复）|
| 任何情况 | 题 8: 网络环境（直连 / 需 HTTP 代理 / 企业内网需镜像源 / 不确定）|

---

## Step 2：生成方案文档

收集完两轮答案后，将方案**写入文件** `docs/environment-setup/搭建方案-<YYYYMMDD>.md`，格式如下：

```markdown
# 环境搭建方案

生成时间：<时间>
操作系统：<Step 1 答案>
容器运行时：<Step 1 答案>

## 技术画像摘要
<Step 0 结果>

## 执行计划

| Phase | 内容 | 预估时间 | 状态 |
|-------|------|---------|------|
| 1 | 基础工具安装 | 5-15 min | ⬜ |
| 2 | 仓库克隆与 Git 配置 | 3-5 min | ⬜ |
| 3 | 中间件启动（<列出服务>） | 5-10 min | ⬜ |
| 4 | Dev Container / 本机环境配置 | 5-10 min | ⬜ |
| 5 | 环境变量 + 数据库迁移 | 3-5 min | ⬜ |
| 6 | CI/CD 门禁配置 | 5-10 min | ⬜ |
| 7 | 网络与代理配置 | 2-5 min | ⬜ |
| 8 | 验收 | 3-5 min | ⬜ |

## Phase 1 具体命令（根据 OS 适配）
<此处填入适配后的命令>

## Phase 3 服务清单
<此处填入侦察到的 docker-compose 服务>

...（各 Phase 依此类推）
```

方案文档写完后，再开始 Step 3 执行。

---

## Step 3：逐阶段执行

### 执行规则

1. **顺序执行**：Phase 1→8，每阶段验证通过才继续
2. **验证前进**：每阶段后执行验证命令并展示结果
3. **失败暂停**：验证失败停下排查，更新方案文档中对应 Phase 状态为 ❌，修复后改为 ✅
4. **幂等说明**：以下操作可安全重复执行；`pnpm install`、`docker compose up -d`、迁移命令。以下操作需要先清理再执行：`colima delete`、数据卷删除。

5. **冲突治理**：若端口冲突，不得只报错退出；必须提供并执行二选一策略：  
   - A) 停止冲突容器/进程  
   - B) 统一重映射端口（并同步更新 health-check/setup 文档与脚本）

6. **子项目边界**：若仓库是大根目录但当前只搭建子项目，必须显式限定作用域（hooks/CI/脚本仅改当前子项目相关文件）。

每 Phase 执行后输出：
```
Phase N ✅/❌
- [x/] 步骤说明
验证输出：<命令结果>
```

---

### Phase 1 通用命令模板

**macOS（Homebrew 基础）**：
```bash
command -v brew || /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
brew install git make curl wget jq
```

**按语言追加**：

| 语言 | 命令 |
|------|------|
| Node.js | `brew install node@<版本> && corepack enable && corepack prepare <包管理器>@<版本> --activate` |
| Python | `brew install python@<版本> && pip install poetry` |
| Go | `brew install go@<版本>` |
| Rust | `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh` |

**容器运行时**：

| 选项 | 命令 |
|------|------|
| Colima | `brew install colima docker docker-compose && colima start --cpu 4 --memory 8 --disk 60` |
| Docker Desktop | `brew install --cask docker` |

**Ubuntu**：
```bash
sudo apt update && sudo apt install -y git make curl wget jq
sudo apt install -y docker.io docker-compose-plugin
sudo usermod -aG docker $USER  # 重新登录生效
# Node via nvm：
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.7/install.sh | bash
nvm install <版本>
```

**验证**：
```bash
git --version && node -v && <包管理器> -v && docker compose version
```

---

### Phase 3 中间件验证命令参考

| 服务类型 | 验证命令 |
|----------|---------|
| PostgreSQL | `docker exec <容器名> pg_isready -U <用户>` |
| MySQL | `docker exec <容器名> mysqladmin ping -u<用户> -p<密码>` |
| MongoDB | `docker exec <容器名> mongosh --eval "db.runCommand('ping')"` |
| Redis | `docker exec <容器名> redis-cli ping` |
| MinIO | `curl -sf http://localhost:<端口>/minio/health/live` |
| Neo4j | `docker exec <容器名> cypher-shell -u <用户> -p <密码> 'RETURN 1'` |
| RabbitMQ | `curl -sf http://localhost:<管理端口>/api/overview` |
| EMQX | `curl -sf http://localhost:<dashboard端口>/api/v5/status` |

### Phase 3 实战补强（必须执行）

1. **Apple Silicon 兼容兜底**  
   - 若镜像不支持 `linux/arm64`（如 `nacos/nacos-server:v2.3.2`），必须自动回退到兼容 tag（如 `v2.3.1-slim`）并记录原因。

2. **端口冲突自动处置**  
   - 检测到 `bind: port is already allocated` 后，必须统一 remap（如 15432/16379/18080 等）；
   - remap 后必须同步修改：
     - `infra/scripts/setup.sh`
     - `infra/scripts/health-check.sh`
     - `docs/environment-setup/搭建方案-<YYYYMMDD>.md` 中端口说明。

3. **Keycloak Realm 自动导入闭环（不可只建文件）**  
   - 必须创建 `infra/config/keycloak/realm-export.json`；
   - Keycloak 服务需配置 `start-dev --import-realm` + import volume；
   - 必须做 token 级验收：获取测试账号 token，解码后确认 `tenant_id` 与 `realm_access.roles` claim 存在。

4. **脚手架任务要“可运行”而非“占位”**  
   - Maven：必须跑 `mvn clean install -DskipTests`，且至少一个入口模块可启动日志；
   - Frontend：必须是实际 Vite/React 子包构建，不接受空脚本；
   - Python Agent：必须验证 `/health` 与 gRPC 50051 都可连通。

---

### Phase 5 ORM 迁移命令参考

| ORM | 迁移命令 |
|-----|---------|
| Prisma | `npx prisma migrate deploy` 或 `npx prisma db push` |
| TypeORM | `npx typeorm migration:run` |
| Drizzle | `npx drizzle-kit push` |
| Alembic | `alembic upgrade head` |
| Flyway | `flyway migrate` |
| Django | `python manage.py migrate` |
| Sequelize | `npx sequelize-cli db:migrate` |

---

### Phase 6 CI/CD 本地门禁验证

```bash
# GitHub Actions
ls .github/workflows/ && gh auth status

# 本地钩子
ls .husky/ && git commit -m "test bad msg" --allow-empty  # 应被拦截

# 质量三连
make lint && make test-coverage && make build
```

> 如果项目没有 `make`，必须自动降级为 `npm run lint && npm run test-coverage && npm run build`，并将“占位 echo 脚本”替换为真实检查/构建命令。

### Python 安装兼容补充

- 若 `pip install -e .` 失败（旧 pip / 非 setuptools editable 限制），必须自动回退：
  1. `pip install .`
  2. 若依赖未拉起，再执行显式依赖安装并重试启动验证。

---

## 验收总检

```bash
# 方式一：自动脚本（推荐）
bash .codex/skills/dev-environment-bootstrap/scripts/verify-environment.sh
# 预览将检查的项（不执行）
bash .codex/skills/dev-environment-bootstrap/scripts/verify-environment.sh --dry-run
# Dev Container 为必要项时
DEV_CONTAINER_MODE=required bash .codex/skills/dev-environment-bootstrap/scripts/verify-environment.sh

# 方式二：项目已有目标时
make cloud-verify   # 或 make verify
```

**手动验收清单**：
```
- [ ] 基础工具版本正确（语言、包管理器、Docker）
- [ ] 仓库已初始化，Git 钩子生效（bad commit msg 被拦截）
- [ ] .gitignore 包含 .env / .env.local，密钥不入库
- [ ] 所有中间件服务健康（docker compose ps 全部 Up）
- [ ] 开发环境（Dev Container / 本机）可用
- [ ] 数据库已迁移，无结构错误
- [ ] 本地门禁通过（lint + test + build）
- [ ] 应用可启动，端口可访问
- [ ] 创建 feature 分支可 push，CI 自动触发
```

### Phase 3 关键验收最小集（新增强制项）

- [ ] Maven 多模块 `mvn clean install -DskipTests` 成功，`amr-app` 可启动日志输出
- [ ] 三端前端子包真实构建成功（非空脚本）
- [ ] Keycloak Realm 自动导入成功，JWT 解码含 `tenant_id` 与 `realm_access.roles`
- [ ] Python Agent `/health` 正常且 gRPC `Evaluate` 可调用

---

## 参考资源

- 当前项目运行说明：`docs/environment-setup/运行说明.md`
- 当前项目基础设施详情：`docs/environment-setup/搭建方案-<YYYYMMDD>.md`（Step 2 生成）
- 当前项目 CI/CD 详情：`docs/environment-setup/CI流水线执行说明.md`
- 验收脚本用法：`bash .codex/skills/dev-environment-bootstrap/scripts/verify-environment.sh --dry-run`
