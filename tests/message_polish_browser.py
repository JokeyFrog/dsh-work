"""Message layout and task-driven motion checks, called by test:ui."""
from copy import deepcopy
from playwright.sync_api import expect


def verify_message_polish(page, base, out, checks):
    snapshot = page.request.get(base + '/amr-test-work/api/state').json()
    snapshot.update(syncStatus='idle', paused=False, controllerActivities=[], backgroundActivity={}, outgoingMessages=[])
    snapshot['runs'] = [dict(id='queued-work', state='queued', todoIds=[snapshot['todos'][0]['id']])]
    snapshot['bindings'] = [b for b in snapshot['bindings'] if b['chatId'] != 'qa']
    controller = next(p['controller'] for p in snapshot['projects'] if p.get('controller'))
    controller.update(enabled=True, phase='idle')
    progress = snapshot['workProgress']
    progress.update(processingMessages=0, runningTodos=0, waitingMessages=12, pendingTodos=8, draftReplies=0)
    page.route('**/amr-test-work/api/state', lambda route: route.fulfill(json=deepcopy(snapshot)))
    messages = [m for m in snapshot['messages'] if m['chatId'] == 'qa']
    prior = dict(messages[0], id='previous-day', time=messages[0]['time'] - 86400000, seq=1, text='昨天已收到回归要求。')
    text = '本轮回归结果已核对：8 项通过，2 项等待补充日志后复测。\n\n下一步：请确认设备 D42 的固件版本，再安排重连场景。\n日志文件：' + 'device_reconnect_' * 12 + '.log'
    latest = dict(messages[0], id='long-peer', seq=100, own=False, text=text)
    quoted_text = '设备 A 的断线重连需要保留日志。' * 10
    latest['quote'] = dict(kind='text', senderName='周工', seq=12, text=quoted_text)
    image = dict(prior, id='quote-image', seq=96, time=latest['time'], own=True, text='按这张图复测',
                 quote=dict(kind='image', senderName='张工', seq=4),
                 attachment=dict(kind='image', source='im', name='重连截图.png', fileId='quoted.png', key='quote-fixture', size=68))
    page.route('**/amr-test-work/api/history', lambda route: route.fulfill(json=[prior, *messages, image, latest]))
    page.route('**/amr-test-work/api/files/download', lambda route: route.fulfill(json={'ok':True}))
    # The attachment is a screenshot of a synthetic log with a realistic wide aspect ratio.
    log = page.context.browser.new_page()
    log.set_content('<pre style="width:480px;padding:18px;background:#182636;color:#e6ebf0">D42 · 设备重连测试<br>10:54:46   reconnect   E42 timeout<br>10:54:51   retry       connected</pre>')
    preview = log.locator('pre').screenshot()
    log.close()
    page.route('**/amr-test-work/api/files/preview?*', lambda route: route.fulfill(content_type='image/png',body=preview))

    def visit():
        page.goto(base + '/amr-test-work/?view=messages')
        page.wait_for_load_state('networkidle')
        expect(page.locator('.message-history .message').first).to_be_visible()

    def animated_stages():
        return page.locator('.work-stage').evaluate_all("""stages => stages.filter(stage =>
            stage.querySelector('svg').getAnimations({subtree:true}).some(a => a.playState === 'running')
        ).map(stage => stage.querySelector('b').textContent)""")

    visit()
    expect(page.locator('.message-day')).to_have_count(2)
    expect(page.locator('.message-text').last).to_have_text(text)
    quote = page.locator('.quoted-bubble').last
    expect(quote.locator('blockquote')).to_contain_text('周工')
    quote.get_by_role('button', name='展开引用').click()
    expect(quote.locator('.quote-excerpt')).to_have_text(quoted_text)
    quote.get_by_role('button', name='收起引用').click()
    thumb = page.get_by_role('button', name='查看引用原图')
    expect(thumb.locator('img')).to_be_visible()
    assert thumb.bounding_box()['width'] > 100
    page.locator('.quoted-bubble').first.screenshot(path=str(out / 'quoted-image.png'))
    thumb.click()
    expect(page.locator('.image-preview-large')).to_be_visible()
    page.keyboard.press('Escape')
    expect(page.locator('.image-preview-large')).to_have_count(0)
    assert quote.locator('blockquote').bounding_box()['y'] < quote.locator('.message-text').bounding_box()['y']
    checks.append('text quote above the reply with expansion and image quote with original preview')
    assert animated_stages() == [], 'Waiting work must not animate idle characters'
    expect(page.locator('.work-stages svg').first).to_have_attribute('viewBox', '0 0 96 104')
    for width, height in [(1920, 1080), (1280, 900), (900, 900), (620, 900), (390, 844)]:
        page.set_viewport_size({'width':width, 'height':height})
        filters = page.get_by_role('group', name='相关消息筛选')
        buttons = filters.get_by_role('button')
        assert buttons.all_text_contents() == ['全部', '', '私聊', '待回复']
        mention = filters.get_by_role('button', name='@我/所有人', exact=True)
        expect(mention.locator('svg')).to_have_count(1)
        boxes = [button.bounding_box() for button in buttons.all()]
        assert max(box['y'] for box in boxes) - min(box['y'] for box in boxes) < 1, boxes
        assert round(filters.bounding_box()['height']) <= 34
        # A smaller split pane may scroll internally; labels must never shrink or wrap.
        assert filters.evaluate('e => e.clientWidth <= e.parentElement.clientWidth')
        if width >= 1280 or width <= 620:
            assert filters.evaluate('e => e.scrollWidth <= e.clientWidth + 1')
        for label in ['@我/所有人', '私聊', '待回复', '全部']:
            filters.get_by_role('button', name=label, exact=True).click()
            expect(filters.get_by_role('button', name=label, exact=True)).to_have_attribute('aria-pressed', 'true')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        if width == 390:
            thumb.scroll_into_view_if_needed()
            expect(thumb.locator('img')).to_be_visible()
            assert thumb.bounding_box()['width'] <= 222
            page.locator('.quoted-bubble').first.screenshot(path=str(out / 'quoted-image-mobile.png'))
            quote.screenshot(path=str(out / 'quoted-text-mobile.png'))
        assert page.locator('.chat-header h2').bounding_box()['height'] < 30, 'Conversation title should fit without being squeezed by actions'
        expect(page.locator('.chat-header p')).to_have_count(0)
        if width >= 1280:
            assert page.locator('.chat-header').bounding_box()['height'] <= 54
        bubble = page.locator('.message-text').first
        assert bubble.evaluate("e => parseFloat(getComputedStyle(e).paddingTop) + parseFloat(getComputedStyle(e).paddingBottom)") <= 12
        field = page.get_by_role('textbox', name='消息内容', exact=True)
        field.fill('核对后回复。\n补充一行说明。')
        field.focus()
        expect(page.locator('.message-composer button.primary')).to_be_enabled()
        surface, send = page.locator('.composer-surface').bounding_box(), page.locator('.message-composer button.primary').bounding_box()
        assert surface['x'] <= send['x'] and send['x'] + send['width'] <= surface['x'] + surface['width'] + 1
        page.locator('.message-composer').scroll_into_view_if_needed()
        page.locator('.message-history').evaluate('e => e.scrollTop = e.scrollHeight')
        page.screenshot(path=str(out / f'chat-{width}.png'), full_page=True)
    checks.append('compact header without unbound placeholder, icon-only mention filter, tight bubbles, complete multiline messages and contained composer at 1920, 1280, 900, 620 and 390px')

    page.set_viewport_size({'width':1920, 'height':1080})
    visit()
    page.emulate_media(color_scheme='dark')
    page.screenshot(path=str(out / 'chat-dark.png'))
    page.emulate_media(color_scheme='light')
    # Move through actual work and completion without remounting the page.
    snapshot['syncStatus'] = 'syncing'
    expect(page.locator('.pixel-sync')).to_have_class('work-stage pixel-sync active', timeout=10000)
    assert animated_stages() == ['消息同步']
    snapshot['syncStatus'] = 'idle'
    controller['phase'] = 'running'
    progress['processingMessages'] = 2
    expect(page.locator('.pixel-triage')).to_have_class('work-stage pixel-triage active', timeout=10000)
    expect(page.locator('.pixel-sync .pixel-body')).to_have_css('animation-name', 'none')
    assert animated_stages() == ['助理整理']
    progress['runningTodos'] = 1
    mr = dict(url='https://fixture.test/mr/1', branch='feature', targetBranch='develop', commit='a'*40, state='open')
    merge = dict(snapshot['todos'][0], state='tracking', requestTracking=mr, pullRequest=mr)
    approval = dict(mr, projectId=merge['projectId'], id='merge', owner='fixture', approvedAt=1, state='queued')
    merge['mergeApprovals'] = [approval]
    snapshot['todos'] = [merge]
    expect(page.locator('.pixel-execute small')).to_have_text('1 项执行中', timeout=10000)
    assert animated_stages() == ['助理整理'], 'Confirmed merge queue is counted but does not animate a waiting worker'
    snapshot['runs'][0]['state'] = 'running'
    expect(page.locator('.pixel-execute')).to_have_class('work-stage pixel-execute active', timeout=10000)
    snapshot['runs'][0]['state'] = 'queued'
    expect(page.locator('.pixel-execute')).to_have_class('work-stage pixel-execute', timeout=10000)
    approval.update(state='sent', sessionId='merge-session', sessionState='running')
    expect(page.locator('.pixel-execute')).to_have_class('work-stage pixel-execute active', timeout=10000)
    assert animated_stages() == ['助理整理', '项目执行']
    snapshot['outgoingMessages'] = [dict(id='sending-work', state='sending')]
    expect(page.locator('.pixel-feedback')).to_have_class('work-stage pixel-feedback active', timeout=10000)
    assert animated_stages() == ['助理整理', '项目执行', '反馈会话']
    page.screenshot(animations='disabled', path=str(out / 'working-characters.png'))
    page.emulate_media(reduced_motion='reduce')
    assert animated_stages() == []
    page.emulate_media(reduced_motion='no-preference')
    controller['phase'] = 'error'
    progress.update(processingMessages=0, runningTodos=0)
    approval.update(state='uncertain', sessionState='done')
    snapshot['syncStatus'] = 'error'
    snapshot['runs'] = []
    snapshot['outgoingMessages'] = []
    expect(page.locator('.pixel-execute .pixel-body')).to_have_css('animation-name', 'none', timeout=10000)
    assert animated_stages() == [], 'Errors and pending work must not look busy'
    page.screenshot(path=str(out / 'idle-characters.png'))
    checks.append('sync, triage, merge execution and sending animate only while working; queued merges are counted without animation; completion, errors and reduced-motion stop all sprite animations')

    page.get_by_role('button', name='反馈会话提示', exact=True).focus()
    expect(page.get_by_role('dialog', name='反馈会话详情')).to_be_visible()
    page.keyboard.press('Escape')
    expect(page.get_by_role('dialog', name='反馈会话详情')).to_have_count(0)
    checks.append('detailed sprites keep accessible keyboard popovers and Escape dismissal')

    page.route('**/amr-test-work/api/files/preview?*', lambda route: route.fulfill(status=503, json={'error': '暂时无法读取图片'}), times=1)
    visit()
    page.locator('.quote-image').scroll_into_view_if_needed()
    retry = page.get_by_role('button', name='重新加载引用图片')
    expect(retry).to_be_visible()
    expect(page.locator('.quoted-bubble').first.locator('.message-text')).to_have_text(image['text'])
    retry.click()
    expect(thumb.locator('img')).to_be_visible()
    checks.append('quoted image can be retried after a failed preview while its reply text stays visible')
