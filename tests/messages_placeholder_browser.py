"""Game studio browser acceptance against the synthetic Work shell and isolated route data."""
import json
import re
from urllib.parse import urlsplit
from uuid import uuid4
from playwright.sync_api import expect

PROJECT = '11111111-1111-4111-8111-111111111111'
PROJECTS = '/amr-test-work/api/game-library/projects'
TITLE = '灵感素材'


def expect_game_studio(surface, heading=TITLE):
    expect(surface.get_by_role('main', name=heading).get_by_role('heading', name=heading)).to_be_visible()


def install_studio_browser_fixture(page):
    model = {'available': True, 'provider': 'fixture', 'model': 'demo'}
    rows = [{'id': PROJECT, 'name': '星屑收集'}]
    sources = [dict(id=str(uuid4()), category=kind, title=title, body=body, assetRef=ref, createdAt=1795188500000)
               for kind, title, body, ref in [('asset', '拾取反馈音效', '收集到星屑时播放短促的反馈音，不打断移动。', 'assets/pickup.ogg'),
                                                  ('news', '平台适配记录', '工具升级后需要重新核对画布尺寸和前后台切换。', '团队测试笔记')]]
    detail = {'projectId': PROJECT, 'sources': sources, 'analyses': []}
    actions = []

    def handler(route):
        req = route.request
        assert req.headers.get('x-hikwork-client') == '1'
        path = urlsplit(req.url).path
        data = req.post_data_json if req.method == 'POST' else None
        if path == PROJECTS:
            route.fulfill(json={'projects': rows, 'model': model})
        elif path == PROJECTS + '/' + PROJECT:
            route.fulfill(json=detail)
        elif path.endswith('/sources'):
            actions.append(('sources', data))
            source = dict(data, id=str(uuid4()), createdAt=1795188540000)
            sources.insert(0, source)
            route.fulfill(json={'source': source})
        elif path.endswith('/analyses'):
            actions.append(('analyses', data))
            suggestions = [dict(id=str(uuid4()), title=title, detail=text, sourceIds=data['sourceIds']) for title, text in [
                ('验证单关结算与重开', '在微信预览中完成一局并重开，记录得分和状态复位结果。'),
                ('检查触控区域', '核对顶部胶囊与玩家可操作区域的间距。')]]
            analysis = dict(id=str(uuid4()), createdAt=1795188600000, provider='fixture', model='demo', sourceIds=data['sourceIds'], suggestions=suggestions)
            detail['analyses'].insert(0, analysis)
            route.fulfill(json={'analysis': analysis})
        elif path.endswith('/confirm'):
            actions.append(('confirm', data))
            ids = []
            for s in detail['analyses'][0]['suggestions']:
                if s['id'] in data['suggestionIds']:
                    s.setdefault('todoId', str(uuid4()))
                    ids.append(s['todoId'])
            route.fulfill(json={'todoIds': ids})
        else:
            route.fulfill(status=404, json={'error': '未知回归路由'})

    page.route('**/api/game-library/**', handler)
    return rows, model, detail, actions


