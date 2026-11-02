---
name: ux-audit-runner
description: "Generate a structured UX audit report with quantitative scores and screenshots from supplied case documents or inline scenarios. Use when the user requests an experience audit or scored report, including all provided case sources."
---

# UX Audit Runner

Automated browser-based UX evaluation. **Extracts cases from all provided documents** using format-agnostic parsing.

## Core Principle

**Multi-document, multi-format**: When the user attaches or references 2+ documents (e.g. @手动验证测试用例.md @对比分析.md), extract cases from **ALL** of them. Pass every document path to `--case-files`. The parser tries multiple header/step patterns — no single format is assumed. Do NOT use only one document.

## Browser execution boundary

For browser setup, runtime, viewport and evidence rules, read [webapp-testing](../webapp-testing/SKILL.md). This skill owns case extraction, audit scoring and the report; ordinary smoke checks and screenshots use webapp-testing directly. Use all supplied case sources, and select case IDs only when the user limits the scope.

Use the repository's configured browser entrypoint when it covers the audit. Otherwise use this skill's maintained runner, not a new temporary runner. Invoke it by its installed absolute path. Pass `--viewport-width 1920 --viewport-height 1080` unless the task specifies another viewport, and set `--output-dir` inside the project's ignored runtime evidence directory. Read the report against the actual interactions; unsupported steps and missing browser evidence remain not-run or failed, never a successful score.

## Workflow

### 1. Gather case sources

User may provide:
- **Multiple files**: `@doc1.md @doc2.md` → extract from all
- **Single file**: `--case-file path` → extract from it
- **Inline**: `--case "step 1; step 2"` → use as one case

**Always**: If user attaches or references multiple docs, pass ALL paths to the script.

### 2. Run the audit

```bash
# Multiple files — extract from ALL (user gave 2+ docs)
python3 scripts/run_ux_audit.py --url http://localhost:3002 \
  --case-files "/workspace/.../手动验证测试用例.md" "/workspace/.../对比分析.md" \
  --viewport-width 1920 --viewport-height 1080 --output-dir .runtime/ux-audit

# Single file
python3 scripts/run_ux_audit.py --url http://localhost:3002 --case-file /path/to/cases.md

# Inline
python3 scripts/run_ux_audit.py --url http://localhost:3002 --case "1. Login 2. Click Start"
```

Resolve file paths from the workspace (use Glob or the paths user attached).

### 3. Output

The selected runtime output directory contains:
- `ux-audit-report.md` — report with embedded screenshots
- `ux-audit-data.json` — raw data
- `screenshots/` — per-step PNGs

Read report + data, synthesize findings, present in Chinese.

## Case Extraction (Generic)

The parser tries these patterns in order; first match per section wins:

| Pattern | Example | Case ID |
|---------|---------|---------|
| `### 用例 X1：` | 用例 A1：完整录制 | A1 |
| `## TC01：` | TC01：PIN 登录 | TC01 |
| `### 3.2 场景一：` | 3.2 场景一：录制新任务 | 3.2 |
| `## X：` | 任意标题：子标题 | X |
| `### X：` | 子标题：描述 | X |

**Step extraction** (from section body):
- Subsection `### 步骤` / `### Steps` → numbered or bulleted list
- Code block ` ``` ` with `1. xxx` lines
- Top-level `1. xxx` or `- xxx`
- Fallback: non-empty lines as steps

**Section boundary**: Until next `##` or `###` header.

See `references/case-extraction.md` for full pattern list.

## Dependencies

**Python**: `pip install playwright && playwright install chromium`

**Node fallback** (when Python playwright unavailable):
```bash
NODE_PATH=/path/to/node_modules/.pnpm/playwright@*/node_modules node .../ux-audit-run.mjs --url URL --case-files file1.md file2.md
```

## Scoring

See `references/ux-scoring.md` for dimension weights, grade scale, report template.
