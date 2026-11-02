#!/usr/bin/env python3
"""
UX Audit Runner — Playwright-powered UX evaluation script.

Usage:
  python run_ux_audit.py --url http://localhost:3002 --case "TC001: Start recording, click Start, verify status shows Recording"
  python run_ux_audit.py --url http://localhost:3002 --case-file /path/to/test-cases.md --case-ids A1,A2,A3
  python run_ux_audit.py --url http://localhost:3002 --case-file /path/to/test-cases.md  # all cases in file
  python run_ux_audit.py --help
"""

import argparse
import json
import os
import re
import sys
import time
from datetime import datetime
from pathlib import Path

try:
    from playwright.sync_api import sync_playwright, Page, Browser
except ImportError:
    print("ERROR: playwright not installed. Run: pip install playwright && playwright install chromium")
    sys.exit(1)


# ─────────────────────────────────────────────
# CLI
# ─────────────────────────────────────────────

def parse_args():
    parser = argparse.ArgumentParser(
        description="UX Audit Runner — automated UX evaluation with screenshots and scoring",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__,
    )
    parser.add_argument("--url", required=True, help="Base URL of the web app to test")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--case", help="Inline test case description (natural language steps)")
    group.add_argument("--case-file", help="Path to a single Markdown test case file")
    group.add_argument(
        "--case-files",
        nargs="+",
        help="Paths to multiple Markdown files — extract cases from ALL of them",
    )
    parser.add_argument(
        "--case-ids",
        default="",
        help="Comma-separated IDs to run (e.g. A1,TC01,3.2). Omit to run all extracted cases.",
    )
    parser.add_argument(
        "--output-dir",
        default="",
        help="Directory for screenshots and report (default: ./ux-audit-<timestamp>)",
    )
    parser.add_argument("--headless", action="store_true", default=True, help="Run headless (default: true)")
    parser.add_argument("--no-headless", dest="headless", action="store_false", help="Run with browser visible")
    parser.add_argument("--viewport-width", type=int, default=1440)
    parser.add_argument("--viewport-height", type=int, default=900)
    parser.add_argument(
        "--slow-mo", type=int, default=300, help="Slow down actions by N ms (helps readability of screenshots)"
    )
    return parser.parse_args()


# ─────────────────────────────────────────────
# Test case parsing
# ─────────────────────────────────────────────

def parse_inline_case(description: str) -> list[dict]:
    """Convert a natural-language multi-step description into a list of step dicts."""
    lines = [l.strip() for l in description.strip().splitlines() if l.strip()]
    steps = []
    for i, line in enumerate(lines, 1):
        # Remove leading numbering if present
        line = re.sub(r"^\d+[\.\)]\s*", "", line)
        steps.append({"id": f"S{i}", "description": line})
    return [{"id": "TC-inline", "title": "Inline Test Case", "steps": steps, "raw": description}]


def parse_case_files(paths: list[str], ids_filter: list[str], source_prefix: bool = True) -> list[dict]:
    """Parse one or more Markdown files. Extract cases from ALL files using multi-format detection."""
    all_cases: list[dict] = []
    seen_ids: set[str] = set()

    for path in paths:
        stem = Path(path).stem
        prefix = f"{stem}-" if source_prefix and len(paths) > 1 else ""
        file_cases = _parse_single_file(path, ids_filter, prefix, seen_ids)
        all_cases.extend(file_cases)

    return all_cases


