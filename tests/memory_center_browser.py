import json
from playwright.sync_api import expect

def verify_memory_center(page, base, out):
    calls = []
    status = {'base': 'http://memory.fixture', 'username': 'fixture', 'connected': True, 'requests': []}
    resources = {'skills': [{'id': 's1', 'name': '知识接入', 'description': '项目知识分级阅读'}, {'id': 's2', 'name': '接口测试', 'description': '验证项目接口'}],
                 'mcps': [{'id': 'm1', 'name': '项目工具', 'description': '项目能力查询', 'installable': True}, {'id': 'm2', 'name': '需配置服务', 'description': '需本地参数', 'installable': False, 'reason': 'requires_local_configuration'}]}
    def intercept(route):
        name = route.request.url.split('/api/')[-1]
        if name == 'memory/connect' or name == 'memory/status': data = status
        elif name == 'memory/catalog': data = resources
        elif name == 'memory/prepare':
            body = route.request.post_data_json
            calls.append(body)
            data = dict(body, id='fixture-install', owner='fixture', state='suggested', createdAt=1,
                        command='请在设备接入回归项目中安装知识接入、接口测试和项目工具。', projects=[{'id': body['projectIds'][0], 'name': '设备接入回归'}])
        elif name == 'memory/submit':
            calls.append(route.request.post_data_json)
            data = {'sessionId': 'controller-session', 'command': '安装指令'}
        else:
            data = {'platforms': [{'id': 'workbench', 'name': '智能测试工作台', 'base': 'http://workbench.fixture', 'connected': True, 'username': 'fixture', 'capabilities': ['云端项目', '云端 Agent']},
                                  dict(status, id='memory', name='记忆中心', capabilities=['知识库', 'MCP', '技能', '文件服务'])]}
        route.fulfill(json=data)
    page.route('**/api/memory/**', intercept)
    page.route('**/api/platforms', intercept)
    page.route('**/memory-ui/**', lambda route: route.fulfill(content_type='text/html', body='<html lang="zh"><body><h1>原有平台完整界面</h1><p>页面操作区域</p></body></html>'))
    page.goto(base + '/shell')
    page.wait_for_load_state('networkidle')
    nav = page.get_by_role('navigation', name='工作导航')
    names = nav.get_by_role('button').all_text_contents()
    assert names.index('记忆中心') == names.index('待办事项') + 1, names
    nav.get_by_role('button', name='记忆中心', exact=True).click()
    frame = page.frame_locator('iframe[title="amr-test-work 智能测试工作台"]')
    expect(frame.get_by_role('heading', name='记忆中心', exact=True)).to_be_visible()
    for title in ['知识库', 'MCP 服务', '技能', '文件服务']:
        frame.get_by_role('button', name=title, exact=True).click()
        expect(frame.locator('iframe[title="记忆中心 · ' + title + '"]')).to_be_visible()
    frame.get_by_role('button', name='安装到项目', exact=True).click()
    panel = frame.get_by_role('complementary', name='项目安装')
    panel.get_by_role('checkbox', name='设备接入回归', exact=True).check()
    panel.get_by_role('button', name='选择当前结果').click()
    panel.get_by_role('button', name='MCP · 2', exact=True).click()
    expect(panel.get_by_role('checkbox', name='需配置服务', exact=False)).to_be_disabled()
    panel.get_by_role('checkbox', name='项目工具', exact=False).check()
    panel.get_by_role('button', name='生成主控安装指令').click()
    expect(panel.get_by_role('textbox', name='主控安装指令')).to_have_value('请在设备接入回归项目中安装知识接入、接口测试和项目工具。')
    assert calls[0]['skillIds'] == ['s1', 's2'] and calls[0]['mcpIds'] == ['m1'], calls
    page.screenshot(path=str(out / 'memory-center-install.png'), full_page=True)
    assert page.viewport_size == {'width': 1920, 'height': 1080}
    assert frame.locator('body').evaluate('e => e.scrollWidth <= innerWidth'), 'horizontal overflow'
    panel.get_by_role('button', name='交给主控安装', exact=True).click()
    expect(page.get_by_role('textbox', name='原生主控输入')).to_be_visible()
    assert calls[-1] == {'id': 'fixture-install'}
    page.get_by_role('button', name='更多', exact=True).click()
    page.get_by_role('menuitem', name='设置', exact=True).click()
    expect(frame.get_by_role('heading', name='平台连接', exact=True)).to_be_visible()
    expect(frame.get_by_role('main', name='设置').get_by_text('智能测试工作台', exact=True)).to_be_visible()
    page.screenshot(path=str(out / 'platform-connections.png'), full_page=True)
