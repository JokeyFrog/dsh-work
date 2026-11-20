"""Queued delivery regressions called by the repository's composer browser entry."""
from urllib.parse import parse_qs, urlparse
from pathlib import Path
from playwright.sync_api import expect


def verify_composer_queue(page, goto, shot, checks):
    pending, requests = [], []

    def hold(route):
        request = route.request
        item = (parse_qs(urlparse(request.url).query)['name'][0]
                if 'send-file?' in request.url else request.post_data_json['content'])
        requests.append(item)
        pending.append(route)

    page.route('**/api/messages/send**', hold)
    file = lambda name: {'name': name, 'mimeType': 'image/png',
                         'buffer': Path('assets/bot-avatars/2.png').read_bytes()}

    def setup(files, text='截图说明'):
        goto('messages')
        requests.clear(); pending.clear()
        field = page.get_by_role('textbox', name='消息内容', exact=True)
        field.fill(text)
        page.get_by_label('选择文件副本').set_input_files([file(name) for name in files])
        return field, page.locator('.message-composer button.primary')

    def receipt(state='sent'):
        pending.pop(0).fulfill(json={'state': state})

    def waiting(expected):
        page.wait_for_timeout(150)
        assert requests == expected, requests
        assert len(pending) == 1

    field, send = setup(['first.png'])
    send.click()
    waiting(['first.png'])
    expect(send).to_be_disabled()
    receipt()
    waiting(['first.png', '截图说明'])
    receipt()
    expect(field).to_have_value('')
    checks.append('one image is acknowledged before text starts')

    field, send = setup([], '前面旧内容后面')
    field.evaluate("""e => {
        e.setSelectionRange(2, 5);
        const data = new DataTransfer();
        for (const name of ['paste-1.png', 'paste-2.png'])
            data.items.add(new File(['fixture'], name, {type:'image/png'}));
        data.setData('text/plain', '图中所示');
        e.dispatchEvent(new ClipboardEvent('paste', {bubbles:true, clipboardData:data}));
    }""")
    expect(field).to_have_value('前面图中所示后面')
    assert field.evaluate('e => [e.selectionStart, e.selectionEnd]') == [6, 6]
    send.click()
    waiting(['paste-1.png']); receipt()
    waiting(['paste-1.png', 'paste-2.png']); receipt()
    waiting(['paste-1.png', 'paste-2.png', '前面图中所示后面']); receipt()
    expect(field).to_have_value('')
    checks.append('one clipboard paste inserts its text at the selection and queues its images in order')

    field, send = setup(['first.png', 'second.png'])
    # Repeated additions append, including paste and drop.
    page.get_by_label('选择文件副本').set_input_files(file('third.png'))
    for event in ['paste', 'drop']:
        field.evaluate('''(field, type) => {
        const name = type + '.png';
        const dt = new DataTransfer(); dt.items.add(new File(['fixture'], name, {type:'image/png'}));
        field.dispatchEvent(type === 'paste'
          ? new ClipboardEvent(type, {bubbles:true, clipboardData:dt})
          : new DragEvent(type, {bubbles:true, dataTransfer:dt}));
    }''', event)
    expect(page.locator('.composer-attachment')).to_have_count(5)
    page.get_by_role('button', name='移除附件', exact=True).last.click()
    page.get_by_role('button', name='移除附件', exact=True).last.click()
    expect(page.get_by_alt_text('待发送图片预览')).to_have_count(3)
    page.locator('.composer-attachments').evaluate('e => e.scrollTop = 0')
    shot('message-queue-preview')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    shot('message-queue-detail')
    send.click()
    waiting(['first.png'])
    # A second submit while waiting cannot add another request.
    field.evaluate("e => e.closest('form').requestSubmit()")
    waiting(['first.png'])
    receipt(); waiting(['first.png', 'second.png'])
    receipt(); waiting(['first.png', 'second.png', 'third.png'])
    receipt(); waiting(['first.png', 'second.png', 'third.png', '截图说明'])
    receipt()
    expect(field).to_have_value('')
    expect(page.locator('.composer-attachment')).to_have_count(0)
    checks.append('multiple selection, append, paste, drop, remove, serial acknowledgements and duplicate submit')

    for failure in ['unknown', 'http', 'network']:
        field, send = setup(['first.png', 'second.png', 'third.png'])
        send.click(); waiting(['first.png'])
        receipt(); waiting(['first.png', 'second.png'])
        if failure == 'http':
            pending.pop(0).fulfill(status=500, json={'error':'fixture failure'})
        elif failure == 'network':
            pending.pop(0).abort()
        else:
            receipt('unknown')
        expect(page.locator('.composer-status')).to_contain_text('发送未确认')
        expect(field).to_have_value('截图说明')
        expect(page.locator('.composer-attachment')).to_have_count(2)
        expect(send).to_be_disabled()
        assert requests == ['first.png', 'second.png']
        if failure == 'unknown':
            shot('message-queue-stopped')
            page.get_by_role('button', name='已核对，允许重发').click()
            send.click(); waiting(['first.png', 'second.png', 'second.png'])
            receipt(); waiting(['first.png', 'second.png', 'second.png', 'third.png'])
            receipt(); waiting(['first.png', 'second.png', 'second.png', 'third.png', '截图说明'])
            receipt(); expect(field).to_have_value('')
    checks.append('unknown, HTTP and network failure stop queue; explicit retry keeps confirmed items removed')
    field, send = setup(['first.png'])
    send.click(); waiting(['first.png']); receipt()
    waiting(['first.png', '截图说明']); receipt('unknown')
    expect(page.locator('.composer-status')).to_contain_text('发送未确认')
    expect(field).to_have_value('截图说明')
    expect(page.locator('.composer-attachment')).to_have_count(0)
    expect(send).to_be_disabled()
    checks.append('text failure retains text without restoring already delivered images')
    field, send = setup([], '纯文本')
    send.click(); waiting(['纯文本']); receipt(); expect(field).to_have_value('')
    field, send = setup(['only.png'], '')
    send.click(); waiting(['only.png']); receipt()
    expect(page.locator('.composer-attachment')).to_have_count(0)
    assert requests == ['only.png']
    checks.append('text-only and image-only remain supported')
    page.unroute('**/api/messages/send**', hold)

    # Use the actual history, composer, HTTP route, receipt and CLI adapter in the fixture.
    goto('messages')
    row = page.locator('.message-history article').filter(has_text='请汇总本轮设备接入回归结果').first
    row.get_by_role('button',name='引用这条消息').click()
    selected = page.get_by_label('待发送的引用')
    expect(selected).to_contain_text('请汇总本轮设备接入回归结果')
    field = page.get_by_role('textbox',name='消息内容',exact=True)
    field.fill('按这项再核对一次')
    page.get_by_role('button',name='取消引用').click()
    expect(field).to_have_value('按这项再核对一次')
    row.get_by_role('button',name='引用这条消息').click()
    field.press('ControlOrMeta+Enter')
    expect(page.locator('.quoted-bubble').filter(has_text='按这项再核对一次')).to_contain_text('引用 · 测试用户')
    page.get_by_role('button',name='全部会话',exact=False).first.click()
    page.locator('.chat-choice').filter(has_text='文件传输助手').click()
    composer = page.get_by_role('form', name='发送到 文件传输助手')
    expect(composer).to_be_visible()
    field.fill('留给自己的备忘')
    composer.get_by_role('button', name='发送', exact=True).click()
    expect(page.locator('.message.own').get_by_text('留给自己的备忘', exact=True)).to_be_visible()
    expect(field).to_have_value('')
    checks.append('file helper opens with a composer and shows an unquoted text message in its history')
    photo = page.locator('.message-history article').filter(has_text='测试截图.png').first
    photo.get_by_role('button',name='引用这条消息').click()
    expect(selected.locator('img')).to_be_visible()
    field.fill('按这张图复测')
    shot('composer-quote-image')
    page.locator('.message-composer button.primary').click()
    sent = page.locator('.quoted-bubble').filter(has_text='按这张图复测')
    expect(sent.locator('img')).to_be_visible()
    expect(selected).to_have_count(0)
    checks.append('text and image quote selection, cancel retaining typed text, keyboard send and quoted history readback')