def _parse_single_file(
    path: str, ids_filter: list[str], id_prefix: str, seen_ids: set[str]
) -> list[dict]:
    """Parse one file with multi-format header detection. Earlier patterns take precedence."""
    text = Path(path).read_text(encoding="utf-8")
    cases: list[dict] = []

    patterns = [
        (r"(?:^|\n)### 用例 ([A-Z][0-9]+)[：:]\s*([^\n]+)", 1, 2),
        (r"(?:^|\n)## (TC[0-9]+)[：:]\s*([^\n]+)", 1, 2),
        (r"(?:^|\n)### ([0-9]+\.[0-9]+)\s+([^\n]+)", 1, 2),
        (r"(?:^|\n)## ([^#\n]+)[：:]\s*([^\n]+)", 1, 2),
        (r"(?:^|\n)### ([^#\n]+)[：:]\s*([^\n]+)", 1, 2),
    ]

    collected: list[tuple[int, str, str]] = []  # (start, case_id, title)
    used_starts: set[int] = set()

    for pat, g_id, g_title in patterns:
        for m in re.finditer(pat, text, re.MULTILINE):
            start = m.end()
            if start in used_starts:
                continue
            used_starts.add(start)
            case_id = m.group(g_id).strip()
            title = m.group(g_title).strip()
            collected.append((start, case_id, title))

    collected.sort(key=lambda x: x[0])

    for i, (start, case_id, title) in enumerate(collected):
        end = collected[i + 1][0] if i + 1 < len(collected) else len(text)
        next_sec = re.search(r"\n## ", text[start:])
        if next_sec and start + next_sec.start() < end:
            end = start + next_sec.start()

        full_id = f"{id_prefix}{case_id}" if id_prefix else case_id
        if full_id in seen_ids:
            continue
        if ids_filter and case_id not in ids_filter and full_id not in ids_filter:
            continue

        section = text[start:end].strip()
        steps = _extract_steps(section)
        if steps:
            seen_ids.add(full_id)
            cases.append({"id": full_id, "title": title, "steps": steps, "raw": section})

    if not cases and not ids_filter:
        lines = [l.strip() for l in text.splitlines() if l.strip() and not l.startswith("#")]
        steps = [{"id": f"S{i}", "description": l} for i, l in enumerate(lines, 1)]
        cases.append({"id": f"{id_prefix}TC-file", "title": Path(path).stem, "steps": steps, "raw": text})

    return cases


def _extract_steps(section: str) -> list[dict]:
    """Extract steps from section: ### 步骤 subsection, ``` blocks, numbered/bulleted lists."""
    # Prefer ### 步骤 / ### Steps subsection
    steps_block = re.search(r"###\s*(?:步骤|Steps)\s*\n([\s\S]+?)(?=\n###|\n##|\Z)", section)
    if steps_block:
        section = steps_block.group(1)

    # Extract from ``` code block if present
    code_block = re.search(r"```[^\n]*\n([\s\S]+?)```", section)
    if code_block:
        section = code_block.group(1)

    lines = section.splitlines()
    steps = []
    step_num = 0
    for line in lines:
        line = line.strip()
        if not line or re.match(r"^[-]{3,}$", line):
            continue
        m = re.match(r"^(\d+)[.\)]\s+(.+)", line)
        if m:
            step_num += 1
            steps.append({"id": f"S{m.group(1)}", "description": m.group(2)})
            continue
        m = re.match(r"^[-*]\s+(.+)", line)
        if m:
            step_num += 1
            steps.append({"id": f"S{step_num}", "description": m.group(1)})
            continue
    if not steps:
        for i, line in enumerate(lines, 1):
            if line.strip() and not line.startswith("|"):
                steps.append({"id": f"S{i}", "description": line.strip()})
    return steps


# ─────────────────────────────────────────────
# Playwright execution
# ─────────────────────────────────────────────

class StepResult:
    def __init__(self, step_id: str, description: str):
        self.step_id = step_id
        self.description = description
        self.screenshot: str | None = None
        self.status: str = "pending"   # pending | pass | fail | skip
        self.duration_ms: int = 0
        self.error: str | None = None
        self.ux_notes: list[str] = []
        self.metrics: dict = {}


