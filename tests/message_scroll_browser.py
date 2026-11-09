"""Incremental message sync and reading-position checks through test:ui."""
from copy import deepcopy
from playwright.sync_api import expect


def verify_message_scroll(page, base, out, checks):
    snapshot = page.request.get(base + '/amr-test-work/api/state').json()
    seed = next(m for m in snapshot['messages'] if m['chatId'] == 'qa')
    rows = [dict(seed, id=f'qa:{i}', seq=i, text=f'历史消息 {i}：请保留当前阅读位置。') for i in range(1, 101)]
    responses = {'qa': rows, 'owner': [dict(seed, id='owner:1', chatId='owner', seq=1, text='另一个会话的消息')]}
    snapshot['inbox'] = [dict(chatId='qa', messageId='qa:42', seq=42, time=seed['time'], senderName=seed['senderName'], preview='阅读位置回归', kind='mention')]
    snapshot['replies'] = []
    calls = []
    delayed = []
    hold = False

    def history(route):
        body = route.request.post_data_json
        calls.append(body)
        if hold:
            delayed.append(route)
        else:
            route.fulfill(json=deepcopy(responses[body['chatId']]))

    page.route('**/amr-test-work/api/state', lambda route: route.fulfill(json=deepcopy(snapshot)))
    page.route('**/amr-test-work/api/history', history)
    page.clock.install()
    page.goto(base + '/amr-test-work/?view=messages')
    page.wait_for_load_state('networkidle')
    log = page.locator('.message-history')
    messages = log.locator('.message')
    expect(messages).to_have_count(100)
    page.wait_for_function("() => { const e=document.querySelector('.message-history'); return e.scrollTop>0; }")
    page.evaluate("window.originalMessage = document.querySelector('.message-history .message')")

    def scroll_to(top):
        log.evaluate('(e, top) => e.scrollTop = top', top)
        return log.evaluate('e => e.scrollTop')

    def sync():
        snapshot['lastSync'] += 1
        page.clock.fast_forward(3100)
        page.wait_for_function('() => !document.querySelector(".message-history").textContent.includes("正在读取")')

    def position_unchanged(top):
        assert abs(log.evaluate('e => e.scrollTop') - top) <= 1, 'Background sync moved the reading position'
        assert page.evaluate("window.originalMessage === document.querySelector('.message-history .message')"), 'Existing message DOM was replaced'

    # A focused conversation must not re-center the focused message on every poll.
    top = scroll_to(240)
    with page.expect_response('**/amr-test-work/api/history'):
        sync()
    page.wait_for_load_state('networkidle')
    position_unchanged(top)
    checks.append('focused history keeps its reading position on a no-op sync')

    # Upstream returns a rolling window, not the entire history already on screen.
    responses['qa'] = rows[5:] + [dict(seed, id=f'qa:{i}', seq=i, text=f'同步追加消息 {i}') for i in range(101, 104)]
    sync()
    expect(messages).to_have_count(103)
    expect(messages.first.locator('.message-text')).to_have_text(rows[0]['text'])
    expect(messages.last.locator('.message-text')).to_have_text('同步追加消息 103')
    assert 'aroundSeq' not in calls[-1], 'Background sync must fetch latest messages beyond the original focus window'
    position_unchanged(top)
    page.screenshot(path=str(out / 'reading-after-append.png'))
    checks.append('rolling windows append new messages once, retain old records and DOM, and do not move the reader')

    page.get_by_role('button', name='最新消息', exact=True).click()
    expect(messages).to_have_count(98)
    page.wait_for_function('() => { const e=document.querySelector(".message-history"); return e.scrollHeight-e.clientHeight-e.scrollTop<2; }')
    page.evaluate("window.originalMessage = document.querySelector('.message-history .message')")
    top = scroll_to(400)
    with page.expect_response('**/amr-test-work/api/history'):
        sync()
    page.wait_for_load_state('networkidle')
    position_unchanged(top)
    checks.append('latest-message navigation still works; subsequent no-op polls do not jump to bottom')

    # Even at the bottom, passive arrivals must not force a scrollbar change.
    top = scroll_to(10**9)
    responses['qa'].append(dict(seed, id='qa:104', seq=104, text='底部阅读时收到的新消息'))
    sync()
    expect(messages).to_have_count(99)
    position_unchanged(top)
    checks.append('new messages preserve scrollTop even when the reader was at the bottom')

    # Scroll during the in-flight request; completion must respect the new position.
    hold = True
    sync()
    expect(log.get_by_text('正在读取…', exact=True)).to_have_count(0)
    top = scroll_to(650)
    page.wait_for_timeout(50)
    assert delayed
    responses['qa'].append(dict(seed, id='qa:105', seq=105, text='延迟返回的新消息'))
    delayed.pop(0).fulfill(json=deepcopy(responses['qa']))
    expect(messages).to_have_count(100)
    position_unchanged(top)
    hold = False
    checks.append('scrolling during a request is respected and background refresh adds no loading row')

    def send(route):
        body = route.request.post_data_json
        responses['qa'].append(dict(seed, id='qa:106', seq=106, text=body['content'], own=True))
        route.fulfill(json={'state': 'sent'})

    page.route('**/amr-test-work/api/messages/send', send)
    page.get_by_role('textbox', name='消息内容', exact=True).fill('主动发送后查看最新消息')
    page.get_by_role('button', name='发送', exact=True).click()
    expect(messages).to_have_count(101)
    expect(messages.last.locator('.message-text')).to_have_text('主动发送后查看最新消息')
    page.wait_for_function('() => { const e=document.querySelector(".message-history"); return e.scrollHeight-e.clientHeight-e.scrollTop<2; }')
    assert page.evaluate("window.originalMessage === document.querySelector('.message-history .message')")
    checks.append('an explicit send appends its receipt and scrolls to latest without discarding loaded history')

    # A stale response cannot append messages to another active conversation.
    hold = True
    sync()
    page.wait_for_timeout(50)
    assert delayed
    stale = delayed.pop(0)
    hold = False
    page.get_by_role('button', name='全部会话', exact=False).click()
    page.get_by_role('dialog').get_by_role('button').filter(has_text='测试负责人').click()
    expect(messages).to_have_count(1)
    expect(log).to_contain_text('另一个会话的消息')
    stale.fulfill(json=deepcopy(responses['qa']))
    page.wait_for_load_state('networkidle')
    expect(messages).to_have_count(1)
    expect(log).not_to_contain_text('延迟返回的新消息')
    checks.append('switching chats isolates history and ignores delayed responses from the previous chat')

    page.set_viewport_size({'width': 390, 'height': 844})
    page.goto(base + '/amr-test-work/?view=messages')
    page.wait_for_load_state('networkidle')
    expect(messages).to_have_count(101)
    page.evaluate("window.originalMessage = document.querySelector('.message-history .message')")
    top = scroll_to(350)
    responses['qa'].append(dict(seed, id='qa:107', seq=107, text='窄窗口追加消息'))
    sync()
    expect(messages).to_have_count(102)
    position_unchanged(top)
    page.screenshot(path=str(out / 'reading-mobile.png'), full_page=True)
    checks.append('a narrow 390px view also appends messages without interrupting reading')
