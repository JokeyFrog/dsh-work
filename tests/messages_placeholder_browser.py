"""Verify that the retained Work messages entry is entirely inert."""
from urllib.parse import urlsplit

from playwright.sync_api import expect


TITLE = '消息功能暂未开放'


def expect_message_placeholder(surface):
    main = surface.get_by_role('main', name='消息', exact=True)
    expect(main.get_by_role('region', name=TITLE, exact=True)).to_be_visible()
    expect(main.get_by_role('heading', name=TITLE, exact=True)).to_be_visible()
    expect(main.get_by_text('此页面仅作预留。', exact=True)).to_be_visible()
    expect(main.locator('button, a, form, input, select, textarea, [contenteditable], [tabindex]')).to_have_count(0)


def verify_messages_placeholder(page, base, out, checks):
    traffic = []

    def observe(request):
        if urlsplit(request.url).path.startswith('/amr-test-work/api/'):
            traffic.append((request.method, request.url))

    def observe_socket(socket):
        traffic.append(('WebSocket', socket.url))

    page.on('request', observe)
    page.on('websocket', observe_socket)
    try:
        page.goto(base + '/amr-test-work/?view=messages', wait_until='networkidle')
        expect_message_placeholder(page)
        assert not traffic, traffic
        page.screenshot(path=str(out / 'messages-placeholder-standalone.png'), full_page=True)
        page.locator('aside.nav').get_by_role('button', name='待办事项', exact=True).click()
        expect(page.get_by_role('main', name='待办事项', exact=True)).to_be_visible()
        assert any('/api/state' in url for _, url in traffic), traffic

        page.goto(base + '/shell', wait_until='networkidle')
        frame = page.frame_locator('main iframe')
        expect(frame.get_by_role('main', name='待办事项', exact=True)).to_be_visible()
        navigation = page.get_by_role('navigation', name='工作导航')
        traffic.clear()
        messages = navigation.get_by_role('button', name='消息', exact=True)
        messages.focus()
        messages.press('Enter')
        expect_message_placeholder(frame)
        # Cross the normal 3 s Work polling interval: neither host navigation nor the iframe should poll.
        page.wait_for_timeout(3200)
        assert not traffic, traffic
        page.screenshot(path=str(out / 'messages-placeholder-work.png'), full_page=True)
        navigation.get_by_role('button', name='待办事项', exact=True).click()
        expect(frame.get_by_role('main', name='待办事项', exact=True)).to_be_visible()
        assert any('/api/state' in url for _, url in traffic), traffic
    finally:
        page.remove_listener('request', observe)
        page.remove_listener('websocket', observe_socket)
    checks.append('Messages is reachable directly and by Work keyboard navigation, has no controls or workbench network traffic, and can be left for Todos')