class CaseResult:
    def __init__(self, case_id: str, title: str):
        self.case_id = case_id
        self.title = title
        self.steps: list[StepResult] = []
        self.start_time: float = 0
        self.end_time: float = 0
        self.total_steps: int = 0
        self.click_count: int = 0
        self.navigation_count: int = 0
        self.first_interaction_ms: int = 0

    @property
    def passed(self) -> bool:
        return all(s.status in ("pass", "skip") for s in self.steps)

    @property
    def duration_s(self) -> float:
        return round(self.end_time - self.start_time, 2)


def run_case(page: Page, case: dict, output_dir: Path, base_url: str) -> CaseResult:
    result = CaseResult(case["id"], case["title"])
    result.start_time = time.time()
    result.total_steps = len(case["steps"])

    # Navigate to base URL at case start
    try:
        page.goto(base_url)
        page.wait_for_load_state("networkidle", timeout=15000)
    except Exception as e:
        pass  # Proceed even if networkidle times out

    first_interaction = True
    click_count = 0
    nav_count = 0

    for step in case["steps"]:
        sr = StepResult(step["id"], step["description"])
        t0 = time.time()
        desc = step["description"]

        try:
            screenshot_path = _take_screenshot(page, output_dir, case["id"], step["id"], "before")
            sr.screenshot = screenshot_path

            # Interpret step and perform action
            action_result = _interpret_and_act(page, desc, base_url)
            click_count += action_result.get("clicks", 0)
            nav_count += action_result.get("navigations", 0)

            if first_interaction and action_result.get("clicks", 0) > 0:
                result.first_interaction_ms = int((time.time() - result.start_time) * 1000)
                first_interaction = False

            # After-action screenshot
            time.sleep(0.4)
            screenshot_after = _take_screenshot(page, output_dir, case["id"], step["id"], "after")
            sr.screenshot = screenshot_after  # prefer after-action screenshot

            sr.status = "pass"
            sr.ux_notes = _collect_ux_notes(page, desc)

        except Exception as e:
            sr.status = "fail"
            sr.error = str(e)
            try:
                sr.screenshot = _take_screenshot(page, output_dir, case["id"], step["id"], "error")
            except Exception:
                pass

        sr.duration_ms = int((time.time() - t0) * 1000)
        result.steps.append(sr)

    result.click_count = click_count
    result.navigation_count = nav_count
    result.end_time = time.time()
    return result


def _take_screenshot(page: Page, output_dir: Path, case_id: str, step_id: str, label: str) -> str:
    fname = f"{case_id}_{step_id}_{label}.png"
    path = output_dir / "screenshots" / fname
    path.parent.mkdir(parents=True, exist_ok=True)
    page.screenshot(path=str(path), full_page=False)
    return str(path)


