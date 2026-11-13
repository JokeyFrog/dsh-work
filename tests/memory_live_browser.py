import argparse
import json
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
parser = argparse.ArgumentParser()
parser.add_argument('--base-url', default='http://127.0.0.1:4338')
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
viewport = json.loads((root / '.agents/rules/browser-viewport.json').read_text())
out = root / '.runtime/verification/memory-native-live'
out.mkdir(parents=True, exist_ok=True)
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport=viewport, device_scale_factor=1)
    assert page.request.get(args.base_url + '/memory-live-info').json()['mode'] == 'isolated-live-memory'
    errors, writes = [], []
    page.on('pageerror', lambda e: errors.append(str(e)))
    # This acceptance never starts a real conversation, including accidental UI regressions.
    page.route('**/api/memory/install', lambda r: (writes.append(r.request.url), r.fulfill(status=403,json={'error':'真实对话验收待用户确认'})))
    page.goto(args.base_url + '/amr-test-work/?embedded=1&view=memory')
    page.wait_for_load_state('networkidle')
    expect(page.get_by_text('已连接', exact=False).first).to_be_visible(timeout=30000)
    expect(page.locator('iframe')).to_have_count(0)
    checks = []
    nav = page.get_by_role('navigation', name='记忆中心资源')
    expect(page.get_by_role('article', name='知识正文').locator('.memory-document')).to_be_visible(timeout=30000)
    for tab, title, selector in [('knowledge','知识库','.memory-knowledge'),('skills','技能','.memory-cards'),('mcp','MCP 服务','.memory-cards'),('files','文件服务','.memory-file-table')]:
        nav.get_by_role('button', name=title, exact=False).click()
        expect(page.locator(selector)).to_be_visible(timeout=30000)
        if tab in ['skills', 'mcp']:
            expect(page.locator('.memory-resource-card').first).to_be_visible(timeout=30000)
            if tab == 'mcp':
                expect(page.locator('.memory-resource-card').first).to_contain_text('平台技能管理 MCP 服务')
                expect(page.locator('.memory-resource-card').first).to_contain_text('推荐先装')
            expect(page.locator('.memory-detail')).to_have_count(0)
            page.get_by_role('button', name='查看技能详情' if tab == 'skills' else '查看 MCP 详情', exact=False).first.click()
            detail = page.get_by_role('dialog')
            if tab == 'skills': expect(detail.locator('.memory-document')).to_be_visible(timeout=30000)
            else: expect(detail.locator('.memory-tool').first).to_be_visible(timeout=30000)
            page.screenshot(path=str(out / (tab + '-detail.png')), full_page=True)
            detail.press('Escape')
            expect(detail).to_have_count(0)
        else:
            expect(page.get_by_role('button', name='安装到项目', exact=False)).to_have_count(0)
        expect(page.get_by_role('alert')).to_have_count(0)
        assert page.locator('body').evaluate('e => e.scrollWidth <= innerWidth'), tab + ': horizontal overflow'
        page.screenshot(path=str(out / (tab + '.png')), full_page=True)
        page.emulate_media(color_scheme='dark')
        expect(page.locator('html')).to_have_css('color-scheme', 'dark')
        expect(page.locator('.memory-pages')).to_have_css('background-color', 'rgb(21, 21, 23)')
        page.screenshot(path=str(out / (tab + '-dark.png')), full_page=True)
        page.emulate_media(color_scheme='light')
        if tab == 'files':
            table = page.locator('.memory-file-table')
            table.evaluate('e => e.scrollTop = e.scrollHeight')
            expect(page.get_by_role('columnheader', name='文件名称', exact=True)).to_be_in_viewport()
            expect(page.get_by_role('button', name='下一页', exact=True)).to_be_in_viewport()
            page.screenshot(path=str(out / 'files-scrolled.png'), full_page=True)
        checks.append(title + ': plugin-native UI rendered using real authenticated platform data')
    assert not errors and not writes, (errors,writes)
    (out/'result.json').write_text(json.dumps({'viewport':viewport,'checks':checks,'pageErrors':errors,'realConversations':'NOT RUN; awaiting user confirmation'},ensure_ascii=False,indent=2))
    browser.close()
    print(json.dumps({'passed':True,'checks':checks,'realConversations':'NOT RUN'},ensure_ascii=False))
