import json
from playwright.sync_api import expect


def verify_project_harness(page, goto, shot, checks, base):
    page.request.post(base + '/amr-test-work/api/fixture/reset', headers={'x-hikwork-client':'1'},data={})
    pid = '11111111-1111-4111-8111-111111111111'
    goto('project-settings&project=' + pid)
    harness = page.get_by_role('combobox', name='执行底座', exact=True)
    model = page.get_by_role('combobox', name='模型', exact=True)
    save = page.get_by_role('button', name='保存执行模型')
    expect(harness).to_have_value('dsh')
    model.select_option(label='固定模型 · fixture')
    save.click()
    expect(save).to_be_disabled()
    harness.select_option('codex')
    expect(model).not_to_contain_text('回顾模型')
    expect(model.locator('option:checked')).to_have_attribute('disabled', '')
    expect(save).to_be_disabled()
    expect(page.get_by_text('任务执行和项目工作对话使用 Codex CLI，复用 DSH 的 Responses 协议模型与凭据。')).to_be_visible()
    model.select_option(label='回归测试模型 · fixture')
    page.get_by_label('思考等级', exact=True).select_option('high')
    with page.expect_response('**/api/projects/assistant') as saved:
        save.click()
    assert saved.value.ok
    assert saved.value.request.post_data_json['harness'] == 'codex'
    page.reload(); page.wait_for_load_state('networkidle')
    expect(harness).to_have_value('codex')
    expect(model).to_have_value(json.dumps(['fixture', 'fixture-model'], separators=(',', ':')))
    expect(page.get_by_label('思考等级', exact=True)).to_have_value('high')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    shot('project-codex-harness')
    checks.append('legacy DSH default; incompatible model blocks save; Responses model, effort and Codex harness persist after reload')
    harness.select_option('dsh')
    expect(model).to_contain_text('固定模型')
    save.click(); expect(save).to_be_disabled()
    goto('controller')
    expect(page.get_by_role('combobox', name='执行底座', exact=True)).to_have_count(0)
    checks.append('switching back restores DSH catalog; controller configuration keeps its own model flow')
    page.goto(base + '/shell'); page.wait_for_load_state('networkidle')
    page.get_by_role('tab', name='Work', exact=True).click()
    page.get_by_role('button', name='添加项目', exact=True).click()
    frame = page.get_by_role('dialog', name='新建项目').frame_locator('iframe')
    frame.get_by_role('combobox', name='执行底座', exact=True).select_option('codex')
    frame.get_by_label('已打开的项目').select_option('algo')
    frame.get_by_label('项目执行模型').select_option(label='回归测试模型 · fixture')
    with page.expect_response('**/api/projects/create') as created:
        frame.get_by_role('button', name='创建项目', exact=True).click()
    assert created.value.ok, created.value.text()
    assert created.value.request.post_data_json['harness'] == 'codex'
    data = page.request.get(base + '/amr-test-work/api/state').json()
    assert next(p for p in data['projects'] if p['name'] == 'Algo-Test-Platform')['harness'] == 'codex'
    checks.append('creating a local project through the native Work sidebar persists the Codex harness')
