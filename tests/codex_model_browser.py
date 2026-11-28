"""Exercise the host model selector with the Codex Responses filter."""
import re
from playwright.sync_api import expect


def verify_codex_model(page, base, out):
    selection = {'harness': 'codex', 'source': 'project', 'available': ['dsh', 'codex'], 'running': False}
    def handle(route):
        if route.request.url.endswith('/models'):
            route.fulfill(json={'menu': {'harness': 'codex', 'providers': [
                {'provider': 'responses', 'name': 'Responses provider', 'includeByDefault': True, 'exceptions': []}
            ]}})
        elif route.request.url.endswith('/files'):
            route.fulfill(json={'paths': []})
        else:
            route.fulfill(json={'selection': selection})
    page.context.route(re.compile(r'/amr-test-work/api/sessions/harness(?:/files|/select|/models)?$'), handle)
    page.goto(base + '/native-codex?audit=cli')
    page.wait_for_load_state('networkidle')
    picker = page.locator('[data-composer-card]').get_by_role('button', name='选择模型，当前 Responses model')
    picker.click()
    page.get_by_role('menuitem', name=re.compile('Responses model')).click()
    expect(page.get_by_role('menuitemradio', name='Responses model')).to_be_visible()
    expect(page.get_by_role('menuitemradio', name='Messages model')).to_have_count(0)
    page.screenshot(path=str(out / 'codex-model-menu.png'), full_page=True)
    page.keyboard.press('Escape')
    return {'result': 'PASS', 'checks': ['native model picker', 'Responses model included', 'incompatible model excluded']}