def _interpret_and_act(page: Page, description: str, base_url: str) -> dict:
    """
    Heuristic NLP-lite interpreter: map natural language step descriptions
    to Playwright actions. assistant (the caller) is expected to add richer
    interpretation by injecting pre-resolved selectors in the step description.

    Supported patterns:
      - "navigate to /path" or "go to /path"
      - "click [text or selector]"
      - "fill [selector] with [value]"  or  "type [value] in [selector]"
      - "wait for [selector or text]"
      - "verify [condition]" — takes screenshot only (verification is AI-reviewed)
      - "screenshot" — explicit capture step
    """
    desc_lower = description.lower()
    result = {"clicks": 0, "navigations": 0}

    # Navigate
    if any(kw in desc_lower for kw in ("navigate to", "go to", "访问", "打开", "导航到")):
        path_match = re.search(r"(?:navigate to|go to|访问|打开|导航到)\s+([^\s，。]+)", desc_lower)
        if path_match:
            path = path_match.group(1)
            url = path if path.startswith("http") else f"{base_url.rstrip('/')}/{path.lstrip('/')}"
            page.goto(url)
            page.wait_for_load_state("networkidle", timeout=10000)
            result["navigations"] += 1
        return result

    # Click
    click_match = re.search(r"(?:click|点击|单击)\s+[「『【\"]?([^」』】\"]+)[」』】\"]?", description, re.IGNORECASE)
    if click_match:
        target = click_match.group(1).strip()
        _smart_click(page, target)
        result["clicks"] += 1
        return result

    # Fill / type
    fill_match = re.search(
        r"(?:fill|type|input|输入|填写)\s+[「『【\"]?([^」』】\"]+)[」』】\"]?\s+(?:with|in|into|为|值为)\s+[「『【\"]?([^」』】\"]+)[」』】\"]?",
        description,
        re.IGNORECASE,
    )
    if fill_match:
        selector, value = fill_match.group(1).strip(), fill_match.group(2).strip()
        el = page.locator(f"text={selector}").first
        if el.count() == 0:
            el = page.locator(selector).first
        el.fill(value)
        return result

    # Wait
    wait_match = re.search(r"(?:wait for|等待)\s+[「『【\"]?([^」』】\"]+)[」』】\"]?", description, re.IGNORECASE)
    if wait_match:
        target = wait_match.group(1).strip()
        try:
            page.wait_for_selector(f"text={target}", timeout=8000)
        except Exception:
            try:
                page.wait_for_selector(target, timeout=8000)
            except Exception:
                pass
        return result

    # Verify / assert — just take screenshot, AI reviews it
    if any(kw in desc_lower for kw in ("verify", "check", "assert", "验证", "确认", "检查")):
        return result  # Screenshot already taken before action

    # Default: attempt to find and click the most prominent element mentioned
    words = re.findall(r"[\u4e00-\u9fff\w]{2,}", description)
    for word in words:
        try:
            el = page.get_by_text(word, exact=False).first
            if el.is_visible(timeout=1500):
                el.click()
                result["clicks"] += 1
                return result
        except Exception:
            continue

    return result


def _smart_click(page: Page, target: str):
    """Try multiple strategies to click an element."""
    strategies = [
        lambda: page.get_by_role("button", name=target).click(timeout=5000),
        lambda: page.get_by_text(target, exact=True).click(timeout=5000),
        lambda: page.get_by_text(target, exact=False).first.click(timeout=5000),
        lambda: page.locator(f"[aria-label*='{target}']").first.click(timeout=5000),
        lambda: page.locator(target).first.click(timeout=5000),
    ]
    for s in strategies:
        try:
            s()
            return
        except Exception:
            continue
    raise Exception(f"Could not click target: '{target}'")


def _collect_ux_notes(page: Page, step_description: str) -> list[str]:
    """Lightweight DOM heuristics for instant UX observations."""
    notes = []
    try:
        # Check for loading spinners still visible (slow feedback)
        spinners = page.locator("[class*='spin'], [class*='loading'], [data-testid*='loading']").count()
        if spinners > 0:
            notes.append("⚠️ 页面仍有加载指示器，反馈可能延迟")

        # Check for very small buttons (touch target issue)
        small_btns = page.evaluate("""() => {
            const btns = [...document.querySelectorAll('button, [role="button"]')];
            return btns.filter(b => {
                const r = b.getBoundingClientRect();
                return r.width > 0 && r.height > 0 && (r.width < 32 || r.height < 32);
            }).length;
        }""")
        if small_btns > 0:
            notes.append(f"⚠️ 发现 {small_btns} 个触控目标过小（<32px），影响点击精准度")

        # Check modal / overlay present
        modals = page.locator("[role='dialog'], [class*='modal'], [class*='Modal']").count()
        if modals > 0:
            notes.append("ℹ️ 当前有弹窗/对话框显示")

        # Check error messages
        errors = page.locator("[class*='error'], [class*='Error'], [role='alert']").count()
        if errors > 0:
            notes.append(f"❌ 检测到 {errors} 处错误提示元素")

    except Exception:
        pass
    return notes


# ─────────────────────────────────────────────
# UX Scoring
# ─────────────────────────────────────────────

