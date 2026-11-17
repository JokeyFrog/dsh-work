"""Sidebar appearance regression through the configured isolated host fixture."""
import json
from playwright.sync_api import expect


def verify_sidebar_appearance(page, base, out):
    def rgb(value):
        return 'rgb(' + ', '.join(str(int(value[i:i + 2], 16)) for i in (1, 3, 5)) + ')'

    def navigation(route):
        response = route.fetch()
        body = response.json()
        if body.get('account'):
            body['account']['username'] = 'chenzhijie5'
        body['update'] = {'currentVersion': '0.3.3', 'phase': 'idle'}
        route.fulfill(json=body)

    page.route('**/amr-test-work/api/navigation', navigation)
    page.goto(base + '/shell')
    page.wait_for_load_state('networkidle')
    page.get_by_role('tab', name='Work', exact=True).click()
    tree = page.get_by_role('region', name='项目工作区')
    project = tree.get_by_role('button', name='设备接入回归', exact=True)
    project.hover()
    summary = page.locator('.amr-project-summary')
    expect(summary).to_be_visible()
    expect(summary).to_contain_text('/example/device-tests')
    expect(summary).to_contain_text('次对话')
    expect(summary).to_contain_text('待确认')
    logout = page.get_by_role('button', name='退出登录', exact=True)
    expect(page.get_by_label('工作台当前版本 0.3.3', exact=True)).to_be_visible()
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
        page.screenshot(path=str(out / ('sidebar-appearance-' + theme + '.png')), full_page=True)
        assert summary.evaluate('(e) => getComputedStyle(e.parentElement).backgroundColor') == rgb(surface), theme + ': project card surface must follow the host theme'
        expect(summary.locator('strong')).to_have_css('color', rgb(primary))
        expect(summary).to_have_css('color', rgb(secondary))
        expect(summary.locator('..')).to_have_css('border-top-color', rgb(border))
        assert logout.evaluate('''e => {
            const s = getComputedStyle(e);
            return s.borderTopStyle === 'solid' && parseFloat(s.borderTopWidth) >= 1
                && s.borderTopColor !== 'rgba(0, 0, 0, 0)' && e.offsetHeight >= 36;
        }'''), theme + ': logout must have a visible button boundary'
        expect(logout).to_have_css('white-space', 'nowrap')
        assert logout.evaluate('e => e.getBoundingClientRect().right <= e.parentElement.getBoundingClientRect().right')
        idle = logout.evaluate('e => getComputedStyle(e).backgroundColor')
        logout.hover()
        assert logout.evaluate('e => getComputedStyle(e).backgroundColor') != idle
        page.mouse.move(1000, 900)
        logout.focus()
        page.keyboard.press('Shift+Tab')
        page.keyboard.press('Tab')
        expect(logout).to_be_focused()
        assert logout.evaluate('e => getComputedStyle(e).backgroundColor') != idle
        page.screenshot(path=str(out / ('sidebar-logout-focus-' + theme + '.png')), full_page=True)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        checks.append(theme + ': project surface/text/border, logout boundary/hover/focus, no overflow')

    # Exercise the same action without signing the real user out.
    requests = []
    def fail_logout(route):
        requests.append(route)
    page.route('**/amr-test-work/api/logout', fail_logout)
    page.keyboard.press('Enter')
    expect(logout).to_be_disabled()
    expect(logout).to_have_attribute('aria-busy', 'true')
    assert len(requests) == 1 and requests[0].request.method == 'POST'
    requests[0].fulfill(status=503, json={'error': '模拟退出失败，请重试'})
    expect(page.get_by_role('alert')).to_contain_text('模拟退出失败，请重试')
    expect(logout).to_be_enabled()
    page.unroute('**/amr-test-work/api/logout', fail_logout)
    logout.click()
    expect(logout).to_have_count(0)
    expect(page.get_by_role('button', name='登录 OA', exact=True)).to_be_visible()
    checks.append('keyboard activation, in-flight disabled state, failed logout recovery and successful fixture logout')
    result = {'result': 'PASS', 'viewport': page.viewport_size, 'checks': checks}
    (out / 'sidebar-appearance-results.json').write_text(json.dumps(result, ensure_ascii=False, indent=2))
    return result