def verify_game_studio(page, base, out, checks):
    rows, model, detail, actions = install_studio_browser_fixture(page)

    def enter(view='research', query=''):
        page.goto(base + '/amr-test-work/?view=' + view + query, wait_until='networkidle')
        expected = {'research': '灵感素材', 'messages': '灵感素材', 'studio': '游戏工坊', 'publish': '预览发布'}.get(view, '游戏工坊')
        expect_game_studio(page, expected)

    def screenshot(name):
        assert page.viewport_size == {'width': 1920, 'height': 1080}
        page.screenshot(path=str(out / ('studio-' + name + '.png')))

    def button(surface, label):
        return surface.get_by_role('button', name=label, exact=True)

    def tools(route):
        assert route.request.headers.get('x-hikwork-client') == '1'
        path = urlsplit(route.request.url).path
        if path.endswith('.zip'):
            route.fulfill(content_type='application/zip', body=b'PK fixture')
        elif path.endswith('/list'):
            route.fulfill(json={'games': [], 'env': {'gh': True, 'ghLogin': 'tester', 'cloudflared': True, 'wechatCli': True, 'openai': False, 'codex': True}})
        elif path.endswith('/preflight'):
            route.fulfill(json={'verdict': 'warn', 'root': 'wx-minigame', 'bytes': 24000, 'budget': 4194304, 'checks': [{'label': '主包大小', 'status': 'pass', 'detail': '在预算内'}, {'label': '真机复核', 'status': 'warn', 'detail': '请在微信开发者工具中预览'}]})
        else:
            route.fulfill(json={'html': '<!doctype html><title>合成预览</title>', 'bytes': 45})

    page.route('**/api/game-studio/**', tools)
    page.route('**/examples/*.html', lambda r: r.fulfill(content_type='text/html; charset=utf-8', body='<!doctype html><button onclick="this.textContent=\'已开始\'">开始样例</button>'))

    # Legacy ?view=messages maps cleanly to 灵感素材; invalid project prompts re-selection
    enter('messages', '&project=retired')
    expect(page.get_by_role('heading', name='原项目已不可用')).to_be_visible()
    page.get_by_label('工作项目').select_option(PROJECT)
    expect(page.get_by_role('heading', name='案例素材库')).to_be_visible()
    button(page, '添加资料').click()
    form = page.get_by_role('dialog', name='添加资料')
    button(form, '填入参考：从单关原型到微信预览').click()
    expect(form.get_by_label('来源网址')).to_have_value('https://x.com/finiyang/status/2123725927414972793')
    assert not actions
    button(form, '保存资料').click()
    expect(form).to_have_count(0)
    source = detail['sources'][0]
    assert actions[-1][1]['category'] == 'case'
    subsets = page.get_by_role('group', name='资料类型筛选')
    subsets.get_by_role('button', name=re.compile('新闻')).click()
    expect(page.get_by_role('heading', name='平台适配记录')).to_be_visible()
    page.get_by_label('搜索项目资料').fill('找不到的素材')
    button(page, '清除筛选').click()
    page.get_by_label('选择来源：' + source['title']).check()
    button(page, '分析所选来源').click()
    expect(button(page, '确认生成待办（0）')).to_be_disabled()
    assert not any(k == 'confirm' for k, _ in actions)
    expect(page.get_by_text('依据：' + source['title'], exact=True).first).to_be_visible()
    page.get_by_role('checkbox', name='验证单关结算与重开').check()
    screenshot('review')
    expect(page.locator('.studio-search input')).to_have_css('padding-inline-start', '36px')
    page.emulate_media(color_scheme='dark')
    expect(page.locator('html')).to_have_css('color-scheme', 'dark')
    screenshot('review-dark')
    page.emulate_media(color_scheme='light')
    button(page, '确认生成待办（1）').click()
    expect(page.get_by_text('已生成待办', exact=True)).to_be_visible()
    assert actions[-1] == ('confirm', {'analysisId': detail['analyses'][0]['id'], 'suggestionIds': [detail['analyses'][0]['suggestions'][0]['id']], 'confirmed': True})
    checks.append('历史路由兼容、失效项目重选、手动采纳示例、类型/关键词筛选、按来源分析、仅确认选中的待办建议')

    # Navigate to top-level 游戏工坊 for demos and 4 ZIP kits
    page.get_by_role('navigation', name='人机协作阶段').get_by_role('button', name=re.compile('游戏工坊')).click()
    expect_game_studio(page, '游戏工坊')
    expect(page.locator('iframe')).to_have_count(0)
    for game in ['collector', 'voxel']:
        page.get_by_label('选择样例').select_option(game)
        button(page, '开始试玩').click()
        frame = page.locator('iframe')
        expect(frame).to_have_attribute('sandbox', 'allow-scripts')
        expect(frame).to_have_attribute('src', './examples/' + game + '.html')
        frame.content_frame.get_by_role('button', name='开始样例').click()
        expect(frame.content_frame.get_by_role('button', name='已开始')).to_be_visible()
        button(page, '关闭试玩').click()
        with page.expect_download() as item:
            button(page, '下载样例工程').click()
        assert item.value.suggested_filename == 'game-studio-' + game + '.zip'
    for label, file in [('下载原生模板', 'game-studio-starter.zip'), ('下载双端制作工具', 'game-studio-engine.zip')]:
        with page.expect_download() as item:
            button(page, label).click()
        assert item.value.suggested_filename == file
    screenshot('tools')

    # Navigate to top-level 预览发布 for preflight & playable HTML download
    page.get_by_role('navigation', name='人机协作阶段').get_by_role('button', name=re.compile('预览发布')).click()
    expect_game_studio(page, '预览发布')
    with page.expect_download() as item:
        button(page, '取回已构建的网页版').click()
    assert item.value.suggested_filename == 'game-preview.html'
    button(page, '检查本地工程').click()
    expect(page.get_by_text('在预算内', exact=True)).to_be_visible()
    screenshot('publish')
    checks.append('游戏工坊 2D/3D 样例沙箱与 ZIP 下载、预览发布预检与离线 HTML 取回')

    # Verify memory center is absent from navigation and empty-project binding works
    assert page.locator('aside.nav').get_by_role('button', name='记忆中心').count() == 0
    rows.clear()
    enter('research')
    expect(page.get_by_role('heading', name='从绑定本地项目开始')).to_be_visible()
    button(page, '绑定本地项目').first.click()
    expect(page.get_by_role('dialog').get_by_label('已打开的项目')).to_be_visible()
    page.keyboard.press('Escape')
    expect(page.get_by_role('dialog')).to_have_count(0)
    rows.append({'id': PROJECT, 'name': '星屑收集'})
    model.update(available=False, reason='尚未配置主控模型。')
    page.route('**/api/game-library/projects', lambda r: r.fulfill(status=503, json={'error': '暂时不可用'}), times=1)
    enter('research')
    expect(page.get_by_role('alert')).to_contain_text('暂时不可用')
    button(page, '重试读取').click()
    expect(button(page, '打开主控配置')).to_be_visible()
    page.get_by_label('选择来源：' + source['title']).check()
    expect(button(page, '分析所选来源')).to_be_disabled()
    expect(button(page, '添加资料')).to_be_enabled()
    model.update(available=True)
    checks.append('无记忆中心菜单、无项目可绑定、绑定弹窗取消、项目列表断线可重试、无主控模型时仍可采集和审阅')

    # Verify DSH host shell exposes 游戏工坊 / 灵感素材 / 开发待办 / 预览发布 as top-level main menus without 记忆中心
    page.goto(base + '/shell', wait_until='networkidle')
    nav = page.get_by_role('navigation', name='工作导航')
    for label in ['游戏工坊', '灵感素材', '开发待办', '预览发布']:
        expect(button(nav, label)).to_be_visible()
    assert nav.get_by_role('button', name='记忆中心').count() == 0
    button(nav, '灵感素材').focus()
    button(nav, '灵感素材').press('Enter')
    host_frame = page.locator('iframe[title="小游戏工作台"]')
    frame = host_frame.content_frame
    expect_game_studio(frame, '灵感素材')
    expect(frame.get_by_role('heading', name='案例素材库')).to_be_visible()
    screenshot('host')
    host_frame.evaluate("e=>{e.style.width='390px'; e.style.maxWidth='390px';e.style.flex='none'; e.style.height='90vh'}")
    expect(frame.locator('.studio-columns')).to_have_css('grid-template-columns', re.compile(r'^\d+(?:\.\d+)?px$'))
    assert frame.locator('html').evaluate('e=>e.scrollWidth <= e.clientWidth')
    screenshot('narrow-host')
    host_frame.screenshot(path=str(out / 'studio-narrow-panel.png'))
    host_frame.evaluate("e=>{e.style.width='100%'; e.style.maxWidth='none'; e.style.flex='1'}")
    button(frame, '查看项目待办').click()
    expect(page.locator('main iframe')).to_have_attribute('src', re.compile('view=todos.+project=' + PROJECT + '.+todoFilter=pending'))
    expect(page.frame_locator('main iframe').get_by_role('main', name='开发待办')).to_be_visible()
    checks.append('宿主主菜单平铺四阶段、无记忆中心、1920×1080 与 390px 窄栏无横向溢出、跨菜单同步跳转项目待办')
    (out / 'game-studio-results.json').write_text(json.dumps({'viewport': page.viewport_size, 'checks': checks, 'narrowFrameCssPixels': 390, 'services': 'isolated browser fixture'}, ensure_ascii=False, indent=2), encoding='utf-8')
