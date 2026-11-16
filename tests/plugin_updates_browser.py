"""Runs through work_surface_browser.py against the configured isolated host fixture."""
import json
from playwright.sync_api import expect


def verify_plugin_updates(page, base, out):
    status = {'currentVersion': '0.2.0', 'phase': 'idle'}
    installs = []

    def navigation(route):
        response = route.fetch()
        body = response.json()
        body['update'] = dict(status)
        route.fulfill(response=response, json=body)

    def install(route):
        installs.append(route.request.post_data_json)
        status.update(phase='downloading', downloadedBytes=20, totalBytes=100)
        route.fulfill(json=dict(status))

    page.route('**/amr-test-work/api/navigation', navigation)
    page.route('**/amr-test-work/api/updates/install', install)
    checks = []
    for platform in ['darwin', 'win32']:
        status.clear()
        status.update(currentVersion='0.2.0', phase='idle')
        page.goto(base + '/shell?platform=' + platform)
        page.wait_for_load_state('networkidle')
        expect(page.locator('.amr-account-actions')).to_be_visible()
        expect(page.locator('.amr-update-button')).to_have_count(0)
        status.update(latestVersion='0.3.0', phase='available')
        button = page.get_by_role('button', name='更新工作台至 0.3.0', exact=True)
        expect(button).to_be_visible(timeout=6000)
        expect(button).to_contain_text('新版本')
        account = page.locator('.amr-account-actions > button').first
        assert button.bounding_box()['x'] >= account.bounding_box()['x'] + account.bounding_box()['width'] - 1
        page.screenshot(path=str(out / ('plugin-update-' + platform + '.png')), full_page=True)
        button.focus()
        page.keyboard.press('Enter')
        dialog = page.get_by_role('dialog', name='工作台更新')
        expect(dialog).to_be_visible()
        expect(dialog.get_by_role('progressbar', name='更新包下载进度')).to_have_attribute('value', '20')
        expect(button).to_be_disabled()
        status.update(phase='error', error='更新包校验失败，原插件未变更，请重试。')
        expect(dialog.get_by_role('alert')).to_contain_text('原插件未变更', timeout=6000)
        dialog.get_by_role('button', name='重试更新').click()
        expect(dialog.get_by_role('progressbar')).to_be_visible()
        status.update(phase='ready', error=None)
        expect(dialog).to_contain_text('已更新至 0.3.0，重启 DSH 后生效。', timeout=6000)
        page.screenshot(path=str(out / ('plugin-update-ready-' + platform + '.png')), full_page=True)
        dialog.get_by_role('button', name='知道了').click()
        expect(dialog).to_have_count(0)
        expect(page.get_by_role('button', name='工作台已更新，重启后生效')).to_be_visible()
        checks.append(platform + ': no-update / username alignment / keyboard / progress / failure retry / restart notice')
    assert len(installs) == 4, installs
    assert all(item == {'version': '0.3.0'} for item in installs)
    result = {'result': 'PASS', 'viewport': page.viewport_size, 'checks': checks, 'installs': len(installs)}
    (out / 'plugin-update-results.json').write_text(json.dumps(result, ensure_ascii=False, indent=2))
    return result
