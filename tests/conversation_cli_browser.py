import json
from playwright.sync_api import expect


def verify_conversation_cli(page, base, out):
    choices = {
        'conversation': {'harness': 'codex', 'source': 'project', 'available': ['dsh', 'codex'], 'running': False},
        'other': {'harness': 'dsh', 'source': 'project', 'available': ['dsh', 'codex'], 'running': False},
        'task': {'harness': 'codex', 'source': 'task', 'available': ['dsh'], 'running': False, 'reason': '自动任务使用派发时的 CLI，不能在此切换'},
        'incompatible': {'harness': 'dsh', 'source': 'project', 'available': ['dsh'], 'running': False, 'reason': '当前对话模型不支持 Codex CLI，请在模型菜单中选择 Responses 协议模型'},
    }
    mutations = []
    fail_next = [False]

    reads = []
    def respond(route):
        body = route.request.post_data_json
        if route.request.url.endswith('/files'):
            paths = ['/fixture/示例.txt'] if choices.get(body.get('sessionId'), {}).get('harness') == 'codex' else []
            route.fulfill(json={'paths': paths})
            return
        reads.append(body)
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

    page.context.route('**/amr-test-work/api/sessions/harness**', respond)
    page.goto(base + '/native-codex?audit=cli')
    page.wait_for_load_state('networkidle')
    control = page.locator('.amr-conversation-cli-trigger')
    row = page.locator('[data-native-cli-row]')
    expect(control).to_have_text('Codex CLI')
    expect(control).to_be_enabled()
    expect(page.get_by_text('CLI', exact=True)).to_have_count(0)
    expect(page.locator('[data-composer-card] .amr-conversation-cli')).to_have_count(0)
    expect(control.locator('svg').first).to_have_attribute('aria-hidden', 'true')
    preset = row.get_by_role('button', name='标准模式', exact=True)
    box, cli_box = preset.bounding_box(), control.bounding_box()
    assert 0 <= cli_box['x'] - box['x'] - box['width'] <= 8
    assert abs(box['y'] + box['height']/2 - cli_box['y'] - cli_box['height']/2) <= 1
    styles = lambda locator: locator.evaluate('(el) => {const s=getComputedStyle(el);return {font:s.fontSize,lineHeight:s.lineHeight,height:el.getBoundingClientRect().height,border:s.borderWidth,bg:s.backgroundColor};}')
    assert styles(preset) == styles(control), (styles(preset), styles(control))

    expect(page.get_by_text('/fixture/示例.txt', exact=True)).to_be_visible()
    baseline = len(reads)
    page.wait_for_timeout(5300)
    assert len(reads) == baseline, 'idle picker should make no requests'
    choices['conversation']['harness'] = 'dsh'
    page.evaluate('globalThis.__cliFixture.updated()')
    expect(control).to_have_text('DSH')
    expect(page.get_by_text('/fixture/示例.txt', exact=True)).to_have_count(0)
    choices['conversation']['harness'] = 'codex'
    page.evaluate('globalThis.__cliFixture.updated()')
    expect(control).to_have_text('Codex CLI')

    def pick(label):
        control.click()
        menu = page.get_by_role('menu').last
        expect(menu).to_be_visible()
        menu.get_by_text(label, exact=True).click()
        expect(control).to_have_text(label)
        expect(control).to_be_enabled()

    page.get_by_label('对话草稿').fill('切换后保留的未发送内容')
    peer = page.context.new_page()
    peer.goto(page.url)
    peer_control = peer.locator('.amr-conversation-cli-trigger')
    expect(peer_control).to_have_text('Codex CLI')
    pick('DSH')
    expect(peer_control).to_have_text('DSH')
    peer.close()
    expect(page.get_by_label('对话草稿')).to_have_value('切换后保留的未发送内容')
    assert choices['other']['harness'] == 'dsh'
    pick('Codex CLI')
    page.reload()
    page.wait_for_load_state('networkidle')
    expect(control).to_have_text('Codex CLI')
    control.click()
    expect(page.get_by_role('menu').last.get_by_text('使用本机 Codex CLI 执行')).to_be_visible()
    page.screenshot(path=str(out / 'conversation-cli-native-menu.png'), full_page=True)
    page.keyboard.press('Escape')

    page.evaluate('globalThis.__cliFixture.running(true)')
    expect(control).to_be_disabled()
    expect(page.get_by_text('运行中', exact=True)).to_be_visible()
    page.evaluate('globalThis.__cliFixture.running(false)')
    expect(control).to_be_enabled()
    fail_next[0] = True
    control.click()
    page.get_by_role('menu').last.get_by_text('DSH', exact=True).click()
    expect(page.get_by_text('模拟保存失败，原 CLI 保留')).to_be_visible()
    expect(control).to_have_text('Codex CLI')
    expect(control).to_be_enabled()
    control.focus()
    control.press('Enter')
    expect(page.get_by_role('menu').last).to_be_visible()
    page.keyboard.press('Escape')
    pick('DSH')
    page.evaluate('globalThis.__cliFixture.blank(false)')
    expect(control).to_have_count(1)
    expect(control).to_have_text('DSH')
    expect(row.get_by_text('标准模式', exact=True)).to_be_visible()
    page.screenshot(path=str(out / 'conversation-cli-native-header.png'), full_page=True)
    page.evaluate("globalThis.__cliFixture.select('other')")
    expect(control).to_have_text('DSH')
    page.evaluate("globalThis.__cliFixture.select('task')")
    expect(control).to_have_text('Codex CLI')
    expect(control).to_be_disabled()
    page.evaluate("globalThis.__cliFixture.select('incompatible')")
    expect(control).to_have_text('DSH')
    control.click()
    expect(page.get_by_role('menu').last.get_by_text('Codex CLI', exact=True).locator('xpath=ancestor::button[1]')).to_be_disabled()
    page.keyboard.press('Escape')
    page.evaluate("globalThis.__cliFixture.select('controller')")
    expect(control).to_have_count(0)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    result = {'mutations': mutations, 'checks': ['right of native standard preset', 'native trigger geometry', 'native menu options', 'CLI icon', 'no prefix label', 'no composer control', 'header continuation', 'switch both directions', 'draft preserved', 'reload', 'keyboard', 'running lock', 'failure retains selection', 'conversation isolation', 'task lock', 'model compatibility', 'controller excluded']}
    (out / 'conversation-cli-results.json').write_text(json.dumps(result, ensure_ascii=False, indent=2))
    return result