def score_case(result: CaseResult) -> dict:
    """
    Compute quantitative UX metrics for a single test case.
    See references/ux-scoring.md for rubric details.
    """
    total = len(result.steps)
    passed = sum(1 for s in result.steps if s.status == "pass")
    failed = sum(1 for s in result.steps if s.status == "fail")

    completion_rate = round(passed / total * 100, 1) if total else 0

    # Step efficiency: fewer total steps to complete goal = higher score
    # Baseline: <=5 steps = excellent, 6-8 = good, 9-12 = fair, >12 = poor
    step_score = 100 if total <= 5 else 85 if total <= 8 else 65 if total <= 12 else 40

    # Interaction load: total clicks + navigations
    interaction_load = result.click_count + result.navigation_count
    interaction_score = 100 if interaction_load <= 3 else 80 if interaction_load <= 6 else 60 if interaction_load <= 10 else 35

    # Duration score: total time in seconds
    dur = result.duration_s
    time_score = 100 if dur <= 10 else 85 if dur <= 20 else 65 if dur <= 40 else 40

    # UX warning penalty: each DOM-heuristic warning = -5 pts (max -30)
    warning_count = sum(len(s.ux_notes) for s in result.steps)
    warning_penalty = min(warning_count * 5, 30)

    # Error penalty
    error_penalty = failed * 15

    overall = max(
        0,
        round(
            completion_rate * 0.35
            + step_score * 0.20
            + interaction_score * 0.20
            + time_score * 0.10
            + (100 - warning_penalty) * 0.10
            + (100 - error_penalty) * 0.05,
            1,
        ),
    )

    return {
        "completion_rate": completion_rate,
        "step_efficiency_score": step_score,
        "interaction_load_score": interaction_score,
        "time_efficiency_score": time_score,
        "warning_penalty": warning_penalty,
        "error_penalty": error_penalty,
        "overall_score": overall,
        "total_steps": total,
        "passed_steps": passed,
        "failed_steps": failed,
        "total_clicks": result.click_count,
        "total_navigations": result.navigation_count,
        "duration_s": result.duration_s,
        "first_interaction_ms": result.first_interaction_ms,
    }


def grade(score: float) -> str:
    if score >= 90:
        return "A 优秀"
    if score >= 75:
        return "B 良好"
    if score >= 60:
        return "C 及格"
    if score >= 40:
        return "D 待改进"
    return "F 较差"


# ─────────────────────────────────────────────
# Report generation
# ─────────────────────────────────────────────

REPORT_TEMPLATE = """# UX 体验审计报告

> 生成时间：{timestamp}
> 目标应用：{url}
> 测试用例数：{case_count}
> 整体通过率：{overall_pass_rate}%

---

## 执行摘要

| 维度 | 结果 |
|------|------|
| 用例总数 | {case_count} |
| 全部通过 | {all_pass} |
| 有失败步骤 | {has_fail} |
| 平均综合评分 | {avg_score} / 100 ({avg_grade}) |
| 平均完成步骤数 | {avg_steps} 步 |
| 平均操作时长 | {avg_duration}s |

---

{case_sections}

---

## UX 综合建议

{recommendations}

---

*本报告由 ux-audit-runner 自动生成。截图存放于 `{screenshot_dir}`。*
"""

CASE_SECTION_TEMPLATE = """## {case_id}：{title}

**状态：** {status_badge}  
**综合评分：** {overall_score} / 100（{grade}）  
**完成率：** {completion_rate}%  
**操作时长：** {duration_s}s  
**交互次数：** 点击 {total_clicks} 次，页面跳转 {total_navigations} 次  
**效率：** 共 {total_steps} 步完成目标  

### 步骤详情

{step_rows}

### 评分明细

| 指标 | 分数 | 说明 |
|------|------|------|
| 完成率 | {completion_rate}% | 步骤通过百分比 |
| 步骤效率 | {step_score}/100 | 步骤数越少分越高 |
| 交互负担 | {interaction_score}/100 | 点击+跳转越少分越高 |
| 时间效率 | {time_score}/100 | 完成越快分越高 |
| DOM 健康度 | -{warning_penalty}pts | 检测到的 UX 告警数 |
| 错误惩罚 | -{error_penalty}pts | 失败步骤数 × 15 |

"""

