#!/usr/bin/env python3
"""
将条目追加到 CHANGELOG 的 [Unreleased] 段。

Usage:
    python append_changelog.py "feat(auth): 用户登录与 JWT 验证" [--section Added] [--file CHANGELOG.md]

Examples:
    python append_changelog.py "feat(auth): 用户登录"
    python append_changelog.py "fix(api): 修正分页" --section Fixed
"""

import argparse
import re
from pathlib import Path


def find_unreleased_section(content: str) -> tuple[int, int] | None:
    """返回 [Unreleased] 段的 (start, end) 行号，基于 1 的索引。"""
    lines = content.splitlines()
    start = None
    for i, line in enumerate(lines):
        if re.match(r'^##\s+\[Unreleased\]', line.strip()):
            start = i + 1
            break
    if start is None:
        return None

    # 找到下一个 ## 开头的版本段
    end = len(lines)
    for i in range(start, len(lines)):
        if re.match(r'^##\s+\[', lines[i]):
            end = i
            break
    return (start, end)


def append_entry(content: str, entry: str, section: str = "Added") -> str:
    """在 [Unreleased] 的指定 section 下追加条目。若无该 section 则创建。"""
    lines = content.splitlines()
    pos = find_unreleased_section(content)
    if not pos:
        # 无 Unreleased 段，在文件开头插入
        new_block = [
            "## [Unreleased]",
            "",
            f"### {section}",
            f"- {entry}",
            "",
        ]
        return "\n".join(new_block) + "\n" + content

    start_idx, end_idx = pos[0] - 1, pos[1] - 1

    # 查找是否已有该 section
    section_header = f"### {section}"
    section_start = None
    for i in range(start_idx, end_idx):
        if lines[i].strip() == section_header:
            section_start = i
            break

    formatted = f"- {entry}" if not entry.startswith("-") else entry

    if section_start is not None:
        # 找到该 section 下最后一个条目，在其后插入
        insert_line = section_start + 1
        while insert_line < end_idx and lines[insert_line].strip().startswith("-"):
            insert_line += 1
        lines.insert(insert_line, formatted)
    else:
        # 在 [Unreleased] 标题后、第一个 ### 或 ## 之前插入新 section
        insert_line = start_idx + 1
        while insert_line < end_idx and not re.match(r'^###\s+', lines[insert_line]):
            if lines[insert_line].strip():
                insert_line += 1
                break
            insert_line += 1
        lines.insert(insert_line, "")
        lines.insert(insert_line + 1, section_header)
        lines.insert(insert_line + 2, formatted)
        lines.insert(insert_line + 3, "")

    return "\n".join(lines) + "\n"


def main():
    parser = argparse.ArgumentParser(description="Append entry to CHANGELOG [Unreleased]")
    parser.add_argument("entry", help="Changelog entry (e.g. feat(auth): 用户登录)")
    parser.add_argument(
        "--section",
        default="Added",
        choices=["Added", "Changed", "Deprecated", "Removed", "Fixed", "Security"],
        help="Section under [Unreleased]",
    )
    parser.add_argument("--file", default="CHANGELOG.md", help="Path to CHANGELOG file")
    args = parser.parse_args()

    path = Path(args.file)
    if not path.exists():
        content = "# Changelog\n\n## [Unreleased]\n\n"
    else:
        content = path.read_text(encoding="utf-8")

    result = append_entry(content, args.entry, args.section)
    path.write_text(result, encoding="utf-8")
    print(f"Appended to {path}: [{args.section}] {args.entry}")


if __name__ == "__main__":
    main()
