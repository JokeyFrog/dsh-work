"""Feedback composer flow against the repository's synthetic browser service."""
import hashlib
import re
import time
from playwright.sync_api import expect


from pathlib import Path
import json

BROWSER_VIEWPORT = json.loads((Path(__file__).resolve().parents[1] / ".agents/rules/browser-viewport.json").read_text())

def verify_reply_suggestions(page, goto, shot, checks, base):
    def snapshot():
        return page.request.get(base + '/amr-test-work/api/state').json()

    def reply(index):
        return next(r for r in snapshot()['replies'] if r['id'] == 'suggestion-' + str(index))

    def open_chat(name):
        page.locator('.inbox-item').filter(has=page.get_by_text(name, exact=True)).click()

    preparation_requests = []
    page.on('request', lambda req: preparation_requests.append(req.url) if req.url.endswith('/replies/prepare') else None)
    goto('messages')
    assert snapshot()['workProgress']['draftReplies'] == 3
    field = page.get_by_role('textbox', name='消息内容', exact=True)
    send = page.locator('.message-composer button.primary')
    original = reply(0)['text']
    assert reply(0).get('recommendation') and not reply(0).get('automatic')
    expect(page.locator('.composer-suggestion')).to_contain_text(original)
    expect(field).to_have_value('')
    expect(field).to_have_attribute('placeholder', original)
    expect(send).to_be_disabled()
    sent_requests = []
    page.on('request', lambda req: sent_requests.append(req.post_data_json)
            if req.url.endswith('/messages/send') else None)
    field.press('ControlOrMeta+Enter')
    field.evaluate("e => e.closest('form').requestSubmit()")
    assert not sent_requests
    field.press('Shift+Tab')
    expect(field).to_have_value('')
    expect(page.get_by_role('combobox', name='选择回复草稿')).to_have_count(0)
    assert not preparation_requests
    checks.append('latest verified text is immediately adoptable without a history selector or a second model request')
    expect(page.get_by_role('button', name='采用草稿', exact=True)).to_have_count(0)
    expect(page.locator('.composer-reply-bar')).to_have_count(0)
    suggestion = page.locator('.composer-suggestion')
    expect(suggestion.locator('kbd')).to_have_text('Tab')
    expect(suggestion.locator('span').first).to_have_text(original)
    assert page.locator('.message-composer').bounding_box()['height'] <= 130
    field.focus()
    expect(field).to_be_focused()
    expect(field).to_have_css('outline-style', 'none')
    expect(page.locator('.composer-surface')).to_have_css('outline-style', 'none')
    shot('reply-ghost-desktop')
    page.locator('.message-composer').screenshot(path='.runtime/verification/work-surface/reply-composer-detail.png')
    page.emulate_media(color_scheme='dark')
    assert suggestion.locator('.composer-suggestion-hint').evaluate("""e=>{
        const luminance=color=>{
            const rgb=color.match(/[\\d.]+/g).slice(0,3).map(v=>Number(v)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
            return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
        };
        const style=getComputedStyle(e), bg=luminance(getComputedStyle(e.closest('.composer-surface')).backgroundColor), fg=luminance(style.color);
        return (Math.max(bg,fg)+.05)/(Math.min(bg,fg)+.05)>=4.5;
    }""")
    shot('reply-ghost-dark')
    page.emulate_media(color_scheme='light')
    # Real touch input keeps adoption available without adding a separate toolbar/button.
    touch = page.context.browser.new_page(viewport=BROWSER_VIEWPORT, has_touch=True)
    touch_snapshot = snapshot()
    touch.route('**/api/state', lambda route: route.fulfill(json=touch_snapshot))
    touch.goto(base + '/amr-test-work/?view=messages')
    touch.wait_for_load_state('networkidle')
    touch_field = touch.get_by_role('textbox', name='消息内容', exact=True)
    expect(touch.locator('.composer-touch-hint')).to_be_visible()
    touch_field.tap()
    expect(touch_field).to_have_value(original)
    touch.screenshot(path='.runtime/verification/work-surface/reply-touch-adopted.png', full_page=True)
    touch_pending = touch_snapshot['workProgress']['pendingReplyIds']
    touch_pending.remove('suggestion-0')
    expect(touch_field).to_have_value('', timeout=10000)
    expect(touch.locator('.composer-status')).to_contain_text('主控已撤下')
    touch_pending.append('suggestion-0')
    expect(touch.locator('.composer-suggestion')).to_be_visible(timeout=10000)
    touch_field.tap()
    touch_field.fill('我补充的现场信息')
    touch_pending.remove('suggestion-0')
    expect(touch.locator('.composer-stale')).to_contain_text('原建议已撤下', timeout=10000)
    expect(touch_field).to_have_value('我补充的现场信息')
    expect(touch.locator('.message-composer button.primary')).to_be_disabled()
    touch_pending.append('suggestion-0')
    checks.append('withdrawing a recommendation clears its adopted text and preserves an edited reply until explicit adoption or detachment')
    touch.get_by_label('选择文件副本').set_input_files('assets/bot-avatars/1.png')
    expect(touch.get_by_text('附件发完后，文字将作为普通消息发送。')).to_be_visible()
    touch.route('**/api/messages/send-file?*', lambda route: route.fulfill(json={'state':'sent'}))
    touch.route('**/api/messages/send', lambda route: route.fulfill(json={'state':'sent'}))
    with touch.expect_request('**/api/messages/send') as text_request:
        touch.locator('.message-composer button.primary').click()
    assert text_request.value.post_data_json['content'] == '我补充的现场信息'
    assert 'reply' not in text_request.value.post_data_json
    expect(touch_field).to_have_value('')
    checks.append('attachment with explicitly adopted and edited text sends the displayed ordinary message')
    long_text = ('完整建议，保留换行和长路径：/workspace/' + 'device_' * 14 + '\n') * 6
    next(r for r in touch_snapshot['replies'] if r['id'] == 'suggestion-0')['text'] = long_text
    touch.reload(); touch.wait_for_load_state('networkidle')
    expect(touch.locator('.composer-suggestion > span').first).to_have_text(long_text)
    assert touch.locator('.composer-editor').bounding_box()['height'] <= 148
    assert touch.locator('.composer-editor').evaluate('e => e.scrollHeight > e.clientHeight')
    touch.locator('.composer-suggestion-hint').scroll_into_view_if_needed()
    hint = touch.locator('.composer-suggestion-hint').bounding_box()
    touch.touchscreen.tap(hint['x'] + hint['width'] / 2, hint['y'] + hint['height'] / 2)
    expect(touch_field).to_have_value(long_text)
    touch_field.fill('')
    expect(touch.locator('.composer-suggestion')).to_be_visible()
    touch.close()
    checks.append('inline Tab hint replaces the draft toolbar; real touch adopts suggestions; long text scrolls within a bounded editor and clearing restores the suggestion')
    page.get_by_role('button', name='反馈会话提示', exact=True).hover()
    page.get_by_role('button', name='查看待回复对话 · 3 条草稿 ↗', exact=True).click()
    expect(page.get_by_role('button', name='待回复', exact=True)).to_have_attribute('aria-pressed', 'true')
    expect(page.locator('.inbox-item')).to_have_count(3)
    expect(page.locator('.chat-header .reply-pending-badge')).to_have_text('待回复 1')
    checks.append('popover filters unique pending chats, including a chat absent from the recent inbox')

    field.press('Tab')
    expect(field).to_have_value(original)
    expect(send).to_be_enabled()
    assert field.evaluate("e=>getComputedStyle(e).color !== getComputedStyle(e,'::placeholder').color")
    edited = '用户编辑后的回复：已完成核对。\n请按说明复测。'
    field.fill(edited)
    open_chat('测试负责人')
    expect(field).to_have_value('')
    expect(field).to_have_attribute('placeholder', reply(2)['text'])
    open_chat('设备测试协作群')
    expect(field).to_have_value(edited)
    shot('reply-adopted-desktop')
    send.click()
    expect(field).to_have_value('')
    expect(page.locator('.chat-header .reply-pending-badge')).to_have_count(0)
    expect(page.get_by_role('button', name='采用草稿', exact=True)).to_have_count(0)
    assert reply(1)['state'] == 'draft'  # Old feedback must not reappear after the current reply is sent.
    assert reply(0)['state'] == 'sent'
    assert reply(0)['text'] == edited
    assert sent_requests[0]['reply']['id'] == 'suggestion-0'
    expect(page.locator('.message.own').filter(has_text=edited)).to_have_count(1)
    assert snapshot()['workProgress']['draftReplies'] == 2
    checks.append('ghost is unsendable; Tab accepts; edited drafts survive switching; acknowledged send stores actual text once')

    open_chat('测试负责人')
    shot('reply-ghost-detail')
    field.press('Tab')
    expect(field).to_have_value(reply(2)['text'])
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    shot('reply-adopted-detail')
    # New content never overwrites the user's adopted edit; unknown sends never revive old drafts.
    field.fill('用户尚未发送的修改')
    page.request.post(base + '/amr-test-work/api/fixture/reply-update', data={'id':'suggestion-2','text':'后台已更新的最新草稿'})
    expect(page.locator('.composer-stale')).to_be_visible(timeout=10000)
    expect(field).to_have_value('用户尚未发送的修改')
    expect(send).to_be_disabled()
    shot('reply-stale-draft')
    field.press('Shift+Tab')
    expect(field).to_have_value('用户尚未发送的修改')
    field.press('Tab')
    expect(field).to_have_value('后台已更新的最新草稿')
    page.request.post(base + '/amr-test-work/api/fixture/reply-update', data={'failNext':True})
    send.click()
    expect(page.locator('.composer-status')).to_contain_text('发送未确认')
    expect(send).to_be_disabled()
    page.get_by_role('button', name='核对最新消息', exact=True).click()
    expect(page.locator('.inbox-item')).to_have_count(1)
    assert reply(2)['state'] == 'unknown'
    expect(page.get_by_role('button', name='已核对，允许重发', exact=True)).to_have_count(0)
    checks.append('stale edits and ambiguous delivery preserve input and never resurrect older feedback')

    open_chat('问题排查讨论组')
    expect(page.locator('.composer-suggestion')).to_contain_text(reply(3)['text'].strip())
    field.fill('后面就这样了')
    # A 1×1 red, 24-bit BMP exercises the same supported formats as the image sender.
    bmp = bytes.fromhex('424d3a000000000000003600000028000000010000000100000001001800'
                        '0000000004000000000000000000000000000000000000000000ff00')
    files = [{'name': '步骤1.png', 'mimeType': 'image/png', 'buffer': Path('assets/bot-avatars/1.png').read_bytes()},
             {'name': '步骤2.bmp', 'mimeType': 'image/bmp', 'buffer': bmp}]
    page.get_by_label('选择文件副本').set_input_files(files)
    send.click()
    expect(page.locator('.message.own .attachment-card.image')).to_have_count(2)
    expect(page.locator('.message.own .message-text').filter(has_text='后面就这样了')).to_be_visible()
    expect(field).to_be_editable()
    expect(field).to_have_value('')
    assert 'reply' not in sent_requests[-1]
    history = page.request.post(base + '/amr-test-work/api/history', data={'chatId': 'triage'}).json()
    messages = [m for m in history if m['own']]
    assert [m['attachment']['name'] if m.get('attachment') else m['text'] for m in messages[-3:]] == [
        '步骤1.png', '步骤2.bmp', '后面就这样了']
    for file in files:
        thumb = page.get_by_role('button', name='查看原图：' + file['name'])
        thumb.click()
        dialog = page.get_by_role('dialog', name=file['name'])
        image = dialog.get_by_role('img', name=file['name'])
        expect(image).to_be_visible()
        digest = image.evaluate("""async img => {
            await img.decode();
            const bytes = await (await fetch(img.src)).arrayBuffer();
            const hash = await crypto.subtle.digest('SHA-256', bytes);
            return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
        }""")
        assert digest == hashlib.sha256(file['buffer']).hexdigest()
        page.keyboard.press('Escape')
    checks.append('each sent PNG and BMP previews its own original bytes from message history')
    checks.append('two acknowledged images followed by user text despite the pending suggestion being withdrawn')
    expect(page.get_by_role('heading', name='暂无待回复对话', exact=True)).to_be_visible()
    assert snapshot()['workProgress']['draftReplies'] == 0
    page.reload(); page.wait_for_load_state('networkidle')
    assert snapshot()['workProgress']['draftReplies'] == 0
    checks.append('all confirmed replies and unknown attempts stay out of pending after page reload')

    # The controller's reply pool has an independent, persisted concurrency setting.
    goto('controller')
    page.get_by_role('navigation', name='主控配置分类').get_by_role('button', name='推荐回复', exact=True).click()
    concurrency = page.get_by_role('spinbutton', name='推荐回复并发数', exact=True)
    expect(concurrency).to_have_value('1')
    expect(concurrency).to_have_attribute('max', '2')
    concurrency.fill('2')
    with page.expect_response('**/api/controller/configure') as saved:
        page.get_by_role('button', name='保存配置', exact=True).click()
    assert saved.value.ok
    configured = next(p['controller'] for p in snapshot()['projects'] if p.get('controller'))
    assert (configured.get('pendingConfiguration') or configured)['replyConcurrency'] == 2
    shot('reply-concurrency-settings')
    checks.append('controller settings persist an independent reply concurrency limit')

    current = snapshot()
    next(p['controller'] for p in current['projects'] if p.get('controller'))['enabled'] = True
    current['replyActivity'] = {'limit':2, 'waiting':2, 'running':[{
        'messageId':'live-reply', 'chatName':'设备测试协作群', 'senderName':'测试同事',
        'text':'请核对最新回归结果', 'startedAt':int(time.time()*1000)-5000, 'stage':'核对依据'}]}
    def live_status(route):
        route.fulfill(json=current)
    page.route('**/api/state', live_status)
    goto('messages')
    page.get_by_role('button', name='助理整理提示', exact=True).hover()
    expect(page.locator('.pixel-triage')).to_have_class(re.compile(r'\bactive\b'))
    expect(page.get_by_text('1 个会话处理中 · 2 个等待 · 并发上限 2', exact=True)).to_be_visible()
    expect(page.get_by_text('核对依据 · 已用', exact=False)).to_be_visible()
    expect(page.get_by_text('请核对最新回归结果', exact=True)).to_be_visible()
    page.get_by_role('button', name='助理整理提示', exact=True).focus()
    expect(page.get_by_role('dialog', name='助理整理详情', exact=True)).to_have_css('opacity', '1')
    shot('reply-processing-popover')
    expect(page.get_by_role('dialog', name='助理整理详情', exact=True)).to_have_css('opacity', '1')
    shot('reply-processing-detail')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.unroute('**/api/state', live_status)
    checks.append('assistant pixel animates only for live work and shows reply stage, conversation, elapsed time, queue and limit')
