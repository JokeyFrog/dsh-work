#!/usr/bin/env python3
"""Synchronize the current project's agent bundle into the GitLab skill-hub repository."""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any


DEFAULT_REMOTE_URL = "git@iris.hikvision.com.cn:chenzhijie5/skill-hub.git"
DEFAULT_BRANCH = "main"
TARGET_AGENT_FILE_NAMES = ("AGENTS.md", "agents.md")
TARGET_SCRIPT_NAMES = ("setup-claude-agent.cmd", "setup-claude-agent.sh")
EXCLUDED_DIR_NAMES = {
    ".cache",
    ".git",
    ".mypy_cache",
    ".pytest_cache",
    ".ruff_cache",
    ".ssh",
    ".venv",
    "__pycache__",
    "node_modules",
    "venv",
}
EXCLUDED_FILE_NAMES = {".DS_Store"}
EXCLUDED_SUFFIXES = {".pyc", ".pyo"}
SKILL_SUMMARY_OVERRIDES = {
    "codegraph": "统一检索代码图谱与项目文档证据，维护可溯源的开发记录和基础数据。",
    "agent-browser": "浏览器页面操作、表单填写、截图、数据提取和本地网页验证自动化。",
    "api-design-principles": "指导接口设计与审查，覆盖资源建模、查询形态、错误处理和版本演进。",
    "building-native-ui": "指导移动端原生界面构建，覆盖路由、控件、动画、媒体和导航模式。",
    "canvas-design": "生成海报、艺术图、报告插图等静态视觉作品，并完成版式与导出。",
    "claude-api": "指导接入 Claude 接口和 Anthropic 开发工具，覆盖模型调用、流式输出和工具使用。",
    "code-review-excellence": "提供代码评审方法，关注缺陷风险、可维护性、测试缺口和反馈质量。",
    "dev-environment-bootstrap": "侦察项目技术栈并引导搭建开发测试环境，覆盖工具、容器、中间件和验证。",
    "doc-coauthoring": "引导共同编写文档、提案、技术方案和决策记录，保持结构清晰可迭代。",
    "docx": "读取、创建、编辑和校验文字处理文档，支持批注、修订和格式处理。",
    "environment-operations": "管理本地、测试、预发和生产环境上下文、租约、健康检查和部署记录。",
    "feature-ci-gate": "执行本地与远端持续集成门禁，汇总失败阶段、日志和处理建议。",
    "frontend-design": "构建或优化高质量前端界面，关注视觉层次、响应式布局和交互细节。",
    "git-feature-commit": "整理 Git 变更、更新日志和提交信息，支持按特性分批提交。",
    "gitlab-skill-hub": "同步当前项目智能体资料到 GitLab 技能中心，生成中文说明并推送变动。",
    "grill-me": "对需求、方案或设计进行逐项追问，澄清范围、约束、验收标准和风险。",
    "internal-comms": "起草内部沟通材料，适配公告、周报、计划、复盘等常见格式。",
    "mcp-builder": "指导构建模型上下文服务，设计工具接口、权限边界和外部系统集成。",
    "pdf": "读取、生成、拆分、合并、旋转和校验便携文档文件，兼顾文本和版式。",
    "phodal-auto-dev-test-gen": "为代码文件生成单元测试，覆盖关键路径、边界条件和异常分支。",
    "pptx": "读取、创建、编辑和验证演示文稿，支持内容抽取、版式生成和导出。",
    "pr": "按仓库规范创建拉取请求，整理标题、说明、测试结果和草稿状态。",
    "slack-gif-creator": "制作适合 Slack 发送的动画图，控制尺寸、帧率、循环和视觉表达。",
    "tech-architecture-review": "审查技术方案、实现和架构文档，识别风险、缺口和必须修复项。",
    "technical-launch-planner": "规划技术产品发布，覆盖发布分级、信息传达、开发者启用和指标。",
    "theme-factory": "为文档、页面、演示等产物应用主题色彩、字体和视觉风格。",
    "ui-ux-pro-max": "检索配色、字体、图表与布局资料，辅助设计选型和设计系统决策。",
    "ux-audit-runner": "依据全部用例文档执行体验审计，汇总浏览器证据、量化评分与报告。",
    "vercel-composition-patterns": "指导可扩展组件组合模式，减少布尔属性膨胀并改善复用接口。",
    "vercel-react-best-practices": "指导前端性能优化、渲染策略和数据获取模式。",
    "web-artifacts-builder": "构建复杂网页工件，使用现代前端技术组织状态、路由和组件。",
    "web-design-guidelines": "审查网页界面质量、可访问性、布局一致性和交互可用性。",
    "webapp-testing": "使用浏览器自动化验证本地网页应用，采集截图、控制台和交互结果。",
    "xlsx": "读取、创建、编辑和修复电子表格文件，支持数据处理、公式和可视化。",
}


