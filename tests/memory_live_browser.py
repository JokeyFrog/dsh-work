import argparse
import json
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser()
parser.add_argument('--base-url', default='http://127.0.0.1:4338')
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
viewport = json.loads((root / '.agents/rules/browser-viewport.json').read_text())
out = root / '.runtime/verification/memory-live'
out.mkdir(parents=True, exist_ok=True)
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport=viewport, device_scale_factor=1)
    assert page.request.get(args.base_url + '/memory-live-info').json()['mode'] == 'isolated-live-memory'
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(args.base_url + '/amr-test-work/?embedded=1&view=memory')
    page.wait_for_load_state('networkidle')
    expect(page.get_by_text('已连接', exact=False).first).to_be_visible(timeout=30000)
    checks = []
    for tab, title, text in [('knowledge', '知识库', '知识库'), ('mcp', 'MCP 服务', 'MCP'), ('skills', '技能', '技能'), ('files', '文件服务', '文件')]:
        page.get_by_role('button', name=title, exact=True).click()
        iframe = page.frame_locator('iframe[title="记忆中心 · ' + title + '"]')
        expect(iframe.locator('body')).to_contain_text(text, timeout=30000)
        expect(iframe.locator('body')).not_to_contain_text('统一认证登录')
        page.screenshot(path=str(out / (tab + '.png')), full_page=True)
        checks.append(title + ': real authenticated upstream page rendered')
    assert not errors, errors
    (out / 'result.json').write_text(json.dumps({'viewport': viewport, 'checks': checks, 'pageErrors': errors}, ensure_ascii=False, indent=2))
    browser.close()
    print(json.dumps({'passed': True, 'checks': checks}, ensure_ascii=False))
