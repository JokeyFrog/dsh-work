import json
import re
from playwright.sync_api import expect


def verify_conversation_cli(page, base, out):
    choices = {
        'conversation': {'harness': 'codex', 'source': 'project', 'available': ['dsh', 'codex'], 'running': False},
        'other': {'harness': 'dsh', 'source': 'project', 'available': ['dsh', 'codex'], 'running': False},
        'task': {'harness': 'codex', 'source': 'task', 'available': ['dsh'], 'running': False, 'reason': '自动任务使用派发时的 CLI，不能在此切换'},
        'incompatible': {'harness': 'dsh', 'source': 'project', 'available': ['dsh'], 'running': False, 'reason': '当前项目模型不支持 Codex CLI，请在项目设置中选择 Responses 协议模型'},
    }
    mutations = []
    fail_next = [False]

    def respond(route):
        body = route.request.post_data_json
        selected = choices.get(body['sessionId'])
        if route.request.url.endswith('/select'):
            mutations.append(body)
            if fail_next[0]:
                fail_next[0] = False
                route.fulfill(status=400, json={'error': '模拟保存失败，原 CLI 保留'})
                return
            selected = {**selected, 'harness': body['harness'], 'source': 'conversation'}
            choices[body['sessionId']] = selected
        route.fulfill(json={'selection': selected})

    page.route(re.compile(r'.*/amr-test-work/api/sessions/harness(?:/select)?$'), respond)
    page.goto(base + '/native-codex?audit=cli')
    page.wait_for_load_state('networkidle')
    control = page.get_by_role('combobox', name='对话 CLI', exact=True)
    expect(control).to_have_value('codex')
    expect(control).to_be_enabled()
    page.get_by_label('对话草稿').fill('切换后保留的未发送内容')
    control.select_option('dsh')
    expect(control).to_have_value('dsh')
    expect(control).to_be_enabled()
    expect(page.get_by_label('对话草稿')).to_have_value('切换后保留的未发送内容')
    assert choices['other']['harness'] == 'dsh'
    control.select_option('codex')
    expect(control).to_have_value('codex')
    expect(control).to_be_enabled()
    page.reload()
    page.wait_for_load_state('networkidle')
    expect(control).to_have_value('codex')
    page.screenshot(path=str(out / 'conversation-cli-codex.png'), full_page=True)

    page.evaluate('globalThis.__cliFixture.running(true)')
    expect(control).to_be_disabled()
    expect(page.get_by_text('运行中', exact=True)).to_be_visible()
    page.evaluate('globalThis.__cliFixture.running(false)')
    expect(control).to_be_enabled()

    fail_next[0] = True
    control.select_option('dsh')
    expect(page.get_by_role('alert')).to_contain_text('模拟保存失败')
    expect(control).to_have_value('codex')
    expect(control).to_be_enabled()
    control.focus()
    control.press('d')
    expect(control).to_have_value('dsh')
    expect(control).to_be_enabled()
    page.screenshot(path=str(out / 'conversation-cli-dsh.png'), full_page=True)

    page.evaluate("globalThis.__cliFixture.select('other')")
    expect(control).to_have_value('dsh')
    page.evaluate("globalThis.__cliFixture.select('task')")
    expect(control).to_have_value('codex')
    expect(control).to_be_disabled()
    page.evaluate("globalThis.__cliFixture.select('incompatible')")
    expect(control).to_have_value('dsh')
    expect(control.locator('option[value="codex"]')).to_be_disabled()
    page.evaluate("globalThis.__cliFixture.select('controller')")
    expect(control).to_have_count(0)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    result = {'mutations': mutations, 'checks': ['CLI display', 'switch both directions', 'draft preserved', 'reload', 'keyboard', 'running lock', 'failure retains selection', 'conversation isolation', 'task lock', 'model compatibility', 'controller excluded']}
    (out / 'conversation-cli-results.json').write_text(json.dumps(result, ensure_ascii=False, indent=2))
    return result
