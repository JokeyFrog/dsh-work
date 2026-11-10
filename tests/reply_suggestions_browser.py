"""Feedback composer flow against the repository's synthetic browser service."""
import re
import time
from playwright.sync_api import expect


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
    expect(page.get_by_role('combobox', name='选择回复草稿')).to_have_count(0)
    assert not preparation_requests
    checks.append('latest verified text is immediately adoptable without a history selector or a second model request')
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
    page.set_viewport_size({'width':390,'height':844})
    shot('reply-ghost-mobile')
    page.get_by_role('button', name='采用草稿', exact=True).click()
    expect(field).to_have_value(reply(2)['text'])
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    shot('reply-adopted-mobile')
    # New content never overwrites the user's adopted edit; unknown sends never revive old drafts.
    field.fill('用户尚未发送的修改')
    page.request.post(base + '/amr-test-work/api/fixture/reply-update', data={'id':'suggestion-2','text':'后台已更新的最新草稿'})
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
    assert reply(2)['state'] == 'unknown'
    expect(page.get_by_role('button', name='已核对，允许重发', exact=True)).to_have_count(0)
    page.set_viewport_size({'width':1920,'height':1080})
    checks.append('narrow layout, stale edits and ambiguous delivery preserve input and never resurrect older feedback')

    open_chat('问题排查讨论组')
    expect(page.get_by_role('button', name='采用草稿', exact=True)).to_be_enabled()
    field.press('Tab')
    send.click()
    expect(page.get_by_role('heading', name='暂无待回复对话', exact=True)).to_be_visible()
    assert snapshot()['workProgress']['draftReplies'] == 0
    page.reload(); page.wait_for_load_state('networkidle')
    assert snapshot()['workProgress']['draftReplies'] == 0
    checks.append('all confirmed replies and unknown attempts stay out of pending after page reload')

    # The controller's reply pool has an independent, persisted concurrency setting.
    goto('controller')
    concurrency = page.get_by_role('spinbutton', name='推荐回复并发数', exact=True)
    expect(concurrency).to_have_value('3')
    concurrency.fill('5')
    page.get_by_role('button', name='保存配置', exact=True).click()
    expect(page.get_by_text('配置已保存，后续任务使用新配置。', exact=True)).to_be_visible()
    configured = next(p['controller'] for p in snapshot()['projects'] if p.get('controller'))
    assert (configured.get('pendingConfiguration') or configured)['replyConcurrency'] == 5
    shot('reply-concurrency-settings')
    checks.append('controller settings persist an independent reply concurrency limit')

    current = snapshot()
    next(p['controller'] for p in current['projects'] if p.get('controller'))['enabled'] = True
    current['replyActivity'] = {'limit':5, 'waiting':2, 'running':[{
        'messageId':'live-reply', 'chatName':'设备测试协作群', 'senderName':'测试同事',
        'text':'请核对最新回归结果', 'startedAt':int(time.time()*1000)-5000, 'stage':'核对依据'}]}
    def live_status(route):
        route.fulfill(json=current)
    page.route('**/api/state', live_status)
    goto('messages')
    page.get_by_role('button', name='助理整理提示', exact=True).hover()
    expect(page.locator('.pixel-triage')).to_have_class(re.compile(r'\bactive\b'))
    expect(page.get_by_text('1 个会话处理中 · 2 个等待 · 并发上限 5', exact=True)).to_be_visible()
    expect(page.get_by_text('核对依据 · 已用', exact=False)).to_be_visible()
    expect(page.get_by_text('请核对最新回归结果', exact=True)).to_be_visible()
    page.get_by_role('button', name='助理整理提示', exact=True).focus()
    expect(page.get_by_role('dialog', name='助理整理详情', exact=True)).to_have_css('opacity', '1')
    shot('reply-processing-popover')
    page.set_viewport_size({'width':390,'height':844})
    expect(page.get_by_role('dialog', name='助理整理详情', exact=True)).to_have_css('opacity', '1')
    shot('reply-processing-mobile')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.unroute('**/api/state', live_status)
    page.set_viewport_size({'width':1920,'height':1080})
    checks.append('assistant pixel animates only for live work and shows reply stage, conversation, elapsed time, queue and limit')
