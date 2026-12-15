"""Game studio browser acceptance against the synthetic Work shell and isolated route data."""
import json
import re
from urllib.parse import urlsplit
from uuid import uuid4
from playwright.sync_api import expect

PROJECT = '11111111-1111-4111-8111-111111111111'
PROJECTS = '/amr-test-work/api/game-library/projects'
TITLE = '游戏工坊'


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

    gc_sync = {'enabled': True, 'intervalMinutes': 15, 'lastRunAt': 1795188600000}
    def make_stages(stage, audit_status='none', release_ver=None, analytics_uv=None):
        order = ['ideation', 'design', 'developing', 'testing', 'review', 'released', 'iterating', 'archived']
        labels = {
            'ideation': '立项调研', 'design': '原型设计', 'developing': '开发制作', 'testing': '测试验收',
            'review': '合规提审', 'released': '发布上线', 'iterating': '运营迭代', 'archived': '下架归档',
        }
        idx = order.index(stage)
        out = []
        for i, st in enumerate(order):
            if st == 'archived':
                status = 'active' if stage == 'archived' else 'pending'
            elif stage == 'archived':
                status = 'done'
            else:
                status = 'done' if i < idx else ('active' if i == idx else 'pending')
            if st == 'review' and audit_status == 'rejected' and stage == 'review':
                status = 'blocked'
            out.append({
                'stage': st,
                'label': labels[st],
                'status': status,
                'summary': f'{labels[st]}阶段状态',
                'checklist': [{'label': f'{labels[st]}核对项', 'done': st != 'archived' and i <= idx, 'detail': '已核对' if st != 'archived' and i <= idx else '待完成'}],
            })
        return out

    gc_games = [{
        'id': '22222222-2222-4222-8222-222222222222',
        'projectId': PROJECT,
        'projectName': '星屑收集',
        'gamePath': 'star-collector',
        'title': '星屑收集',
        'template': 'collector',
        'dimension': '2d',
        'orientation': 'portrait',
        'stage': 'developing',
        'stageMode': 'auto',
        'designBrief': '单手竖屏收集星屑，30 秒一局',
        'currentVersion': '1.0.0',
        'local': {
            'exists': True, 'built': True, 'buildId': 'b1024', 'buildBytes': 184320,
            'builtAt': '2026-11-24T08:00:00.000Z', 'versionsCount': 2, 'wxExported': True,
            'wxPackageBytes': 24000, 'preflightVerdict': 'pass', 'preflightSummary': '通过 (4/4)',
            'playtestPassed': True, 'playtestFpsAvg': 60, 'designConfirmed': True, 'qualityScore': 90, 'qualityGrade': 'A', 'qualityReady': True, 'slotsTotal': 4, 'slotsCustomized': 2,
            'todosPending': 1, 'todosRunning': 0, 'todosDone': 2, 'sourcesCount': 2,
        },
        'wechat': {
            'appid': 'wx1234567890abcdef', 'syncEnabled': True, 'syncIntervalMinutes': 15,
            'lastSyncAt': 1795188600000, 'lastSyncStatus': 'ok', 'lastSyncSource': 'wechat-api',
            'devUpload': {'version': '1.0.0', 'uploadedAt': 1795188500000, 'status': 'uploaded', 'source': 'wechat-cli'},
            'experience': {'version': '1.0.0', 'updatedAt': 1795188550000, 'source': 'wechat-api'},
            'audit': {'status': 'none'},
            'release': {'status': 'unreleased'},
        },
        'timeline': [{'id': 'tl-1', 'at': 1795188500000, 'stage': 'developing', 'kind': 'wx-export', 'title': '导出微信小游戏包', 'source': 'studio'}],
        'createdAt': 1795188000000,
        'updatedAt': 1795188600000,
        'hasSecret': False,
        'hasAuthorizerToken': False,
        'hasCustomToken': False,
        'stages': make_stages('developing'),
    }]

    def gc_payload(extra=None):
        body = {
            'games': gc_games,
            'sync': gc_sync,
            'projects': [{'id': PROJECT, 'name': '星屑收集', 'path': '/example/device-tests'}],
            'env': {'wechatCli': True, 'gh': True, 'ghLogin': 'tester'},
        }
        if extra:
            body.update(extra)
        return body

    def gc_handler(route):
        req = route.request
        assert req.headers.get('x-hikwork-client') == '1'
        path = urlsplit(req.url).path
        data = req.post_data_json if req.method == 'POST' else None
        if path.endswith('/games') or path.endswith('/scan'):
            route.fulfill(json=gc_payload())
        elif path.endswith('/create'):
            new_id = str(uuid4())
            new_game = {
                'id': new_id,
                'projectId': data.get('projectId', PROJECT),
                'projectName': '星屑收集',
                'gamePath': data.get('gamePath', 'new-game'),
                'title': data['title'],
                'template': data.get('template', 'collector'),
                'dimension': '3d' if data.get('template') == 'voxel' else '2d',
                'orientation': data.get('orientation', 'portrait'),
                'stage': 'design',
                'stageMode': 'auto',
                'designBrief': data.get('designBrief', ''),
                'local': {'exists': True, 'built': True, 'buildId': 'init01', 'buildBytes': 96000, 'versionsCount': 1, 'wxExported': False, 'slotsTotal': 4, 'slotsCustomized': 0, 'todosPending': 0, 'todosRunning': 0, 'todosDone': 0, 'sourcesCount': 0},
                'wechat': {'appid': data.get('appid'), 'syncEnabled': True, 'syncIntervalMinutes': 15, 'lastSyncStatus': 'idle', 'audit': {'status': 'none'}, 'release': {'status': 'unreleased'}},
                'timeline': [{'id': str(uuid4()), 'at': 1795188700000, 'stage': 'design', 'kind': 'created', 'title': f"新建游戏《{data['title']}》", 'source': 'studio'}],
                'createdAt': 1795188700000,
                'updatedAt': 1795188700000,
                'hasSecret': False,
                'hasAuthorizerToken': False,
                'hasCustomToken': False,
                'stages': make_stages('design'),
            }
            gc_games.insert(0, new_game)
            route.fulfill(json=gc_payload({'game': new_game}))
        elif path.endswith('/wechat-config'):
            g = next(x for x in gc_games if x['id'] == data['gameId'])
            if data.get('appid'):
                g['wechat']['appid'] = data['appid']
            if data.get('appSecret'):
                g['hasSecret'] = True
            g['wechat']['syncEnabled'] = data.get('syncEnabled', True)
            g['wechat']['syncIntervalMinutes'] = data.get('syncIntervalMinutes', 15)
            route.fulfill(json=gc_payload({'game': g}))
        elif path.endswith('/sync'):
            for g in gc_games:
                if not data or not data.get('gameId') or g['id'] == data.get('gameId'):
                    g['wechat']['lastSyncStatus'] = 'ok'
                    g['wechat']['lastSyncAt'] = 1795188800000
                    g['wechat']['release'] = {'status': 'live', 'version': '1.0.0', 'releasedAt': 1795188750000, 'source': 'wechat-api'}
                    g['wechat']['analytics'] = {'refDate': '20261123', 'visitTotal': 1280, 'sessionCnt': 610, 'visitUv': 420, 'visitUvNew': 95, 'retainD1': 42.5, 'retainD7': 18.0, 'stayTimeUv': 64, 'shareUv': 38, 'fetchedAt': 1795188800000, 'source': 'wechat-api'}
                    g['stage'] = 'released'
                    g['stages'] = make_stages('released', analytics_uv=420)
            route.fulfill(json=gc_payload({'synced': len(gc_games), 'errors': 0}))
        elif path.endswith('/sync-settings'):
            gc_sync.update(data)
            route.fulfill(json={'sync': gc_sync})
        elif path.endswith('/update'):
            actions.append(('game-update',data))
            g = next(x for x in gc_games if x['id'] == data['gameId'])
            if data.get('stage'):
                g['stage'] = data['stage']
                g['stages'] = make_stages(data['stage'])
            if data.get('designBrief') is not None:
                g['designBrief'] = data['designBrief']
            if data.get('note'):
                g['timeline'].insert(0, {'id': str(uuid4()), 'at': 1795188900000, 'stage': g['stage'], 'kind': 'note', 'title': data['note'], 'source': 'user'})
            route.fulfill(json=gc_payload({'game': g}))
        elif path.endswith('/remove'):
            gc_games[:] = [x for x in gc_games if x['id'] != data['gameId']]
            route.fulfill(json=gc_payload({'ok': True}))
        else:
            route.fulfill(status=404, json={'error': '未知游戏中心路由'})

    page.route('**/api/game-center/**', gc_handler)
    return rows, model, detail, actions


