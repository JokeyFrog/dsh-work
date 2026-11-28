import re
from playwright.sync_api import expect

def verify_codex_header(page, base, out):
    row = dict(id="codex:00000000-0000-4000-8000-000000000001", processId="42",
               command="运行回归验证", cwd="/workspace/fixture", pid=1234, startedAt=1000,
               text="后台输出已到达", gap=False, status="running")
    row["outputLength"] = len(row["text"])
    stops = []
    def terminals(route):
        assert route.request.post_data_json["sessionId"] == "header-fixture"
        route.fulfill(json={"rows": [dict(row, text=row["text"] if route.request.post_data_json.get("observedId") == row["id"] else "")], "watching": False})
    def stop(route):
        assert route.request.post_data_json == {"sessionId": "header-fixture", "id": row["id"]}
        stops.append(True)
        row.update(status="killed", finishedAt=2000, exitCode=143)
        route.fulfill(json={"stopped": True})
    page.route("**/api/codex-runtime/terminals", terminals)
    page.route("**/api/codex-runtime/stop-terminal", stop)
    page.goto(base + "/native-codex?audit=header")
    page.get_by_role("button", name="1 个子智能体").wait_for()
    page.evaluate("window.headerFixture.start()")
    page.get_by_role("button", name="2 个子智能体").press("ArrowDown")
    page.get_by_role("treeitem", name=re.compile("原生子任务")).wait_for()
    page.get_by_text("分析员 · 执行详情", exact=True).click()
    page.get_by_text("核对回归结果", exact=True).wait_for()
    page.locator("dd").filter(has_text="等待用户回答").wait_for()
    page.evaluate("window.headerFixture.end()")
    page.get_by_text("回归已通过", exact=True).wait_for()
    page.screenshot(path=out / "codex-header-children.png")
    page.keyboard.press("Escape")
    page.get_by_role("button", name="1 个后台任务").press("ArrowDown")
    page.get_by_role("button", name="展开 运行回归验证 的实时输出").click()
    page.get_by_text("后台输出已到达", exact=True).wait_for()
    page.get_by_text(re.compile("/workspace/fixture.*PID 1234")).wait_for()
    page.screenshot(path=out / "codex-header-jobs.png")
    page.get_by_role("button", name="停止任务 运行回归验证").click()
    assert not stops
    page.get_by_role("button", name="再次点击确认停止").click()
    page.get_by_text("退出码 143", exact=True).wait_for()
    assert len(stops) == 1

    page.keyboard.press("Escape")
    goal = page.get_by_text("线程目标 · 已暂停 · 确认原生接入", exact=True)
    goal.click()
    page.get_by_text("已用 32 / 200 tokens · 用时 6 秒", exact=True).wait_for()
    page.screenshot(path=out / "codex-goal-plan.png")
    todos = page.get_by_test_id("todo-panel")
    todos.get_by_role("button").click()
    todos.get_by_text("核对构建").wait_for()
    page.evaluate("window.headerFixture.select('dsh')")
    todos.get_by_text("宿主任务").wait_for()
    page.evaluate("window.headerFixture.select('codex')")
    todos.get_by_text("核对构建").wait_for()
    page.evaluate("window.headerFixture.closeTurn(1)")
    expect(todos).to_have_count(0)
    summary = page.get_by_text("本轮已结束 · 0/1 项已确认完成", exact=True)
    summary.press("Enter")
    expect(page.get_by_text("核对构建 · 上次报告为进行中", exact=True)).to_be_visible()
    summary.locator("..").screenshot(path=out / "codex-closed-plan.png")
    return {"result": "PASS", "checks": ["subagents", "background terminal output and stop", "goal", "plan", "switch to DSH", "closed plan"]}
