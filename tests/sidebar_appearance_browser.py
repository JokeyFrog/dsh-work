"""Sidebar appearance regression through the configured isolated host fixture."""
import json
from playwright.sync_api import expect


def verify_sidebar_appearance(page, base, out):
    latest_version = None

    def rgb(value):
        return 'rgb(' + ', '.join(str(int(value[i:i + 2], 16)) for i in (1, 3, 5)) + ')'

    def navigation(route):
        response = route.fetch()
        body = response.json()
        body['update'] = {'currentVersion': '0.3.3', 'phase': 'idle'}
        if latest_version:
            body['update'].update(latestVersion=latest_version, phase='available')
        route.fulfill(json=body)

    page.route('**/amr-test-work/api/navigation', navigation)
    page.goto(base + '/shell', wait_until='networkidle')
    tree = page.get_by_role('region', name='项目工作区')
    project = tree.get_by_role('button', name='设备接入回归', exact=True)
    summary = page.locator('.amr-project-summary')
    row = page.locator('.amr-account-actions')
    settings = row.get_by_role('button', name='工作台设置', exact=True)
    version = row.locator('.amr-update-button')
    expect(settings).to_be_visible()
    expect(row.get_by_role('button', name='退出登录', exact=True)).to_have_count(0)
    expect(page.get_by_label('工作台当前版本 0.3.3，检查并更新到最新版', exact=True)).to_be_visible()
    themes = [
        ('light', '#ffffff', '#0f1115', '#61666b', '#d5d9df', '#e9edf3'),
        ('dark', '#26282c', '#f5f5f5', '#c4c6ca', '#57595d', '#36383c'),
        ('light-again', '#ffffff', '#0f1115', '#61666b', '#d5d9df', '#e9edf3'),
    ]
    checks = []
    for theme, surface, primary, secondary, border, hover in themes:
        project.focus()
        page.evaluate('''colors => {
            const style = document.documentElement.style;
            for (const [key, value] of Object.entries(colors))
                style.setProperty('--dsw-alias-' + key, value);
        }''', {'bg-layer-1': surface, 'bg-base': surface, 'label-primary': primary,
               'label-secondary': secondary, 'border-l2': border, 'border-l3': border,
               'interactive-bg-hover': hover})
        project.hover()
        expect(summary).to_be_visible()
        expect(summary).to_contain_text('/example/device-tests')
        expect(summary).to_contain_text('次对话')
        expect(summary).to_contain_text('待确认')
        page.screenshot(path=str(out / ('sidebar-appearance-' + theme + '.png')), full_page=True)
        assert summary.evaluate('(e) => getComputedStyle(e.parentElement).backgroundColor') == rgb(surface), theme
        expect(summary.locator('strong')).to_have_css('color', rgb(primary))
        expect(summary).to_have_css('color', rgb(secondary))
        expect(summary.locator('..')).to_have_css('border-top-color', rgb(border))
        expect(version).to_have_css('border-top-style', 'solid')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        checks.append(theme + ': project surface, text and border; no overflow')

    for latest_version in [None, '0.3.4']:
        page.reload(wait_until='networkidle')
        expect(settings).to_be_visible()
        expect(version).to_be_visible()
        boxes = [item.bounding_box() for item in [settings, version]]
        centers = [box['y'] + box['height'] / 2 for box in boxes]
        assert max(centers) - min(centers) <= 1, 'settings and version must share one center line'
        assert max(box['height'] for box in boxes) - min(box['height'] for box in boxes) <= 1
        assert boxes[-1]['x'] + boxes[-1]['width'] <= row.bounding_box()['x'] + row.bounding_box()['width']
        if latest_version:
            expect(page.get_by_role('button', name='更新工作台至 0.3.4', exact=True)).to_be_visible()
        page.screenshot(path=str(out / ('sidebar-settings-' + ('update' if latest_version else 'version') + '.png')), full_page=True)
    checks.append('settings and version controls align in both update states')

    settings.focus()
    settings.press('Enter')
    expect(page.frame_locator('main iframe').get_by_role('main', name='设置', exact=True)).to_be_visible()
    checks.append('keyboard activation opens local settings without a login control')
    result = {'result': 'PASS', 'viewport': page.viewport_size, 'checks': checks}
    (out / 'sidebar-appearance-results.json').write_text(json.dumps(result, ensure_ascii=False, indent=2))
    return result
