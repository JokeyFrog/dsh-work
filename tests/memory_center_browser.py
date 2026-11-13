import json
from playwright.sync_api import expect

def verify_memory_center(page, base, out):
    calls = []
    status = {'base': 'http://memory.fixture', 'username': 'fixture', 'connected': True, 'requests': []}
    resources = {'skills': [{'id': 's1', 'name': '知识接入', 'description': '项目知识分级阅读'}, {'id': 's2', 'name': '接口测试', 'description': '验证项目接口'}],
                 'mcps': [{'id': 'm1', 'name': '项目工具', 'description': '项目能力查询', 'installable': True}, {'id': 'm2', 'name': '需配置服务', 'description': '需本地参数', 'installable': False, 'reason': 'requires_local_configuration'}]}
    def intercept(route):
        name = route.request.url.split('/api/')[-1]
        if name in ['memory/connect', 'memory/status']: data = status
        elif name == 'memory/catalog': data = resources
        elif name == 'memory/resource':
            action = route.request.post_data_json['action']
            data = {
                'knowledge/catalog': {'items': [{'id': 'wiki', 'name': '项目知识', 'page_count': 1}]},
                'knowledge/tree': {'items': [{'path': '平台/使用/intro', 'title': '知识使用指南'}], 'total': 1},
                'knowledge/read': {'title': '知识使用指南', 'path': 'intro.md', 'content': '# 知识使用指南\n平台知识正文，直接在插件阅读。\n<script>throw new Error("unsafe")</script>'},
                'knowledge/search': {'results': [{'path': 'intro.md', 'title': '知识使用指南', 'snippet': '命中知识内容'}]},
                'skills/content': {'content': '# 项目接入技能\n完整技能正文'},
                'mcp/services': {'items': [dict(row, status='active', transport='http', entrypoint='http://memory.fixture/mcp', category='custom', tags=[], tools=[{'name': 'project_read', 'description': '读取项目知识', 'inputSchema': {'type': 'object'}}]) for row in resources['mcps']]},
                'files/list': {'files': [{'id': 'f1', 'name': '项目说明.md', 'size': 1200, 'file_type': 'text', 'state': 'ready', 'created_at': '2026-11-13T00:00:00Z', 'sha256': 'a'*64}], 'nodes': [{'id': 'n1', 'name': '文件主存储', 'role': 'primary', 'state': 'ready'}], 'page': {'total': 1, 'has_more': False}}
            }[action]
        elif name == 'memory/install':
            body = route.request.post_data_json
            calls.append(body)
            data = dict(body, id='fixture-install', owner='fixture', state='queued', createdAt=1, command='安装已选资源',
                        projects=[{'id': body['projectIds'][0], 'name': '设备接入回归'}], jobs=[{'projectId': body['projectIds'][0], 'sessionId': 'fixture-install-session', 'state': 'queued'}])
        else:
            data = {'platforms': [{'id': 'workbench', 'name': '智能测试工作台', 'base': 'http://workbench.fixture', 'connected': True, 'username': 'fixture', 'capabilities': ['云端项目', '云端 Agent']}, dict(status, id='memory', name='记忆中心', capabilities=['知识库','MCP','技能','文件服务'])]}
        route.fulfill(json=data)
    page.route('**/api/memory/**', intercept)
    page.route('**/api/platforms', intercept)
    page.goto(base + '/shell')
    page.wait_for_load_state('networkidle')
    nav = page.get_by_role('navigation', name='工作导航')
    names = nav.get_by_role('button').all_text_contents()
    assert names.index('记忆中心') == names.index('待办事项') + 1, names
    nav.get_by_role('button', name='记忆中心', exact=True).click()
    frame = page.frame_locator('iframe[title="amr-test-work 智能测试工作台"]')
    expect(frame.get_by_role('heading', name='记忆中心', exact=True)).to_be_visible()
    expect(frame.get_by_role('article', name='知识正文')).to_contain_text('平台知识正文')
    expect(frame.locator('iframe')).to_have_count(0)
    tree = frame.get_by_label('知识库树状目录',exact=True)
    expect(tree.get_by_role('button',name='知识使用指南',exact=True)).to_be_visible()
    tree.get_by_role('button',name='平台 1',exact=False).click()
    expect(tree.get_by_role('button',name='知识使用指南',exact=True)).to_have_count(0)
    tree.get_by_role('button',name='平台 1',exact=False).click()
    expect(tree.get_by_role('button',name='知识使用指南',exact=True)).to_be_visible()
    frame.get_by_role('searchbox', name='搜索知识内容').fill('指南')
    frame.get_by_role('button', name='搜索知识', exact=True).click()
    expect(frame.get_by_text('命中知识内容', exact=True)).to_be_visible()
    page.screenshot(path=str(out / 'memory-knowledge.png'), full_page=True)
    frame.get_by_role('navigation', name='记忆中心资源').get_by_role('button', name='技能', exact=False).click()
    frame.get_by_role('checkbox', name='选择技能 知识接入', exact=True).check()
    frame.get_by_role('checkbox', name='选择技能 接口测试', exact=True).check()
    expect(frame.get_by_role('complementary', name='技能详情')).to_contain_text('完整技能正文')
    page.screenshot(path=str(out / 'memory-skills.png'), full_page=True)
    frame.get_by_role('navigation', name='记忆中心资源').get_by_role('button', name='MCP 服务', exact=False).click()
    frame.get_by_role('checkbox', name='选择 MCP 项目工具', exact=True).check()
    expect(frame.get_by_role('checkbox', name='选择 MCP 需配置服务', exact=True)).to_be_disabled()
    frame.get_by_role('complementary', name='MCP 详情').get_by_text('project_read', exact=True).click()
    expect(frame.get_by_text('读取项目知识', exact=True)).to_be_visible()
    page.screenshot(path=str(out / 'memory-mcp.png'), full_page=True)
    frame.get_by_role('navigation', name='记忆中心资源').get_by_role('button', name='文件服务', exact=True).click()
    expect(frame.get_by_role('table')).to_contain_text('项目说明.md')
    expect(frame.get_by_text('文件主存储', exact=True)).to_be_visible()
    page.screenshot(path=str(out / 'memory-files.png'), full_page=True)
    frame.get_by_role('button', name='安装到项目 · 3', exact=True).click()
    panel = frame.get_by_role('complementary', name='项目安装')
    panel.get_by_role('checkbox', name='设备接入回归', exact=True).check()
    panel.get_by_role('button', name='安装', exact=True).click()
    expect(panel.get_by_role('status')).to_contain_text('独立安装对话')
    assert calls[0]['skillIds'] == ['s1','s2'] and calls[0]['mcpIds'] == ['m1'], calls
    assert len(calls) == 1 and calls[0]['requestId']
    expect(panel.get_by_role('button', name='等待创建安装对话', exact=True)).to_be_disabled()
    expect(panel.get_by_role('button', name='查看设备接入回归安装对话', exact=True)).to_be_visible()
    expect(panel).not_to_contain_text('主控')
    page.screenshot(path=str(out / 'memory-center-install.png'), full_page=True)
    assert page.viewport_size == {'width': 1920, 'height': 1080}
    assert frame.locator('body').evaluate('e => e.scrollWidth <= innerWidth'), 'horizontal overflow'
    page.get_by_role('button', name='更多', exact=True).click()
    page.get_by_role('menuitem', name='设置', exact=True).click()
    expect(frame.get_by_role('heading', name='平台连接', exact=True)).to_be_visible()
    page.screenshot(path=str(out / 'platform-connections.png'), full_page=True)