STEP_ROW_TEMPLATE = """#### {step_id}｜{description}

- **状态：** {status}
- **耗时：** {duration_ms}ms
{screenshot_line}{error_line}{notes_block}
"""


def build_report(results: list[CaseResult], scores: list[dict], output_dir: Path, base_url: str) -> str:
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    case_count = len(results)
    all_pass = sum(1 for r in results if r.passed)
    has_fail = case_count - all_pass
    overall_pass_rate = round(all_pass / case_count * 100, 1) if case_count else 0
    avg_score = round(sum(s["overall_score"] for s in scores) / len(scores), 1) if scores else 0
    avg_steps = round(sum(r.total_steps for r in results) / case_count, 1) if case_count else 0
    avg_duration = round(sum(r.duration_s for r in results) / case_count, 1) if case_count else 0

    case_sections = ""
    for result, score in zip(results, scores):
        step_rows = ""
        for step in result.steps:
            rel_screenshot = (
                os.path.relpath(step.screenshot, output_dir) if step.screenshot else None
            )
            screenshot_line = f"- **截图：** ![{step.step_id}]({rel_screenshot})\n" if rel_screenshot else ""
            error_line = f"- **错误：** `{step.error}`\n" if step.error else ""
            notes_lines = "\n".join(f"  - {n}" for n in step.ux_notes)
            notes_block = f"- **UX 观察：**\n{notes_lines}\n" if step.ux_notes else ""
            status_icon = {"pass": "✅ 通过", "fail": "❌ 失败", "skip": "⏭ 跳过", "pending": "⏳"}.get(
                step.status, step.status
            )
            step_rows += STEP_ROW_TEMPLATE.format(
                step_id=step.step_id,
                description=step.description,
                status=status_icon,
                duration_ms=step.duration_ms,
                screenshot_line=screenshot_line,
                error_line=error_line,
                notes_block=notes_block,
            )

        case_sections += CASE_SECTION_TEMPLATE.format(
            case_id=result.case_id,
            title=result.title,
            status_badge="✅ 全部通过" if result.passed else "❌ 有步骤失败",
            overall_score=score["overall_score"],
            grade=grade(score["overall_score"]),
            completion_rate=score["completion_rate"],
            duration_s=score["duration_s"],
            total_clicks=score["total_clicks"],
            total_navigations=score["total_navigations"],
            total_steps=score["total_steps"],
            step_rows=step_rows,
            step_score=score["step_efficiency_score"],
            interaction_score=score["interaction_load_score"],
            time_score=score["time_efficiency_score"],
            warning_penalty=score["warning_penalty"],
            error_penalty=score["error_penalty"],
        )

    recommendations = _generate_recommendations(results, scores)

    return REPORT_TEMPLATE.format(
        timestamp=timestamp,
        url=base_url,
        case_count=case_count,
        overall_pass_rate=overall_pass_rate,
        all_pass=all_pass,
        has_fail=has_fail,
        avg_score=avg_score,
        avg_grade=grade(avg_score),
        avg_steps=avg_steps,
        avg_duration=avg_duration,
        case_sections=case_sections,
        recommendations=recommendations,
        screenshot_dir=str(output_dir / "screenshots"),
    )


