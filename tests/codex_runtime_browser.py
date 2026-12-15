"""Actual native DSH pills and production settings, through the registered UI test entry."""
import json
import re
from playwright.sync_api import expect


def verify_codex_runtime(page, base, out):
    # The fixture keeps settings on disk between browser launches.
    reset = page.request.post(base + '/amr-test-work/api/codex-runtime/retry',
        data={'enabled':False, 'intervalSeconds':15}, headers={'x-hikwork-client':'1'})
    assert reset.ok
    page.goto(base + '/native-codex?audit=metrics')
    page.wait_for_load_state('networkidle')
    activity = page.locator('[data-composer-stat="activity"]')
    usage = page.locator('[data-composer-stat="usage"]')
    expect(activity).to_contain_text('1 轮 2 步')
    expect(usage).to_contain_text('720 tok')
    actual = page.evaluate('globalThis.__metricsFixture.actual')
    assert actual['stats']['steps'] == 2 and actual['usage']['totalTokens'] == 720
    page.screenshot(path=str(out / 'codex-metrics-native-driver.png'), full_page=True)
    page.evaluate('globalThis.__metricsFixture.sample(true)')
    expect(activity).to_contain_text('6 轮 88 步')
    expect(activity).to_contain_text('32 tok/s')
    expect(usage).to_contain_text('7.7M tok')
    expect(usage).to_contain_text('缓存命中 89%')
    meter = page.get_by_role('button', name=re.compile('上下文已用.*26%'))
    expect(meter).to_be_visible()
    page.screenshot(path=str(out / 'codex-metrics-detailed.png'), full_page=True)
    activity.get_by_role('button').click()
    expect(page.get_by_role('dialog')).to_contain_text('Codex CLI')
    expect(page.get_by_role('dialog')).to_contain_text('32 tok/s')
    page.keyboard.press('Escape')
    usage.get_by_role('button').click()
    expect(page.get_by_role('dialog')).to_contain_text('7,700,000')
    page.keyboard.press('Escape')
    meter.click()
    expect(page.get_by_role('dialog')).to_contain_text('26%')
    expect(page.get_by_role('dialog')).not_to_contain_text('系统提示')
    page.keyboard.press('Escape')
    page.evaluate('globalThis.__metricsFixture.mode("compact")')
    expect(activity).to_have_text('32 tok/s')
    expect(usage).to_have_text('缓存命中 89%')
    page.evaluate('globalThis.__metricsFixture.enabled(false)')
    expect(activity).to_have_count(0)
    expect(usage).to_have_count(0)
    page.goto(base + '/amr-test-work/?view=settings')
    section = page.locator('.codex-runtime-settings')
    expect(section).to_contain_text('PowerShell 7.6.2')
    toggle = section.get_by_role('checkbox', name='模型返回 503 时自动重试')
    expect(toggle).not_to_be_checked()
    toggle.check()
    section.get_by_text('高级重试设置').click()
    interval = section.get_by_label('初始重试间隔（秒）')
    expect(interval).to_have_value('15')
    interval.fill('23')
    section.get_by_label('支持请求去重的服务商 ID').fill('example-provider')
    section.get_by_role('button', name='保存重试设置').click()
    expect(section.get_by_role('button', name='保存重试设置')).to_be_disabled()
    page.reload()
    expect(toggle).to_be_checked()
    section.get_by_text('高级重试设置').click()
    expect(interval).to_have_value('23')
    expect(section.get_by_label('支持请求去重的服务商 ID')).to_have_value('example-provider')
    toggle.uncheck()
    expect(interval).to_have_count(0)
    section.get_by_label('版本选择').select_option('manual')
    section.get_by_label('已检测到的版本').select_option('C:\\Tools\\PowerShell\\pwsh.exe')
    section.get_by_role('button', name='保存设置').click()
    expect(section.get_by_role('status')).to_contain_text('已保存')
    page.reload()
    expect(section.get_by_label('版本选择')).to_have_value('manual')
    expect(section.get_by_label('PowerShell 路径', exact=True)).to_have_value('C:\\Tools\\PowerShell\\pwsh.exe')
    expect(section).to_contain_text('PowerShell 7.4.6')
    section.get_by_label('PowerShell 路径', exact=True).fill('C:\\missing\\pwsh.exe')
    section.get_by_role('button', name='保存设置').click()
    expect(section.get_by_role('alert')).to_contain_text('路径不可用')
    expect(section).to_contain_text('PowerShell 7.4.6')
    section.get_by_role('button', name='重新检测').click()
    expect(section.get_by_role('button', name='保存设置')).to_be_enabled()
    section.get_by_label('版本选择').select_option('auto')
    section.get_by_role('button', name='保存设置').click()
    expect(section.get_by_role('status')).to_contain_text('已保存')
    expect(section).to_contain_text('PowerShell 7.6.2')
    page.screenshot(path=str(out / 'codex-powershell-settings.png'), full_page=True)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    # Simulate the two host operating systems without installing on the browser machine.
    sample = page.request.get(base + '/amr-test-work/api/codex-runtime/status').json()
    for os, path in [('win32', r'C:\DSH\codex-cli\bin\codex.exe'), ('darwin', '/Users/test/DSH/codex-cli/bin/codex')]:
        current = dict(sample, platform=os, cli={'installable': True, 'health': 'broken' if os == 'darwin' else 'missing', **({'path': path} if os == 'darwin' else {})})
        def settings_route(route):
            route.fulfill(json={key: value for key, value in current.items() if key != 'cli'})
        def cli_route(route):
            route.fulfill(json=current['cli'])
        calls = []
        def install_route(route):
            calls.append(route.request.post_data_json)
            if len(calls) == 1:
                route.fulfill(status=409, json={'error': '安装包下载失败'})
            else:
                current['cli'] = {'path': path, 'installable': False, 'health': 'ready', 'version': '0.169.0', 'origin': 'managed'}
                route.fulfill(json=current)
        page.route('**/api/codex-runtime/settings', settings_route)
        page.route('**/api/codex-runtime/cli', cli_route)
        page.route('**/api/codex-runtime/install', install_route)
        page.reload()
        button = section.get_by_role('button', name='修复 Codex CLI' if os == 'darwin' else '安装 Codex CLI')
        button.click()
        expect(section.get_by_role('alert')).to_contain_text('安装包下载失败')
        button.click()
        expect(section).to_contain_text(path)
        expect(button).to_have_count(0)
        assert calls == [{}, {}]
        page.screenshot(path=str(out / ('codex-cli-settings-' + os + '.png')), full_page=True)
        page.unroute('**/api/codex-runtime/settings', settings_route)
        page.unroute('**/api/codex-runtime/cli', cli_route)
        page.unroute('**/api/codex-runtime/install', install_route)
    snapshot = page.request.get(base + '/amr-test-work/api/state').json()
    snapshot['runs'] = [{'id':'model-wait-run', 'todoIds': [], 'target': {'kind':'local','workspaceId':'fixture','name':'等待验收项目','path':'/fixture'}, 'state':'running', 'harness':'codex', 'modelWaiting':True, 'createdAt':1}]
    page.route('**/api/state', lambda route: route.fulfill(json=snapshot))
    page.goto(base + '/amr-test-work/?view=runs')
    expect(page.locator('.run-card').filter(has_text='等待验收项目')).to_contain_text('等待模型服务')
    page.unroute('**/api/state')
    result = {'result': 'PASS', 'viewport': page.viewport_size, 'actualNativeMetrics': actual,
              'checks': ['native replay totals', 'detailed/compact pills', 'cache and context', 'native dialogs', 'automatic and manual PowerShell', 'reload persistence', 'invalid path preserves choice', 'redetection', '503 opt-in and interval persistence', 'Windows/macOS CLI install and repair actions', 'waiting status in run history']}
    (out / 'codex-runtime-results.json').write_text(json.dumps(result, ensure_ascii=False, indent=2))
    return result