def verify_game_studio(page, base, out, checks):
    rows, model, detail, actions = install_studio_browser_fixture(page)

    def step_tab(surface, label):
        return surface.get_by_role('navigation', name='游戏工坊流程').get_by_role('button', name=re.compile(label))

    def enter(view='research', query=''):
        page.goto(base + '/amr-test-work/?view=' + view + query, wait_until='networkidle')
        expect_game_studio(page, '游戏工坊')
        expected_step = {'research': '立项与灵感', 'messages': '立项与灵感', 'studio': '制作与打磨', 'publish': '预览与发布'}.get(view, '制作与打磨')
        expect(step_tab(page, expected_step)).to_have_attribute('aria-current', 'step')

    def screenshot(name):
        assert page.viewport_size == {'width': 1920, 'height': 1080}
        page.screenshot(path=str(out / ('studio-' + name + '.png')))

    def button(surface, label):
        return surface.get_by_role('button', name=label, exact=True)

    studio_games = []
    studio_state = {
        'relativePath': 'pig-wash',
        'project': PROJECT,
        'title': '小猪洗白白焕新版',
        'template': 'collector',
        'orientation': 'portrait',
        'build': {'buildId': 'b2048', 'bytes': 168000, 'builtAt': '2026-11-27T08:00:00.000Z'},
        'wxExported': False,
        'published': None,
        'design': {
            'schema': 1,
            'confirmed': False,
            'coreLoop': '',
            'touchControls': '',
            'artStyle': '',
            'juiceAndAudio': '',
            'sessionAndGoal': '',
            'referenceNotes': '',
        },
        'quality': {
            'score': 52,
            'grade': 'C',
            'readyForShelf': False,
            'checks': [
                {'id': 'design', 'label': '立项与需求确认', 'status': 'fail', 'detail': '未确认核心循环与触控手势'},
                {'id': 'layout', 'label': '视口布局与胶囊安全区', 'status': 'fail', 'detail': '右上角模式按钮与微信胶囊重叠'},
                {'id': 'fps', 'label': '60FPS 运行流畅度', 'status': 'warn', 'detail': '平均 34 FPS，建议优化粒子'},
            ],
            'blockers': ['缺少立项确认单：请先与用户明确核心循环与单指手势', '胶囊遮挡：右上角按钮侵入微信胶囊区'],
            'suggestions': ['将多按钮切换改为单指直觉滑动搓洗，增加Q弹缩放回弹与气泡粒子'],
        },
        'slots': {
            'hero': {'label': '主角小猪', 'file': 'assets/hero.png', 'size': [256, 256], 'transparent': True, 'record': {'source': 'template'}, 'history': 0, 'candidates': []},
        },
        'spend': {'openaiImages': 0, 'openaiUsd': 0, 'codexImages': 0, 'codexTokens': 0},
        'versions': [{'number': 1, 'note': '初版原型', 'createdAt': '2026-11-27T08:00:00.000Z', 'buildId': 'b2048', 'bytes': 168000}],
        'share': None,
        'updatedAt': '2026-11-27T08:00:00.000Z',
    }

    def tools(route):
        assert route.request.headers.get('x-hikwork-client') == '1'
        path = urlsplit(route.request.url).path
        data = route.request.post_data_json if route.request.method == 'POST' else {}
        if path.endswith('.zip'):
            route.fulfill(content_type='application/zip', body=b'PK fixture')
        elif path.endswith('/create-todo'):
            actions.append(('studio-todo',data))
            route.fulfill(json={'created':True,'todoId':'draft-task'})
        elif path.endswith('/list'):
            route.fulfill(json={'games': studio_games, 'env': {'gh': True, 'ghLogin': 'tester', 'cloudflared': True, 'wechatCli': True, 'openai': False, 'gemini': True, 'codex': True}})
        elif path.endswith('/create'):
            studio_state['relativePath'] = data.get('gamePath', 'pig-wash')
            studio_state['title'] = data.get('title', '小猪洗白白焕新版')
            studio_games[:] = [{
                'project': PROJECT, 'relativePath': studio_state['relativePath'], 'title': studio_state['title'],
                'template': 'collector', 'dimension': '2d', 'orientation': 'portrait',
                'built': True, 'wxExported': False, 'versions': 1, 'updatedAt': '2026-11-27T08:00:00.000Z',
            }]
            route.fulfill(json={'relativePath': studio_state['relativePath'], 'title': studio_state['title'], 'state': studio_state})
        elif path.endswith('/state'):
            route.fulfill(json=studio_state)
        elif path.endswith('/save-design'):
            studio_state['design'].update({
                'confirmed': bool(data.get('confirmed')),
                'confirmedBy': data.get('confirmedBy', 'user'),
                'coreLoop': data.get('coreLoop', ''),
                'touchControls': data.get('touchControls', ''),
                'artStyle': data.get('artStyle', ''),
                'juiceAndAudio': data.get('juiceAndAudio', ''),
                'sessionAndGoal': data.get('sessionAndGoal', ''),
                'referenceNotes': data.get('referenceNotes', ''),
            })
            if studio_state['design']['confirmed']:
                studio_state['quality']['checks'][0] = {'id': 'design', 'label': '立项与需求确认', 'status': 'pass', 'detail': '已与用户确认 5 大设计支柱'}
                studio_state['quality']['blockers'] = [b for b in studio_state['quality']['blockers'] if '立项' not in b]
                studio_state['quality']['score'] = 67
            route.fulfill(json={'design': studio_state['design'], 'state': studio_state})
        elif path.endswith('/build'):
            studio_state['versions'].insert(0, {'number': len(studio_state['versions']) + 1, 'note': data.get('note', '打磨构建'), 'createdAt': '2026-11-27T08:30:00.000Z', 'buildId': 'b2099', 'bytes': 172000})
            studio_state['build'] = {'buildId': 'b2099', 'bytes': 172000, 'builtAt': '2026-11-27T08:30:00.000Z'}
            route.fulfill(json={'build': studio_state['build'], 'state': studio_state})
        elif path.endswith('/playtest'):
            studio_state['quality'] = {
                'score': 92,
                'grade': 'S',
                'readyForShelf': True,
                'checks': [
                    {'id': 'design', 'label': '立项与需求确认', 'status': 'pass', 'detail': '已确认核心循环、单指触控与柔润美术调性'},
                    {'id': 'stability', 'label': '启动与运行稳定', 'status': 'pass', 'detail': '零报错进入局中，零外链请求'},
                    {'id': 'fps', 'label': '60FPS 运行流畅度', 'status': 'pass', 'detail': '微信视口实测平均 59 FPS（最低 52 FPS）'},
                    {'id': 'layout', 'label': '视口布局与胶囊安全区', 'status': 'pass', 'detail': '右上角胶囊零遮挡，仅 1 个悬浮控件（占比 6%）'},
                    {'id': 'craft', 'label': '美术定制与多轮打磨', 'status': 'pass', 'detail': '已完成 2 轮快照迭代与角色精灵定制'},
                    {'id': 'package', 'label': '微信首包体积预算', 'status': 'pass', 'detail': '构建产物 168 KiB，远低于 4 MiB 上限'},
                ],
                'blockers': [],
                'suggestions': [],
            }
            mini_png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
            route.fulfill(json={
                'passed': True, 'errors': [], 'phases': [{'phase': 'title'}, {'phase': 'playing'}],
                'fps': {'avg': 59, 'min': 52}, 'quality': studio_state['quality'],
                'shotPreviews': {'title': mini_png, 'mid': mini_png, 'end': mini_png},
                'state': studio_state,
            })
        elif path.endswith('/preflight'):
            route.fulfill(json={'verdict': 'warn', 'root': 'wx-minigame', 'bytes': 24000, 'budget': 4194304, 'checks': [{'label': '主包大小', 'status': 'pass', 'detail': '在预算内'}, {'label': '真机复核', 'status': 'warn', 'detail': '请在微信开发者工具中预览'}]})
        else:
            route.fulfill(json={'html': '<!doctype html><title>合成预览</title>', 'bytes': 45})

    page.route('**/api/game-studio/**', tools)
    page.route('**/examples/*.html', lambda r: r.fulfill(content_type='text/html; charset=utf-8', body='<!doctype html><button onclick="this.textContent=\'已开始\'">开始样例</button>'))

    # Legacy ?view=messages maps cleanly to 游戏工坊 (① 立项与灵感); invalid project prompts re-selection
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

    # Switch to ② 制作与打磨 in the unified 3-step studio for demos and 4 ZIP kits
    step_tab(page, '制作与打磨').click()
    expect(step_tab(page, '制作与打磨')).to_have_attribute('aria-current', 'step')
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

    # Switch to ③ 预览与发布 for preflight & playable HTML download
    step_tab(page, '预览与发布').click()
    expect(step_tab(page, '预览与发布')).to_have_attribute('aria-current', 'step')
    with page.expect_download() as item:
        button(page, '取回已构建的网页版').click()
    assert item.value.suggested_filename == 'game-preview.html'
    button(page, '检查本地工程').click()
    expect(page.get_by_text('在预算内', exact=True)).to_be_visible()
    screenshot('publish')

    # Verify new Game Studio workflow: create game -> confirm 5-pillar design spec -> 6-dimension quality gate & polish directive
    page.locator('header.studio-top').get_by_role('button', name='新建工程').click()
    create_section = page.get_by_role('region', name='新建双端游戏工程')
    create_section.get_by_label('项目内子目录').fill('pig-wash')
    create_section.get_by_label('游戏标题').fill('小猪洗白白焕新版')
    create_section.get_by_role('button', name='创建并进入立项').click()
    design_sheet = page.get_by_role('region', name='游戏立项与需求确认单')
    expect(design_sheet).to_contain_text('待确认需求')
    design_sheet.get_by_label('核心乐趣与30秒循环').fill('单指滑动搓洗泥巴小猪，绵密泡沫包裹后花洒冲净触发闪亮欢呼')
    design_sheet.get_by_label('单指直觉触控手势').fill('全屏单指直接在小猪身体涂抹搓洗，无需模式切换按钮墙')
    design_sheet.get_by_label('色彩调性与柔润材质').fill('暖阳木桶浴场配粉润柔光卡通材质，深褐泥点与洁净粉肤强对比')
    design_sheet.get_by_role('button', name='确认立项规格').click()
    expect(design_sheet).to_contain_text('已明确确认')
    screenshot('design-confirmed')

    step_tab(page, '制作与打磨').click()
    quality_card = page.get_by_role('region', name='上架品质把控')
    expect(quality_card).to_contain_text('尚未达到上架标准')
    expect(quality_card).to_contain_text('胶囊遮挡')
    page.get_by_role('region', name='构建、试玩与实机体检').get_by_role('button', name=re.compile('一键构建并体检')).click()
    expect(quality_card).to_contain_text('已达可上架标准')
    expect(quality_card).to_contain_text('92 分')
    quality_card.get_by_role('button', name='复制 AI 打磨指令').click()
    expect(page.get_by_text(re.compile('已复制 AI 打磨指令'))).to_be_visible()
    screenshot('craft-quality')
    button(page, '拟定开发任务').click()
    brief = page.get_by_role('dialog', name='拟定开发任务')
    expect(brief.get_by_label('任务标题')).to_have_value(re.compile('小猪洗白白'))
    button(brief,'关闭').click()
    assert not any(action[0]=='studio-todo' for action in actions)
    page.emulate_media(color_scheme='dark')
    screenshot('craft-quality-dark')
    page.emulate_media(color_scheme='light')
    studio_games.clear()
    checks.append('三步一体化游戏工坊：立项确认单门禁、2D/3D样例沙箱与ZIP下载、构建实机体检与6维品质把控、预览发布预检')

    # Verify redundant menus and memory center are absent from standalone navigation and empty-project binding works
    for redundant in ['记忆中心', '灵感素材', '预览发布']:
        assert page.locator('aside.nav').get_by_role('button', name=redundant).count() == 0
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

    # Verify 游戏中心 standalone view: 5-stage lifecycle, create game, WeChat config & real-time sync, light/dark theme
    page.goto(base + '/amr-test-work/?view=game-center', wait_until='networkidle')
    expect_game_studio(page, '游戏中心')
    expect(page.get_by_text('《星屑收集》').first).to_be_visible()
    button(page, '新建游戏').click()
    create_dlg = page.get_by_role('dialog', name='新建游戏')
    create_dlg.get_by_label('游戏名称').fill('星灯奇旅')
    create_dlg.get_by_label('项目内子目录').fill('star-lantern')
    button(create_dlg, '确认添加').click()
    expect(create_dlg).to_have_count(0)
    expect(page.get_by_text('《星灯奇旅》').first).to_be_visible()
    button(page, '配置微信接入').click()
    wx_dlg = page.get_by_role('dialog', name=re.compile('微信小游戏接入'))
    wx_dlg.get_by_label('微信小游戏 AppID').fill('wxabcdef1234567890')
    wx_dlg.get_by_label(re.compile('AppSecret')).fill('fixture-secret')
    button(wx_dlg, '保存并立即同步').click()
    expect(wx_dlg).to_have_count(0)
    expect(page.get_by_text('访问人数 420')).to_be_visible()
    expect(page.get_by_text('次日留存 42.5%')).to_be_visible()
    page.get_by_role('group', name='八阶段生命周期总览').get_by_role('button', name=re.compile('合规提审')).click()
    expect(page.get_by_role('heading', name='合规提审 · 核对清单')).to_be_visible()
    button(page, '真机与合规登记').click()
    qa_dlg = page.get_by_role('dialog', name=re.compile('真机验收与合规提审登记'))
    qa_dlg.get_by_label('iOS 真机通过').check()
    qa_dlg.get_by_label('小游戏 ICP 备案号').fill('浙ICP备20260001号')
    button(qa_dlg, '保存状态').click()
    expect(qa_dlg).to_have_count(0)
    update = next(v for k,v in reversed(actions) if k=='game-update')
    assert update['qa']['iosTested'] and not {'release','audit','archived','stageMode'} & update.keys()
    screenshot('game-center')
    page.emulate_media(color_scheme='dark')
    screenshot('game-center-dark')
    page.emulate_media(color_scheme='light')
    checks.append('游戏中心八阶段生命周期视图、真机与合规登记、留存数据同步、明暗主题')

    page.get_by_label('搜索游戏').fill('未收录的标题')
    expect(page.get_by_text('没有匹配的游戏')).to_be_visible()
    expect(page.locator('.gc-detail-header')).to_have_count(0)
    button(page,'清除筛选').click()
    page.locator('.gc-detail-header').get_by_role('button',name='发行与运营').click()
    expect_game_studio(page,'发行与运营')
    expect(page.get_by_role('region',name='微信版本进度')).to_contain_text('星灯奇旅')
    expect(page.get_by_role('region',name='运营数据')).to_contain_text('42.5%')
    screenshot('operations')
    page.emulate_media(color_scheme='dark')
    screenshot('operations-dark')
    page.emulate_media(color_scheme='light')
    button(page,'拟定迭代实验').click()
    brief = page.get_by_role('dialog',name='拟定开发任务')
    expect(brief.get_by_label('目标与依据')).to_have_value(re.compile('访问人数 420'))
    assert 'fixture-secret' not in brief.get_by_label('目标与依据').input_value()
    brief.get_by_label('验收条件').fill('核对指标口径\n记录复测结果')
    screenshot('operations-brief')
    button(brief,'确认加入开发待办').click()
    expect(page.get_by_role('main',name='开发待办')).to_be_visible()
    payload = next(v for k,v in actions if k=='studio-todo')
    assert payload['projectId']==PROJECT and payload['gamePath']=='star-lantern'
    assert payload['action']=='investigate'
    assert payload['acceptance']==['核对指标口径','记录复测结果']
    page.goto(base + '/amr-test-work/?view=operations&project=' + PROJECT + '&game=retired-game',wait_until='networkidle')
    expect(page.get_by_text('未找到对应的游戏')).to_be_visible()
    expect(button(page,'登记真机与审核')).to_have_count(0)
    checks.append('发行与运营按工程定位、空筛选、版本与真实来源、指标草稿需确认、人工登记不覆盖微信同步')
    # Verify the host shell and compact layout.
    page.goto(base + '/shell', wait_until='networkidle')
    nav = page.get_by_role('navigation', name='工作导航')
    for label in ['游戏工坊', '游戏中心', '开发待办', '发行与运营']:
        expect(button(nav, label)).to_be_visible()
    for redundant in ['记忆中心', '灵感素材', '预览发布']:
        assert nav.get_by_role('button', name=redundant).count() == 0
    button(nav, '游戏中心').click()
    host_frame = page.locator('iframe[title="小游戏工作台"]')
    expect_game_studio(host_frame.content_frame, '游戏中心')
    screenshot('game-center-host')
    host_frame.evaluate("e=>{e.style.width='390px'; e.style.maxWidth='390px';e.style.flex='none'; e.style.height='90vh'}")
    assert host_frame.content_frame.locator('html').evaluate('e=>e.scrollWidth <= e.clientWidth')
    screenshot('game-center-narrow')
    host_frame.evaluate("e=>{e.style.width='100%'; e.style.maxWidth='none'; e.style.flex='1'}")
    button(nav,'发行与运营').click()
    expect_game_studio(host_frame.content_frame,'发行与运营')
    button(host_frame.content_frame,'拟定复测任务').click()
    expect(button(host_frame.content_frame,'打开 Codex 草稿')).to_be_visible()
    button(host_frame.content_frame,'关闭').click()
    host_frame.evaluate("e=>{e.style.width='390px'; e.style.maxWidth='390px';e.style.flex='none'; e.style.height='90vh'}")
    assert host_frame.content_frame.locator('html').evaluate('e=>e.scrollWidth <= e.clientWidth')
    host_frame.screenshot(path=str(out / 'studio-operations-narrow.png'))
    button(nav, '游戏工坊').focus()
    button(nav, '游戏工坊').press('Enter')
    host_frame = page.locator('iframe[title="小游戏工作台"]')
    frame = host_frame.content_frame
    expect_game_studio(frame, '游戏工坊')
    step_tab(frame, '立项与灵感').click()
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
    checks.append('宿主主菜单四个入口、无记忆中心/灵感素材/预览发布重复菜单、1920×1080 与 390px 窄栏无横向溢出、跨菜单同步跳转项目待办')
    (out / 'game-studio-results.json').write_text(json.dumps({'viewport': page.viewport_size, 'checks': checks, 'narrowFrameCssPixels': 390, 'services': 'isolated browser fixture'}, ensure_ascii=False, indent=2), encoding='utf-8')