def _generate_recommendations(results: list[CaseResult], scores: list[dict]) -> str:
    recs = []

    total_warnings = sum(s["warning_penalty"] // 5 for s in scores)
    if total_warnings > 3:
        recs.append(f"- **加载反馈改善**：共检测到 {total_warnings} 次 DOM 告警（加载指示器残留、小触控目标等），建议优化加载状态清除时机和按钮尺寸")

    avg_clicks = sum(s["total_clicks"] for s in scores) / len(scores) if scores else 0
    if avg_clicks > 6:
        recs.append(f"- **减少交互步骤**：平均每用例需要 {avg_clicks:.1f} 次点击，建议合并相关操作或提供快捷入口")

    avg_steps = sum(s["total_steps"] for s in scores) / len(scores) if scores else 0
    if avg_steps > 8:
        recs.append(f"- **流程优化**：平均 {avg_steps:.1f} 步完成目标，流程偏长，建议精简关键路径")

    failed_cases = [r for r in results if not r.passed]
    if failed_cases:
        ids = ", ".join(r.case_id for r in failed_cases)
        recs.append(f"- **修复失败用例**：{ids} 存在执行失败步骤，需检查对应选择器或交互逻辑")

    low_score_cases = [(r, s) for r, s in zip(results, scores) if s["overall_score"] < 60]
    for r, s in low_score_cases:
        recs.append(f"- **重点优化 {r.case_id}**（评分 {s['overall_score']}）：{r.title}")

    if not recs:
        recs.append("- ✅ 整体体验良好，未发现明显 UX 问题")

    return "\n".join(recs)


# ─────────────────────────────────────────────
# Main
# ─────────────────────────────────────────────

def main():
    args = parse_args()

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    output_dir = Path(args.output_dir) if args.output_dir else Path(f"ux-audit-{timestamp}")
    output_dir.mkdir(parents=True, exist_ok=True)

    # Parse test cases
    ids_filter = [x.strip() for x in args.case_ids.split(",") if x.strip()]
    if args.case:
        cases = parse_inline_case(args.case)
    elif args.case_files:
        cases = parse_case_files(args.case_files, ids_filter)
    else:
        cases = parse_case_files([args.case_file], ids_filter)

    if not cases:
        print("ERROR: No test cases found. Check --case / --case-file / --case-files and --case-ids.")
        sys.exit(1)

    print(f"📋 Found {len(cases)} test case(s). Output dir: {output_dir}")

    results: list[CaseResult] = []
    scores: list[dict] = []

    with sync_playwright() as pw:
        browser: Browser = pw.chromium.launch(
            headless=args.headless,
            slow_mo=args.slow_mo,
        )
        context = browser.new_context(
            viewport={"width": args.viewport_width, "height": args.viewport_height},
            user_agent="Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        )
        page = context.new_page()

        for case in cases:
            print(f"\n▶  Running: {case['id']} — {case['title']}")
            result = run_case(page, case, output_dir, args.url)
            score = score_case(result)
            results.append(result)
            scores.append(score)

            status = "✅ PASS" if result.passed else "❌ FAIL"
            print(f"   {status} | Score: {score['overall_score']}/100 ({grade(score['overall_score'])}) | {result.total_steps} steps | {result.duration_s}s")

        browser.close()

    # Write report
    report = build_report(results, scores, output_dir, args.url)
    report_path = output_dir / "ux-audit-report.md"
    report_path.write_text(report, encoding="utf-8")

    # Write JSON data
    json_data = [
        {
            "case_id": r.case_id,
            "title": r.title,
            "passed": r.passed,
            "score": s,
            "steps": [
                {
                    "id": st.step_id,
                    "description": st.description,
                    "status": st.status,
                    "duration_ms": st.duration_ms,
                    "screenshot": st.screenshot,
                    "ux_notes": st.ux_notes,
                    "error": st.error,
                }
                for st in r.steps
            ],
        }
        for r, s in zip(results, scores)
    ]
    (output_dir / "ux-audit-data.json").write_text(json.dumps(json_data, ensure_ascii=False, indent=2))

    print(f"\n✅ Report written to: {report_path}")
    print(f"📁 Screenshots: {output_dir / 'screenshots'}")
    print(f"📊 JSON data:   {output_dir / 'ux-audit-data.json'}")

    # Exit with non-zero if any case failed
    sys.exit(0 if all(r.passed for r in results) else 1)


if __name__ == "__main__":
    main()