def infer_workspace_root() -> Path:
    return Path(__file__).resolve().parents[4]


def now_label() -> str:
    return dt.datetime.now().astimezone().strftime("%Y-%m-%d %H:%M:%S %z")


def relpath(path: Path, root: Path) -> str:
    try:
        return path.resolve().relative_to(root.resolve()).as_posix()
    except ValueError:
        return path.resolve().as_posix()


def should_skip_path(path: Path) -> bool:
    if path.is_symlink():
        return True
    if path.name in EXCLUDED_FILE_NAMES:
        return True
    if path.suffix in EXCLUDED_SUFFIXES:
        return True
    return any(part in EXCLUDED_DIR_NAMES for part in path.parts)


def run(
    command: list[str],
    cwd: Path | None = None,
    env: dict[str, str] | None = None,
    check: bool = True,
) -> subprocess.CompletedProcess[str]:
    proc = subprocess.run(
        command,
        cwd=str(cwd) if cwd else None,
        env=env,
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    if check and proc.returncode != 0:
        if proc.stdout:
            print(proc.stdout, end="")
        if proc.stderr:
            print(proc.stderr, end="", file=sys.stderr)
        raise SystemExit(f"命令执行失败：{' '.join(command)}")
    return proc


def git(repo: Path, *args: str, env: dict[str, str] | None = None, check: bool = True) -> subprocess.CompletedProcess[str]:
    return run(["git", *args], cwd=repo, env=env, check=check)


def ssh_env(key_path: Path, known_hosts_path: Path) -> dict[str, str]:
    env = os.environ.copy()
    env["GIT_SSH_COMMAND"] = (
        f"ssh -i {key_path} "
        f"-o UserKnownHostsFile={known_hosts_path} "
        "-o StrictHostKeyChecking=yes"
    )
    return env


def file_digest(path: Path) -> tuple[str, int, int]:
    data = path.read_bytes()
    digest = hashlib.sha256()
    digest.update(path.name.encode("utf-8"))
    digest.update(b"\0")
    digest.update(data)
    return digest.hexdigest(), 1, len(data)


def directory_digest(root: Path) -> tuple[str, int, int]:
    digest = hashlib.sha256()
    file_count = 0
    byte_count = 0
    for path in sorted(root.rglob("*"), key=lambda p: p.relative_to(root).as_posix()):
        if not path.is_file() or should_skip_path(path):
            continue
        rel = path.relative_to(root).as_posix()
        data = path.read_bytes()
        digest.update(rel.encode("utf-8"))
        digest.update(b"\0")
        digest.update(data)
        digest.update(b"\0")
        file_count += 1
        byte_count += len(data)
    return digest.hexdigest(), file_count, byte_count


def copy_filtered(src: Path, dst: Path) -> None:
    for root, dirs, files in os.walk(src):
        root_path = Path(root)
        dirs[:] = [name for name in dirs if not should_skip_path(root_path / name)]
        rel = root_path.relative_to(src)
        target_dir = dst / rel
        target_dir.mkdir(parents=True, exist_ok=True)
        for name in files:
            source_file = root_path / name
            if should_skip_path(source_file):
                continue
            shutil.copy2(source_file, target_dir / name)


def find_agent_file(workspace_root: Path) -> Path:
    for candidate in TARGET_AGENT_FILE_NAMES:
        path = workspace_root / candidate
        if path.is_file():
            return path
    names = "、".join(TARGET_AGENT_FILE_NAMES)
    raise SystemExit(f"当前项目缺少入口文件：{names}")


def resolve_sources(workspace_root: Path) -> list[dict[str, Any]]:
    agents_dir = workspace_root / ".agents"
    if not agents_dir.is_dir():
        raise SystemExit(f"当前项目缺少目录：{agents_dir}")

    sources: list[dict[str, Any]] = [
        {
            "kind": "directory",
            "label": "智能体能力目录",
            "source": agents_dir,
            "target": ".agents",
        }
    ]

    agent_file = find_agent_file(workspace_root)
    sources.append(
        {
            "kind": "file",
            "label": "智能体入口说明",
            "source": agent_file,
            "target": agent_file.name,
        }
    )

    for script_name in TARGET_SCRIPT_NAMES:
        script_path = workspace_root / script_name
        if not script_path.is_file():
            raise SystemExit(f"当前项目缺少安装脚本：{script_path}")
        sources.append(
            {
                "kind": "file",
                "label": "智能体安装脚本",
                "source": script_path,
                "target": script_name,
            }
        )

    return sources


def build_source_manifest(workspace_root: Path, remote_url: str, sources: list[dict[str, Any]]) -> dict[str, Any]:
    entries: list[dict[str, Any]] = []
    for item in sources:
        source = item["source"]
        if item["kind"] == "directory":
            digest, file_count, byte_count = directory_digest(source)
        else:
            digest, file_count, byte_count = file_digest(source)
        entries.append(
            {
                "bytes": byte_count,
                "file_count": file_count,
                "hash": digest,
                "label": item["label"],
                "source": relpath(source, workspace_root),
                "target": item["target"],
                "type": item["kind"],
            }
        )
    return {
        "entries": entries,
        "project": workspace_root.name,
        "remote_url": remote_url,
        "skills": collect_skill_catalog(workspace_root),
        "workspace_root": str(workspace_root),
    }


def short_hash(value: str) -> str:
    return value[:12]


def md(value: Any) -> str:
    text = "" if value is None else str(value)
    return text.replace("\n", " ").replace("\r", " ").replace("|", "\\|")


def parse_skill_name(skill_md: Path) -> str:
    text = skill_md.read_text(encoding="utf-8", errors="replace")
    match = re.search(r"^name:\s*['\"]?([^'\"\n]+)", text, flags=re.MULTILINE)
    if match:
        return match.group(1).strip()
    return skill_md.parent.name


def chinese_skill_summary(skill_name: str, directory: str) -> str:
    return SKILL_SUMMARY_OVERRIDES.get(
        skill_name,
        SKILL_SUMMARY_OVERRIDES.get(directory, f"提供 `{directory}` 相关专用流程、工具约束和项目执行指引。"),
    )


def collect_skill_catalog(workspace_root: Path) -> list[dict[str, str]]:
    skills_root = workspace_root / ".agents" / "skills"
    if not skills_root.is_dir():
        return []

    catalog: list[dict[str, str]] = []
    for skill_md in sorted(skills_root.glob("*/SKILL.md"), key=lambda p: p.parent.name.lower()):
        if should_skip_path(skill_md):
            continue
        directory = skill_md.parent.name
        skill_name = parse_skill_name(skill_md)
        catalog.append(
            {
                "directory": directory,
                "name": skill_name,
                "summary": chinese_skill_summary(skill_name, directory),
            }
        )
    return catalog


def generate_readme(manifest: dict[str, Any]) -> str:
    lines: list[str] = [
        "# 技能中心",
        "",
        "本仓库由当前项目的 `gitlab-skill-hub` 技能自动维护，只发布当前项目的智能体资料。",
        "",
        "## 同步范围",
        "",
        f"- 项目名称：`{manifest['project']}`",
        f"- 源目录：`{manifest['workspace_root']}`",
        f"- 远端仓库：`{manifest['remote_url']}`",
        "- 发布分支：`main`",
        "- 凭证方式：使用当前项目 `.ssh` 中的 GitLab 密钥引用，只用于传输，不复制密钥内容。",
        "",
        "## 仓库内容",
        "",
        "| 目标路径 | 来源路径 | 类型 | 文件数 | 字节数 | 内容指纹 |",
        "| --- | --- | --- | ---: | ---: | --- |",
    ]
    for entry in manifest["entries"]:
        entry_type = "目录" if entry["type"] == "directory" else "文件"
        lines.append(
            "| "
            + " | ".join(
                [
                    md(f"`{entry['target']}`"),
                    md(f"`{entry['source']}`"),
                    entry_type,
                    str(entry["file_count"]),
                    str(entry["bytes"]),
                    md(f"`{short_hash(entry['hash'])}`"),
                ]
            )
            + " |"
        )

    lines.extend(
        [
            "",
            "## 技能列表",
            "",
            f"当前收录 `{len(manifest['skills'])}` 个技能，功能简介由同步脚本维护为中文说明。",
            "",
            "| 技能名 | 目录 | 中文功能简介 |",
            "| --- | --- | --- |",
        ]
    )
    for skill in manifest["skills"]:
        lines.append(
            "| "
            + " | ".join(
                [
                    md(f"`{skill['name']}`"),
                    md(f"`{skill['directory']}`"),
                    md(skill["summary"]),
                ]
            )
            + " |"
        )

    lines.extend(
        [
            "",
            "## 维护规则",
            "",
            "- 只同步当前项目的 `.agents/`、`AGENTS.md` 和两个安装脚本。",
            "- 不同步其他项目目录，不生成 `projects/`、`workspace/`、`manifest/` 等旧结构。",
            "- 每次同步前重建受管内容，确保远端当前树只保留本页列出的资料。",
            "- 源内容没有变化时不创建空提交。",
            "",
        ]
    )
    return "\n".join(lines)


def remove_repo_content(repo: Path) -> None:
    for child in repo.iterdir():
        if child.name == ".git":
            continue
        if child.is_dir():
            shutil.rmtree(child)
        else:
            child.unlink()


def write_payload(repo: Path, sources: list[dict[str, Any]], manifest: dict[str, Any]) -> None:
    remove_repo_content(repo)
    for item in sources:
        destination = repo / item["target"]
        if item["kind"] == "directory":
            copy_filtered(item["source"], destination)
        else:
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(item["source"], destination)
    (repo / "README.md").write_text(generate_readme(manifest), encoding="utf-8")


def remote_exists(remote_url: str, env: dict[str, str]) -> bool:
    proc = run(["git", "ls-remote", remote_url], env=env, check=False)
    return proc.returncode == 0


def ensure_git_identity(repo: Path) -> None:
    name = git(repo, "config", "--get", "user.name", check=False).stdout.strip()
    email = git(repo, "config", "--get", "user.email", check=False).stdout.strip()
    if not name:
        git(repo, "config", "user.name", "Codex Skill Hub")
    if not email:
        git(repo, "config", "user.email", "codex-skill-hub@local")


def ensure_hub_repo(repo: Path, remote_url: str, branch: str, env: dict[str, str], default_repo: Path) -> None:
    exists_remote = remote_exists(remote_url, env)

    if not exists_remote and repo.exists() and repo == default_repo:
        shutil.rmtree(repo)

    if not repo.exists():
        if exists_remote:
            repo.parent.mkdir(parents=True, exist_ok=True)
            run(["git", "clone", remote_url, str(repo)], env=env)
        else:
            repo.mkdir(parents=True)
            git(repo, "init")
            git(repo, "remote", "add", "origin", remote_url)
    elif not (repo / ".git").is_dir():
        raise SystemExit(f"目标 worktree 已存在但不是 Git 仓库：{repo}")

    current_remote = git(repo, "remote", "get-url", "origin", check=False)
    if current_remote.returncode == 0:
        if current_remote.stdout.strip() != remote_url:
            git(repo, "remote", "set-url", "origin", remote_url)
    else:
        git(repo, "remote", "add", "origin", remote_url)

    ensure_git_identity(repo)

    branch_exists = git(repo, "rev-parse", "--verify", branch, check=False).returncode == 0
    remote_branch_exists = False
    if exists_remote:
        git(repo, "fetch", "origin", env=env, check=False)
        remote_branch_exists = git(repo, "rev-parse", "--verify", f"origin/{branch}", check=False).returncode == 0

    if branch_exists:
        git(repo, "checkout", branch)
        if remote_branch_exists:
            pull = git(repo, "pull", "--ff-only", "origin", branch, env=env, check=False)
            if pull.returncode != 0:
                print(pull.stdout, end="")
                print(pull.stderr, end="", file=sys.stderr)
                raise SystemExit("本地 skill-hub worktree 无法快进，请清理后重试")
    elif remote_branch_exists:
        git(repo, "checkout", "-B", branch, f"origin/{branch}")
    else:
        git(repo, "checkout", "-B", branch)


def git_status(repo: Path) -> str:
    return git(repo, "status", "--porcelain", check=False).stdout


def summarize_status(status: str) -> tuple[str, list[str]]:
    counts = {"added": 0, "updated": 0, "removed": 0}
    details: list[str] = []
    for raw_line in status.splitlines():
        if not raw_line:
            continue
        code = raw_line[:2]
        path = raw_line[3:]
        if code == "??" or "A" in code:
            action = "新增"
            counts["added"] += 1
        elif "D" in code:
            action = "删除"
            counts["removed"] += 1
        else:
            action = "更新"
            counts["updated"] += 1
        details.append(f"{action}：{path}")
    summary = f"新增 {counts['added']}，更新 {counts['updated']}，删除 {counts['removed']}"
    return summary, details


def commit_and_push(repo: Path, branch: str, env: dict[str, str], no_push: bool) -> bool:
    git(repo, "add", "-A")
    status = git_status(repo)
    if not status.strip():
        print("未检测到 skill-hub 内容变化，不创建提交。")
        return False

    summary, details = summarize_status(status)
    print(f"变更摘要：{summary}")
    for detail in details[:80]:
        print(f"- {detail}")
    if len(details) > 80:
        print(f"- 其余 {len(details) - 80} 项已省略")

    message = f"同步当前项目智能体资料：{summary}"
    git(repo, "commit", "-m", message)
    if no_push:
        print("已创建本地提交，按参数跳过推送。")
        return True

    push = git(repo, "push", "-u", "origin", branch, env=env, check=False)
    if push.returncode != 0:
        print(push.stdout, end="")
        print(push.stderr, end="", file=sys.stderr)
        raise SystemExit("推送失败。如果 GitLab 不允许推送时创建项目，请先创建空的 skill-hub 项目后重试。")
    print(push.stdout, end="")
    print(push.stderr, end="", file=sys.stderr)
    return True


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="同步当前项目智能体资料到 GitLab skill-hub。")
    parser.add_argument("--workspace", type=Path, default=infer_workspace_root())
    parser.add_argument("--hub-repo", type=Path)
    parser.add_argument("--remote-url", default=DEFAULT_REMOTE_URL)
    parser.add_argument("--branch", default=DEFAULT_BRANCH)
    parser.add_argument("--ssh-key", type=Path)
    parser.add_argument("--known-hosts", type=Path)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--no-push", action="store_true")
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    workspace_root = args.workspace.resolve()
    default_hub_repo = (workspace_root / ".skill-hub-worktree").resolve()
    hub_repo = (args.hub_repo or default_hub_repo).resolve()
    key_path = (args.ssh_key or (workspace_root / ".ssh" / "gitlab_rsa")).resolve()
    known_hosts_path = (args.known_hosts or (workspace_root / ".ssh" / "known_hosts")).resolve()

    if not workspace_root.is_dir():
        raise SystemExit(f"当前项目目录不存在：{workspace_root}")
    if not key_path.is_file():
        raise SystemExit(f"GitLab SSH 密钥不存在：{key_path}")
    if not known_hosts_path.is_file():
        raise SystemExit(f"GitLab known_hosts 不存在：{known_hosts_path}")

    sources = resolve_sources(workspace_root)
    manifest = build_source_manifest(workspace_root, args.remote_url, sources)

    print(f"当前项目：{workspace_root}")
    print(f"本地 worktree：{hub_repo}")
    print(f"远端仓库：{args.remote_url}")
    print("发布内容：")
    for entry in manifest["entries"]:
        print(f"- {entry['source']} -> {entry['target']}（{entry['file_count']} 个文件）")

    if args.dry_run:
        with tempfile.TemporaryDirectory(prefix="skill-hub-preview-") as tmp:
            preview_repo = Path(tmp)
            write_payload(preview_repo, sources, manifest)
            preview_files = sorted(
                relpath(path, preview_repo)
                for path in preview_repo.rglob("*")
                if path.is_file()
            )
        omitted_count = max(len(preview_files) - 80, 0)
        print("试运行完成，未写入 worktree，未推送。")
        print(
            json.dumps(
                {
                    "file_count": len(preview_files),
                    "files": preview_files[:80],
                    "omitted_count": omitted_count,
                    "manifest": manifest,
                },
                ensure_ascii=False,
                indent=2,
            )
        )
        return

    env = ssh_env(key_path, known_hosts_path)
    ensure_hub_repo(hub_repo, args.remote_url, args.branch, env, default_hub_repo)
    write_payload(hub_repo, sources, manifest)
    committed = commit_and_push(hub_repo, args.branch, env, args.no_push)
    if committed:
        print(f"skill-hub 同步完成：{now_label()}")


if __name__ == "__main__":
    main()
