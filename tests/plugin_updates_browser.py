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
        version = page.get_by_label('工作台当前版本 0.2.0', exact=True)
        expect(version).to_be_visible()
        expect(version).to_have_text('v0.2.0')
        assert version.bounding_box()['height'] <= 28
        expect(page.get_by_role('dialog')).to_have_count(0)
        assert not installs or len(installs) == 2
        page.screenshot(path=str(out / ('plugin-version-' + platform + '.png')), full_page=True)
        status.update(latestVersion='0.3.0', phase='available')
        button = page.get_by_role('button', name='更新工作台至 0.3.0', exact=True)
        expect(button).to_be_visible(timeout=6000)
        expect(button).to_contain_text('新版本')
        assert button.bounding_box()['height'] <= 28
        account = page.locator('.amr-account-actions > button').first
        assert button.bounding_box()['x'] >= account.bounding_box()['x'] + account.bounding_box()['width'] - 1
        page.screenshot(path=str(out / ('plugin-update-' + platform + '.png')), full_page=True)
        button.focus()
        page.keyboard.press('Enter')
        dialog = page.get_by_role('dialog', name='工作台更新')
        expect(dialog).to_be_visible()
        expect(dialog.get_by_role('progressbar', name='更新包下载进度')).to_have_attribute('value', '20')
        expect(button).to_be_disabled()
        page.screenshot(path=str(out / ('plugin-update-progress-' + platform + '.png')), full_page=True)
        status.update(phase='installing')
        expect(dialog.get_by_role('progressbar', name='正在校验并安装')).to_be_visible(timeout=6000)
        status.update(phase='error', error='更新包校验失败，原插件未变更，请重试。')
        expect(dialog.get_by_role('alert')).to_contain_text('原插件未变更', timeout=6000)
        dialog.get_by_role('button', name='重试更新').click()
        expect(dialog.get_by_role('progressbar')).to_be_visible()
        status.update(phase='ready', error=None)
        expect(dialog).to_contain_text('已更新至 0.3.0，重启 DSH 后生效。', timeout=6000)
        confirmation = dialog.get_by_role('button', name='知道了')
        assert confirmation.evaluate("el => { const s=getComputedStyle(el); return s.borderTopStyle === 'solid' && parseFloat(s.borderTopWidth) >= 1 && s.borderTopColor !== 'rgba(0, 0, 0, 0)'; }")
        page.screenshot(path=str(out / ('plugin-update-ready-' + platform + '.png')), full_page=True)
        page.evaluate("""() => {
            const s=document.documentElement.style;
            s.setProperty('--dsw-alias-bg-layer-1','#202124');
            s.setProperty('--dsw-alias-bg-layer-2','#292a2d');
            s.setProperty('--dsw-alias-label-primary','#f1f3f4');
            s.setProperty('--dsw-alias-label-secondary','#c4c7c5');
            s.setProperty('--dsw-alias-label-tertiary','#a7aaa8');
            s.setProperty('--dsw-alias-border-l3','#5f6368');
        }""")
        assert confirmation.evaluate("el => getComputedStyle(el).backgroundColor") == 'rgb(32, 33, 36)'
        assert confirmation.evaluate("el => getComputedStyle(el).color") == 'rgb(241, 243, 244)'
        page.screenshot(path=str(out / ('plugin-update-ready-dark-' + platform + '.png')), full_page=True)
        dialog.get_by_role('button', name='知道了').click()
        expect(dialog).to_have_count(0)
        expect(page.get_by_role('button', name='工作台已更新，重启后生效')).to_be_visible()
        checks.append(platform + ': current version / compact button / username alignment / keyboard / download and install progress / failure retry / bordered confirmation / dark theme / restart notice')
    assert len(installs) == 4, installs
    assert all(item == {'version': '0.3.0'} for item in installs)
    result = {'result': 'PASS', 'viewport': page.viewport_size, 'checks': checks, 'installs': len(installs)}
    (out / 'plugin-update-results.json').write_text(json.dumps(result, ensure_ascii=False, indent=2))
    return result
