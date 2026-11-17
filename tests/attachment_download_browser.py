"""File actions through the configured host fixture; never opens a real file or folder."""
import json
import re
from urllib.parse import quote
from playwright.sync_api import expect


def verify_attachment_download(page, base, out):
    name = '关于开展“智汇党建·AI赋能”主题征集活动的通知.pdf'
    data = b'%PDF-1.7\noriginal file bytes\n%%EOF'
    page.route('**/amr-test-work/api/files/content?key=**', lambda route: route.fulfill(
        status=200, body=data, headers={'Content-Type': 'application/pdf',
            'Content-Disposition': "attachment; filename*=UTF-8''" + quote(name)}))
    page.goto(base + '/shell?platform=darwin&fileActions=desktop')
    page.wait_for_load_state('networkidle')
    page.get_by_role('button', name='消息', exact=True).click()
    frame = page.frame_locator('main iframe')
    frame.get_by_role('button', name=re.compile('全部会话')).click()
    frame.get_by_text('文件传输助手', exact=True).click()
    card = frame.locator('[data-attachment-key="im:fixture-0"]')
    download = card.get_by_role('button', name='下载', exact=True)
    folder = card.get_by_role('button', name='打开所在文件夹', exact=True)
    filename = card.get_by_role('button', name=re.compile('^打开文件：'))
    expect(folder).to_have_count(0)
    expect(filename).to_have_count(0)
    expect(download).to_have_text('')
    expect(download.locator('svg[aria-hidden="true"]')).to_have_count(1)
    download.click()
    expect(folder).to_be_visible()
    expect(filename).to_be_visible()
    expect(frame.locator('.app')).to_have_attribute('aria-busy', 'false')
    assert page.evaluate('window.__fixtureFileActions.saves') == [{'name': name, 'type': 'application/pdf', 'bytes': len(data)}]
    expect(folder).to_have_text('')
    for button in [download, folder]:
        box = button.bounding_box()
        assert box['width'] == box['height'] == 28, {'box':box,'styles':button.evaluate('e=>{const s=getComputedStyle(e);return {padding:s.padding,boxSizing:s.boxSizing,height:s.height,width:s.width,minHeight:s.minHeight};}')}
        expect(button).to_have_attribute('title', re.compile('.+'))
    download.focus()
    page.keyboard.press('Tab')
    expect(folder).to_be_focused()
    page.keyboard.press('Enter')
    expect(folder).to_be_enabled()
    expect(frame.locator('.app')).to_have_attribute('aria-busy', 'false')
    assert page.evaluate('window.__fixtureFileActions.reveals') == [{'path': '/client/Downloads/' + name, 'action': 'reveal'}]
    filename.focus()
    page.keyboard.press('Enter')
    expect(frame.locator('.app')).to_have_attribute('aria-busy', 'false')
    assert page.evaluate('window.__fixtureFileActions.reveals')[-1] == {'path': '/client/Downloads/' + name, 'action': 'open'}
    page.evaluate('window.__fixtureFileActions.failNextOpen=true')
    filename.click()
    expect(frame.get_by_text('无法打开文件，请检查文件是否存在后重试', exact=True)).to_be_visible()
    expect(filename).to_be_enabled()
    filename.click()
    expect(frame.locator('.app')).to_have_attribute('aria-busy', 'false')
    assert len(page.evaluate('window.__fixtureFileActions.reveals')) == 3
    assert len(page.evaluate('window.__fixtureFileActions.saves')) == 1
    assert card.locator('.attachment-actions').inner_text() == ''
    page.screenshot(path=str(out / 'attachment-file-actions-light.png'), full_page=True)
    page.evaluate('window.__fixtureFileActions.cancelNext=true')
    download.click()
    expect(folder).to_be_visible()
    expect(filename).to_be_visible()
    expect(frame.locator('.app')).to_have_attribute('aria-busy', 'false')
    assert len(page.evaluate('window.__fixtureFileActions.saves')) == 1
    page.evaluate('window.__fixtureFileActions.failNext=true')
    download.click()
    expect(frame.get_by_text('模拟文件保存失败', exact=True)).to_be_visible()
    expect(download).to_be_enabled()
    for key, value in {'bg-layer-1':'#181a1e', 'bg-layer-2':'#20242b', 'label-primary':'#f2f4f8',
                       'label-secondary':'#b7c0cd', 'border-l2':'#3e4652', 'border-l3':'#59616c'}.items():
        frame.locator('html').evaluate('(e,p) => e.style.setProperty(p[0],p[1])', ['--dsw-alias-'+key, value])
    expect(folder).to_be_visible()
    page.screenshot(path=str(out / 'attachment-file-actions-dark.png'), full_page=True)
    result = {'result':'PASS','viewport':page.viewport_size,'checks':[
        'Chinese PDF filename/type/bytes pass through the client save service',
        'two 28px icon-only actions with labels/tooltips and keyboard folder reveal',
        'folder action uses the saved client receipt, cancellation retains it and failures recover',
        'saved filename opens the same client file by keyboard/click, failures recover without downloading again',
        'light/dark compact attachment controls']}
    (out / 'attachment-file-actions-results.json').write_text(json.dumps(result, ensure_ascii=False, indent=2))
    return result
