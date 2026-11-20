import base64
from playwright.sync_api import expect


def verify_session_reference(page, base, out):
    page.goto(base + '/native-codex?audit=session-reference')
    page.wait_for_load_state('networkidle')
    rows = page.get_by_role('treeitem')
    field = page.get_by_role('textbox', name='聊天框')
    field.fill('草稿内容 ')
    field.press('End')
    rows.nth(1).drag_to(field)
    chip = field.get_by_title('同名对话')
    expect(chip).to_have_count(1)
    expect(field).to_contain_text('草稿内容')
    assert page.evaluate('window.__referenceCheck.sent.length') == 0
    page.screenshot(path=str(out / 'session-reference-draft.png'))
    rows.last.drag_to(field)
    expect(chip).to_have_count(1)
    page.get_by_role('button', name='切换只读').click()
    rows.first.drag_to(field)
    expect(chip).to_have_count(1)
    page.get_by_role('button', name='切换只读').click()

    # Cross another row on the way to the editor. Dragend must discard the last reorder marker.
    def center(locator):
        box = locator.bounding_box()
        return box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
    page.mouse.move(*center(rows.first))
    page.mouse.down()
    page.mouse.move(*center(rows.nth(1)), steps=12)
    page.mouse.move(*center(field), steps=16)
    page.mouse.up()
    expect(chip).to_have_count(2)
    assert page.evaluate('window.__referenceCheck.orders') == []
    page.get_by_role('button', name='发送').click()
    expect(chip).to_have_count(0)
    sent, = page.evaluate('window.__referenceCheck.sent')
    assert '草稿内容' in sent
    for source in ['source-2', 'source-1']:
        payload = base64.urlsafe_b64encode(('"'+source+'"').encode()).decode().rstrip('=')
        assert sent.count('@[同名对话](dsh-session:' + payload + ')') == 1
    rows.first.drag_to(rows.nth(1))
    assert page.evaluate('window.__referenceCheck.orders') == ['source-2']
