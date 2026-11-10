"""Feedback composer flow against the repository's synthetic browser service."""
from playwright.sync_api import expect


def verify_reply_suggestions(page, goto, shot, checks, base):
    def snapshot():
        return page.request.get(base + '/amr-test-work/api/state').json()

    def reply(index):
        return next(r for r in snapshot()['replies'] if r['id'] == 'suggestion-' + str(index))

    def open_chat(name):
        page.locator('.inbox-item').filter(has=page.get_by_text(name, exact=True)).click()

    # A slow model must not hide an already persisted draft on first open.
    pending_preparations = []
    def hold_preparation(route):
        pending_preparations.append(route)
    page.route('**/api/replies/prepare', hold_preparation)
    page.goto(base + '/amr-test-work/?embedded=1&view=messages', wait_until='domcontentloaded')
    field = page.get_by_role('textbox', name='消息内容', exact=True)
    expect(field).to_have_attribute('placeholder', reply(0)['text'], timeout=1500)
    expect(page.get_by_role('button', name='采用草稿', exact=True)).to_be_enabled()
    expect(page.locator('.message-composer button.primary')).to_be_disabled()
    page.get_by_role('button', name='采用草稿', exact=True).click()
    expect(field).to_have_value(reply(0)['text'])
    field.fill('模型仍在准备时输入的内容')
    assert pending_preparations
    for route in pending_preparations:
        route.fulfill(json={'text':'后台完成的表达习惯建议'})
    page.unroute('**/api/replies/prepare', hold_preparation)
    expect(field).to_have_value('模型仍在准备时输入的内容')
    checks.append('persisted draft appears immediately while model preparation is held; late suggestions preserve typing')

    # Reopening uses a persisted prepared suggestion without waiting for the model.
    cached = snapshot()
    cached_reply = next(r for r in cached['replies'] if r['id'] == 'suggestion-0')
    cached_reply['suggestion'] = {'sourceText':cached_reply['text'], 'text':'已经缓存的自然语言建议', 'styleKey':'fixture'}
    def cached_snapshot(route):
        route.fulfill(json=cached)
    pending_preparations.clear()
    page.route('**/api/state', cached_snapshot)
    page.route('**/api/replies/prepare', hold_preparation)
    page.goto(base + '/amr-test-work/?embedded=1&view=messages', wait_until='domcontentloaded')
    expect(field).to_have_attribute('placeholder', '已经缓存的自然语言建议', timeout=1500)
    page.get_by_role('button', name='采用草稿', exact=True).click()
    expect(field).to_have_value('已经缓存的自然语言建议')
    for route in pending_preparations:
        route.fulfill(json={'text':'后台重新准备的建议'})
    expect(field).to_have_value('已经缓存的自然语言建议')
    page.unroute('**/api/replies/prepare', hold_preparation)
    page.unroute('**/api/state', cached_snapshot)
    checks.append('persisted prepared suggestion is immediately adoptable on reopen and remains stable after late refresh')

    def unavailable(route):
        route.fulfill(status=503, json={'error':'草稿服务暂时不可用'})
    page.route('**/api/replies/prepare', unavailable)
    goto('messages')
    field = page.get_by_role('textbox', name='消息内容', exact=True)
    expect(page.get_by_role('button', name='重新准备', exact=True)).to_be_visible()
    expect(field).to_have_attribute('placeholder', reply(0)['text'])
    expect(page.get_by_role('button', name='采用草稿', exact=True)).to_be_enabled()
    expect(page.locator('.message-composer button.primary')).to_be_disabled()
    field.fill('保留用户正在输入的回复')
    page.unroute('**/api/replies/prepare', unavailable)
    page.get_by_role('button', name='重新准备', exact=True).click()
    expect(page.get_by_role('button', name='重新准备', exact=True)).to_have_count(0)
    expect(field).to_have_value('保留用户正在输入的回复')
    checks.append('profile preparation errors permit retry and never replace user input')
    goto('messages')
    assert snapshot()['workProgress']['draftReplies'] == 4
    field = page.get_by_role('textbox', name='消息内容', exact=True)
    send = page.locator('.message-composer button.primary')
    original = reply(0)['text']
    assert reply(0).get('recommendation') and not reply(0).get('automatic')
    expect(page.locator('.composer-reply-bar')).to_contain_text('推荐回复 · 待你确认')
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
    page.get_by_role('combobox', name='选择回复草稿').select_option('suggestion-1')
    expect(field).to_have_attribute('placeholder', reply(1)['text'])
    page.get_by_role('combobox', name='选择回复草稿').select_option('suggestion-0')
    adopt = page.get_by_role('button', name='采用草稿', exact=True)
    expect(adopt.locator('kbd')).to_have_text('Tab')
    assert adopt.evaluate("e=>getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)'")
    assert adopt.bounding_box()['height'] >= 36
    adopt.focus()
    assert adopt.evaluate("e=>getComputedStyle(e).outlineStyle !== 'none'")
    shot('reply-ghost-desktop')
    page.locator('.message-composer').screenshot(path='.runtime/verification/work-surface/reply-composer-detail.png')
    page.emulate_media(color_scheme='dark')
    assert adopt.evaluate("""e=>{
        const luminance=color=>{
            const rgb=color.match(/[\\d.]+/g).slice(0,3).map(v=>Number(v)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
            return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
        };
        const style=getComputedStyle(e), bg=luminance(style.backgroundColor), fg=luminance(style.color);
        return (Math.max(bg,fg)+.05)/(Math.min(bg,fg)+.05)>=4.5;
    }""")
    shot('reply-ghost-dark')
    page.emulate_media(color_scheme='light')
    page.get_by_role('button', name='反馈会话提示', exact=True).hover()
    page.get_by_role('button', name='查看待回复对话 · 4 条草稿 ↗', exact=True).click()
    expect(page.get_by_role('button', name='待回复', exact=True)).to_have_attribute('aria-pressed', 'true')
    expect(page.locator('.inbox-item')).to_have_count(3)
    expect(page.locator('.chat-header .reply-pending-badge')).to_have_text('待回复 2')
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
    expect(page.locator('.chat-header .reply-pending-badge')).to_have_text('待回复 1')
    assert reply(0)['state'] == 'sent'
    assert reply(0)['text'] == edited
    assert sent_requests[0]['reply']['id'] == 'suggestion-0'
    expect(page.locator('.message.own').filter(has_text=edited)).to_have_count(1)
    assert snapshot()['workProgress']['draftReplies'] == 3
    checks.append('ghost is unsendable; Tab accepts; edited drafts survive switching; acknowledged send stores actual text once')

    open_chat('测试负责人')
    page.set_viewport_size({'width':390,'height':844})
    shot('reply-ghost-mobile')
    page.get_by_role('button', name='采用草稿', exact=True).click()
    expect(field).to_have_value(reply(2)['text'])
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    shot('reply-adopted-mobile')
    # Free typing replaces the proposal and remains associated with that reply.
    field.fill('手动重新组织的评审答复')
    send.click()
    expect(page.locator('.inbox-item')).to_have_count(2)
    assert reply(2)['state'] == 'sent' and reply(2)['text'] == '手动重新组织的评审答复'
    page.set_viewport_size({'width':1920,'height':1080})
    checks.append('touch adoption and narrow layout work; successful reply removes its conversation from the filter')

    open_chat('设备测试协作群')
    expect(page.get_by_role('button', name='采用草稿', exact=True)).to_be_enabled()
    field.press('Tab')
    field.fill('用户尚未发送的修改')
    page.request.post(base + '/amr-test-work/api/fixture/reply-update', data={'id':'suggestion-1','text':'后台已更新的最新草稿'})
    expect(page.get_by_role('button', name='重新采用草稿', exact=True)).to_be_visible(timeout=10000)
    expect(field).to_have_value('用户尚未发送的修改')
    expect(send).to_be_disabled()
    shot('reply-stale-draft')
    page.get_by_role('button', name='重新采用草稿', exact=True).click()
    expect(field).to_have_value('后台已更新的最新草稿')
    page.request.post(base + '/amr-test-work/api/fixture/reply-update', data={'failNext':True})
    send.click()
    expect(page.locator('.composer-status')).to_contain_text('发送未确认')
    expect(send).to_be_disabled()
    page.get_by_role('button', name='核对最新消息', exact=True).click()
    expect(page.locator('.inbox-item')).to_have_count(1)
    assert reply(1)['state'] == 'unknown'
    expect(page.get_by_role('button', name='已核对，允许重发', exact=True)).to_have_count(0)
    checks.append('changed drafts preserve edits and block stale sends; ambiguous delivery leaves pending without permitting duplicate sends')

    open_chat('问题排查讨论组')
    expect(page.get_by_role('button', name='采用草稿', exact=True)).to_be_enabled()
    field.press('Tab')
    send.click()
    expect(page.get_by_role('heading', name='暂无待回复对话', exact=True)).to_be_visible()
    assert snapshot()['workProgress']['draftReplies'] == 0
    page.reload(); page.wait_for_load_state('networkidle')
    assert snapshot()['workProgress']['draftReplies'] == 0
    checks.append('all confirmed replies and unknown attempts stay out of pending after page reload')
