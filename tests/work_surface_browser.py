"""UI regression against the configured, synthetic test:browser service only."""
import argparse
import base64
import re
import sys
import json
import time
from pathlib import Path
from playwright.sync_api import sync_playwright, expect


BROWSER_VIEWPORT = json.loads((Path(__file__).resolve().parents[1] / ".agents/rules/browser-viewport.json").read_text())

parser = argparse.ArgumentParser()
parser.add_argument('--sidebar-appearance-only', action='store_true')
parser.add_argument('--file-download-only', action='store_true')
parser.add_argument('--channel-commands-only', action='store_true')
parser.add_argument('--plugin-updates-only', action='store_true')
parser.add_argument('--project-dialog-only', action='store_true')
parser.add_argument('--memory-center-only', action='store_true')
parser.add_argument('--session-reference-only', action='store_true')
parser.add_argument('--native-chat-only', action='store_true')
parser.add_argument('--codex-runtime-only', action='store_true')
parser.add_argument('--conversation-cli-only', action='store_true')
parser.add_argument('--native-chat-audit-only', action='store_true')
parser.add_argument('--base-url', default='http://127.0.0.1:4324')
parser.add_argument('--message-experience-only', action='store_true')
parser.add_argument('--controller-layout-only', action='store_true')
parser.add_argument('--controller-handoff-only', action='store_true')
parser.add_argument('--controller-settings-only', action='store_true')
parser.add_argument('--message-activity-only', action='store_true')

parser.add_argument('--message-polish-only', action='store_true')
parser.add_argument('--message-scroll-only', action='store_true')
parser.add_argument('--lifecycle-review-only', action='store_true')
parser.add_argument('--merge-confirmation-only', action='store_true')
parser.add_argument('--answer-submit-only', action='store_true')
parser.add_argument('--review-blockers-only', action='store_true')
parser.add_argument('--connection-only', action='store_true')
parser.add_argument('--closure-only', action='store_true')
parser.add_argument('--mentions-only', action='store_true')
parser.add_argument('--composer-only', action='store_true')
parser.add_argument('--reply-suggestions-only', action='store_true')
parser.add_argument('--platform-relay-only', action='store_true')
parser.add_argument('--expect-send-failure', action='store_true')
parser.add_argument('--controller-images-only', action='store_true')
parser.add_argument('--sidebar-init-only', action='store_true')
parser.add_argument('--cast-only', action='store_true', help='Verify cast client with intercepted synthetic APIs; never installs a local binary')
parser.add_argument('--browser-files-only', action='store_true', help='Verify browser-owned files, portable cast download and native directory names')
parser.add_argument('--controller-context-only', action='store_true')
parser.add_argument('--controller-history-only', action='store_true')
parser.add_argument('--worker-report-only', action='store_true')
parser.add_argument('--todo-default-only', action='store_true')
parser.add_argument('--todo-time-only', action='store_true')
parser.add_argument('--todo-age-only', action='store_true')
parser.add_argument('--auto-progress-only', action='store_true')
parser.add_argument('--project-catalog-only', action='store_true')
parser.add_argument('--project-assistant-only', action='store_true')
parser.add_argument('--project-harness-only', action='store_true')
parser.add_argument('--todo-actions-only', action='store_true')
parser.add_argument('--styles-only', action='store_true')
parser.add_argument('--native-theme-css', help='Locally extracted DSH theme CSS for native visual comparison')
parser.add_argument('--native-controls-css', help='Locally extracted DSH frontend CSS for native visual comparison')
args = parser.parse_args()
base = args.base_url.rstrip('/')
out = Path('.runtime/verification/browser-files' if args.browser_files_only else '.runtime/verification/cast-client' if args.cast_only else '.runtime/verification/ui-style' if args.styles_only else '.runtime/verification/work-surface')
out.mkdir(parents=True, exist_ok=True)
checks = []

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, args=['--host-resolver-rules=MAP dsh.test 127.0.0.1','--no-proxy-server'] if args.browser_files_only else [])
    context = browser.new_context(viewport=BROWSER_VIEWPORT, device_scale_factor=1, permissions=['clipboard-read', 'clipboard-write'])
    page = context.new_page()
    width = page.viewport_size['width']
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    # Refuse to operate unless this is the explicit isolated fixture service.
    state = page.request.get(base + '/amr-test-work/api/state').json()
    assert state['mode'] == 'fixture'
    page.request.post(base + '/amr-test-work/api/login', data={'username': 'fixture', 'network': 'blue'})

    if args.sidebar_appearance_only:
        from sidebar_appearance_browser import verify_sidebar_appearance
        result = verify_sidebar_appearance(page, base, out)
        assert not errors, errors
        browser.close()
        print(json.dumps(result, ensure_ascii=False))
        sys.exit(0)

    if args.file_download_only:
        from attachment_download_browser import verify_attachment_download
        result = verify_attachment_download(page, base, out)
        assert not errors, errors
        browser.close()
        print(json.dumps(result, ensure_ascii=False))
        sys.exit(0)

    if args.channel_commands_only:
        snapshot = page.request.get(base + '/amr-test-work/api/state').json()
        project = next(p for p in snapshot['projects'] if not p.get('controller'))
        project.pop('bot', None)
        page.route('**/amr-test-work/api/state', lambda route: route.fulfill(json=snapshot))
        url = base + '/amr-test-work/?view=project-settings&project=' + project['id']
        page.goto(url)
        page.wait_for_load_state('networkidle')
        page.get_by_role('button', name='通道与会话', exact=True).click()
        commands = page.locator('.project-commands')
        commands.locator('summary').focus()
        page.keyboard.press('Enter')
        expect(commands.locator('code')).to_have_count(6)
        for text in ['/todos', '/task 事项', '/run 编号', '/status', '/bind [对话编号]', '/switch [对话编号]']:
            expect(commands.get_by_text(text, exact=True)).to_be_visible()
        for code in commands.locator('code').all():
            assert code.evaluate('el => getComputedStyle(el).whiteSpace === "nowrap"')
        expect(page.get_by_text('当前未关联具体对话，普通消息由项目助理处理。', exact=False)).to_be_visible()
        page.screenshot(path=str(out / 'channel-conversation-commands.png'), full_page=True)
        project['bot'] = {'channelId': 'fixture-bot-1', 'appId': 'fixture-app-1', 'mode': 'local', 'state': 'online',
            'generation': 'fixture', 'conversation': {'sessionId': 'session-selected', 'title': '项目需求讨论', 'selectionId': 'fixture-selection'}}
        page.reload()
        page.wait_for_load_state('networkidle')
        page.get_by_role('button', name='通道与会话', exact=True).click()
        expect(page.get_by_text('当前关联对话：项目需求讨论。', exact=False)).to_be_visible()
        expect(page.get_by_text('使用 /bind off 解除关联。', exact=False)).to_be_visible()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        page.screenshot(path=str(out / 'channel-conversation-selected.png'), full_page=True)
        project['target'] = {'kind': 'cloud', 'projectId': 'cloud', 'agentId': 'agent', 'name': '云端项目'}
        project['bot']['mode'] = 'cloud'
        page.reload()
        page.wait_for_load_state('networkidle')
        page.get_by_role('button', name='通道与会话', exact=True).click()
        commands.locator('summary').click()
        expect(commands.locator('code')).to_have_count(4)
        assert not errors, errors
        result = {'viewport': BROWSER_VIEWPORT, 'passed': True, 'checks': ['existing four commands', 'bind and switch',
            'keyboard expansion', 'single-line commands', 'unbound routing explanation', 'selected conversation', 'unlink instruction', 'cloud commands unchanged', 'no horizontal overflow'], 'pageErrors': errors}
        (out / 'channel-conversation-results.json').write_text(json.dumps(result, ensure_ascii=False, indent=2))
        browser.close()
        print(json.dumps(result, ensure_ascii=False))
        sys.exit(0)

    if args.project_dialog_only:
        page.goto(base + '/shell')
        page.wait_for_load_state('networkidle')
        page.get_by_role('button', name='消息', exact=True).click()
        content = page.locator('main > div > iframe')
        expect(content).to_be_visible()
        original = content.get_attribute('src')
        content.element_handle().evaluate('el => el.dataset.retained = "yes"')
        for native in [False, True]:
            if native:
                page.get_by_role('button', name='主控 Agent', exact=True).click()
                expect(page.locator('[data-test-composer]')).to_be_visible()
            page.get_by_role('button', name='添加项目', exact=True).click()
            dialog = page.get_by_role('dialog', name='新建项目', exact=True)
            expect(dialog).to_be_visible()
            form = dialog.frame_locator('iframe')
            expect(form.get_by_label('已打开的项目')).to_be_visible()
            expect(form.get_by_role('button', name='创建项目', exact=True)).to_be_visible()
            expect(form.get_by_role('main', name='项目管理')).to_have_count(0)
            if not native:
                expect(content).to_have_attribute('src', original)
                expect(content).to_have_attribute('data-retained', 'yes')
            else:
                expect(page.locator('[data-test-composer]')).to_be_visible()
            page.screenshot(path=str(out / ('project-dialog-native.png' if native else 'project-dialog-messages.png')), full_page=True)
            form.get_by_role('button', name='取消', exact=True).click()
            expect(dialog).to_have_count(0)
            expect(page.get_by_role('button', name='添加项目', exact=True)).to_be_focused()
        page.get_by_role('button', name='添加项目', exact=True).click()
        dialog = page.get_by_role('dialog', name='新建项目', exact=True)
        form = dialog.frame_locator('iframe')
        page.route('**/api/cloud/catalog', lambda route: route.fulfill(json={'projects': [], 'agents': []}))
        form.get_by_role('button', name='云端 Agent', exact=True).click()
        expect(form.locator('label').filter(has_text='云端项目').locator('select')).to_be_visible()
        form.get_by_role('button', name='关闭', exact=True).focus()
        page.keyboard.press('Escape')
        expect(dialog).to_have_count(0)
        expect(page.locator('[data-test-composer]')).to_be_visible()
        assert not errors, errors
        result = {'result': 'PASS', 'viewport': BROWSER_VIEWPORT, 'checks': ['messages iframe retained', 'native conversation retained', 'no project list', 'cancel and focus restoration', 'cloud selector and Escape'], 'pageErrors': errors}
        (out / 'project-dialog-results.json').write_text(json.dumps(result, ensure_ascii=False, indent=2))
        browser.close()
        print(json.dumps(result, ensure_ascii=False))
        sys.exit(0)

    if args.plugin_updates_only:
        from plugin_updates_browser import verify_plugin_updates
        result = verify_plugin_updates(page, base, out)
        assert not errors, errors
        browser.close()
        print(json.dumps(result, ensure_ascii=False))
        sys.exit(0)

    if args.conversation_cli_only:
        from conversation_cli_browser import verify_conversation_cli
        result = verify_conversation_cli(page, base, out)
        assert not errors, errors
        browser.close()
        print(json.dumps({'result':'PASS','conversationCli':result},ensure_ascii=False))
        sys.exit(0)

    if args.native_chat_audit_only:
        from native_chat_browser import audit_native_chat
        result = audit_native_chat(page, base, out)
        assert not errors, errors
        browser.close()
        print(json.dumps(result,ensure_ascii=False))
        sys.exit(0)

    if args.codex_runtime_only:
        from codex_runtime_browser import verify_codex_runtime
        result = verify_codex_runtime(page, base, out)
        assert not errors, errors
        browser.close()
        print(json.dumps(result, ensure_ascii=False))
        sys.exit(0)

    if args.session_reference_only:
        from session_reference_browser import verify_session_reference
        verify_session_reference(page, base, out)
        assert not errors, errors
        browser.close()
        print("PASS sidebar conversation drag, native draft and submission")
        sys.exit(0)

    if args.native_chat_only:
        from native_chat_browser import verify_native_chat
        result = verify_native_chat(page, base, out)
        assert not errors, errors
        browser.close()
        print(json.dumps({'result':'PASS','nativeChat':result},ensure_ascii=False))
        sys.exit(0)

    if args.memory_center_only:
        from memory_center_browser import verify_memory_center
        verify_memory_center(page, base, out)
        assert not errors, errors
        browser.close()
        print('PASS: memory center navigation, native resource views, batch selection, mocked project-conversation creation and platform connections')
        sys.exit(0)

    if args.browser_files_only:
        requests = []
        page.on('request', lambda request: requests.append({'url': request.url, 'method': request.method, 'body': request.post_data_buffer or b''}))
        page.goto(base.replace('127.0.0.1','dsh.test') + '/shell?platform=darwin')
        page.wait_for_load_state('networkidle')
        assert not page.evaluate('isSecureContext')
        assert page.evaluate('typeof crypto.randomUUID') == 'undefined'
        tree = page.get_by_role('region', name='项目工作区')
        expect(tree.get_by_role('button', name='设备接入回归', exact=True)).to_be_visible()
        page.evaluate("window.__fixtureWorkspace.rename('demo-project', '新的目录名称')")
        expect(tree.get_by_role('button', name='新的目录名称', exact=True)).to_be_visible()
        expect(tree.get_by_role('button', name='设备接入回归', exact=True)).to_have_count(0)
        geometry = tree.get_by_role('button', name='新的目录名称', exact=True).evaluate('''node => {
          const row=node.closest('.amr-project-heading'), r=row.getBoundingClientRect(), n=node.getBoundingClientRect();
          return {offset:n.left-r.left, width:n.width, rowWidth:r.width, align:getComputedStyle(node).textAlign};
        }''')
        assert 20 <= geometry['offset'] <= 35, geometry
        assert geometry['width'] > 60 and geometry['width'] < geometry['rowWidth'], geometry
        assert geometry['align'] in ['start','left'], geometry
        checks.append('native workspace rename and aligned project label')
        page.screenshot(path=str(out / 'workspace-browser.png'), full_page=True)

        def menu(label):
            page.get_by_role('button', name='更多', exact=True).click()
            page.get_by_role('menuitem', name=label, exact=True).click()

        menu('会议室投屏')
        modal = page.get_by_role('dialog', name='会议室投屏')
        expect(modal).to_contain_text('无需安装 DSH')
        with page.expect_download() as pending:
            modal.get_by_role('button', name='下载 Windows 投屏程序', exact=True).click()
        download = pending.value
        assert download.suggested_filename == 'AmrMeetingCast.exe'
        assert Path(download.path()).read_bytes() == b'MZ fixture executable bytes'
        expect(modal).to_contain_text('已交给浏览器下载')
        page.screenshot(path=str(out / 'cast-browser.png'), full_page=True)
        modal.get_by_role('button', name='关闭', exact=True).click()
        assert not any('/api/cast/' in r['url'] and r['method'] != 'GET' for r in requests)
        checks.append('portable exe reaches browser on a Mac-host fixture without host launch')

        page.get_by_role('button', name='消息', exact=True).click()
        frame = page.frame_locator('main iframe')
        frame.get_by_role('button', name=re.compile('全部会话')).click()
        frame.get_by_text('文件传输助手', exact=True).click()
        card = frame.locator('[data-attachment-key="im:fixture-0"]')
        expect(card).to_be_visible()
        with page.expect_download() as pending:
            card.get_by_role('button', name='下载', exact=True).click()
        download = pending.value
        assert download.suggested_filename == '对话附件样本.txt'
        assert Path(download.path()).read_bytes() == b'original browser file bytes'
        expect(card).to_contain_text('已交给浏览器下载')
        expect(card.get_by_role('button', name='打开所在文件夹', exact=True)).to_have_count(0)
        expect(card.get_by_role('button', name=re.compile('^打开文件：'))).to_have_count(0)
        page.screenshot(path=str(out / 'message-browser-download.png'), full_page=True)
        checks.append('message original bytes saved by browser through the parent file service')

        frame.locator('.chat-list').get_by_text('测试负责人', exact=True).click()
        frame.get_by_label('选择文件副本', exact=True).set_input_files({'name':'浏览器对话文件.txt','mimeType':'text/plain','buffer':b'http-browser-message-body'})
        frame.get_by_role('button',name='发送',exact=True).click()
        expect(frame.locator('.attachment-card').filter(has_text='浏览器对话文件.txt')).to_be_visible()
        sent=page.request.post(base+'/amr-test-work/api/history',data={'chatId':'owner'}).json()
        assert any(message.get('own') and message.get('attachment',{}).get('name')=='浏览器对话文件.txt' and message['attachment']['size']==len(b'http-browser-message-body') for message in sent), sent
        checks.append('message upload succeeds on LAN HTTP without randomUUID')

        menu('云文档')
        frame = page.frame_locator('main iframe')
        card = frame.locator('[data-attachment-key="doc:fixture-doc"]')
        with page.expect_download() as pending:
            card.get_by_role('button', name='下载', exact=True).click()
        assert pending.value.suggested_filename == '云文档样本.txt'
        assert Path(pending.value.path()).read_bytes() == b'original browser file bytes'
        checks.append('cloud document uses browser download')
        frame.locator('.folder-item').filter(has_text='回归测试').click()
        frame.get_by_label('选择上传文件', exact=True).set_input_files({'name':'浏览器文件.txt','mimeType':'text/plain','buffer':b'browser-upload-body'})
        frame.get_by_role('button', name='确认上传', exact=True).click()
        expect(frame.get_by_role('button', name='确认上传', exact=True)).to_have_count(0)
        uploads=page.request.get(base+'/amr-test-work/api/fixture/uploads').json()
        assert any(row['name']=='浏览器文件.txt' and base64.b64decode(row['content'])==b'browser-upload-body' for row in uploads), uploads
        assert not any('/api/files/open' in r['url'] for r in requests)
        checks.append('cloud upload picks bytes from browser and never opens host files')
        page.screenshot(path=str(out / 'cloud-browser-files.png'), full_page=True)
        assert not errors, errors
        (out / 'checks.json').write_text(json.dumps({'viewport':BROWSER_VIEWPORT,'checks':checks,'errors':errors},ensure_ascii=False,indent=2))
        browser.close()
        print('PASS: ' + '; '.join(checks))
        sys.exit(0)

    if args.controller_layout_only:
        from controller_layout_browser import verify_controller_layout
        verify_controller_layout(page, base, out)
        assert not errors, errors
        browser.close()
        print("PASS cloud settings navigation, direct reading, search, state retention, narrow panel and recovery")
        sys.exit(0)

    if args.controller_handoff_only:
        page.goto(base + '/amr-test-work/?view=controller')
        page.get_by_role("navigation", name="主控配置分类").get_by_role("button", name="云端设置").click()
        status=page.get_by_role('region',name='跨终端主控')
        expect(status).to_contain_text('本机主控已停止')
        page.get_by_role('button',name='在本机启动主控').click()
        expect(status).to_contain_text('本机持有主控权', timeout=20000)
        memory = page.get_by_role('region', name='云端记忆')
        expect(memory.get_by_role('button',name='对话摘要')).to_be_visible()
        page.screenshot(path=str(out/'controller-handoff.png'))
        page.get_by_role('button',name='停止本机主控').click()
        expect(status).to_contain_text('本机主控已停止',timeout=20000)
        assert not errors,errors
        browser.close()
        print('PASS controller manual start, cloud memory, stop')
        sys.exit(0)

    if args.controller_settings_only:
        page.goto(base + '/amr-test-work/?view=controller')
        page.wait_for_load_state('networkidle')
        nav = page.get_by_role('navigation', name='主控配置分类')
        def category(name):
            nav.get_by_role('button', name=name, exact=True).click()
            expect(nav.get_by_role('button', name=name, exact=True)).to_have_attribute('aria-current', 'page')
        def region(name):
            return page.get_by_role('region', name=name, exact=True)
        expect(page.locator('.controller-page .settings-card')).to_have_count(0)
        assert nav.get_by_role('button').all_text_contents() == ['消息整理','事项回顾','推荐回复','通用设置','派发规则','云端设置']
        expect(page.get_by_text('每轮结束后计算整理间隔', exact=False)).to_have_count(0)
        expect(page.get_by_text('主控默认匹配已打开项目', exact=False)).to_have_count(0)
        expect(page.get_by_role('status')).to_have_count(0)
        category('云端设置')
        expect(region('云端设置')).to_contain_text('当前工作台未连接主控协调服务')
        for name in ['消息整理','事项回顾','推荐回复']:
            category(name)
            expect(region(name).get_by_role('heading', name='模型配置', exact=True)).to_be_visible()
            expect(region(name).get_by_role('heading', name='工作配置', exact=True)).to_be_visible()
        for name, label in [('消息整理','消息处理并行上限'), ('事项回顾','待办复核并行上限'), ('推荐回复','推荐回复并发数')]:
            category(name)
            field = page.get_by_label(label, exact=True)
            expect(field).to_have_value('1')
            expect(field).to_have_attribute('min', '1')
            expect(field).to_have_attribute('max', '2')
        category('消息整理')
        page.get_by_label('消息整理模型', exact=True).select_option('["fixture","fixture-model"]')
        page.get_by_label('消息整理思考等级', exact=True).select_option('low')
        page.get_by_label('整理间隔（秒）', exact=True).fill('120')
        page.get_by_label('消息处理并行上限', exact=True).fill('2')
        category('事项回顾')
        page.get_by_label('事项回顾模型', exact=True).select_option('["fixture","review-model"]')
        page.get_by_label('事项回顾思考等级', exact=True).select_option('high')
        page.get_by_label('待办复核并行上限', exact=True).fill('2')
        category('推荐回复')
        page.get_by_label('推荐回复模型', exact=True).select_option('["fixture","fixed"]')
        expect(page.get_by_label('推荐回复思考等级', exact=True)).to_have_count(0)
        page.get_by_label('推荐回复并发数', exact=True).fill('2')
        category('通用设置')
        auto_reply = page.get_by_role('checkbox', name='主动答复', exact=True)
        expect(auto_reply).not_to_be_checked()
        expect(page.locator('#controller-auto-reply-description')).to_contain_text('默认关闭')
        auto_reply.focus(); page.keyboard.press('Space')
        expect(auto_reply).to_be_checked()
        page.get_by_label('任务执行并行上限', exact=True).fill('6')
        category('派发规则')
        expect(region('派发规则')).to_contain_text('暂无规则')
        category('消息整理')
        expect(page.get_by_label('整理间隔（秒）', exact=True)).to_have_value('120')
        page.get_by_role('button', name='保存配置', exact=True).click()
        expect(page.get_by_role('status')).to_have_text('配置已保存')
        saved = page.request.get(base + '/amr-test-work/api/state').json()
        config = next(row['controller'] for row in saved['projects'] if row.get('controller'))
        assert config['workModels'] == {
            'messages': {'provider':'fixture', 'model':'fixture-model', 'reasoningEffort':'low'},
            'review': {'provider':'fixture', 'model':'review-model', 'reasoningEffort':'high'},
            'replies': {'provider':'fixture', 'model':'fixed'},
        }, config
        assert [config[key] for key in ['intervalSeconds','messageConcurrency','reviewConcurrency','replyConcurrency','maxWorkers']] == [120,2,2,2,6]
        assert config['autoReplyEnabled'] is True
        page.reload(); page.wait_for_load_state('networkidle')
        category('通用设置')
        expect(auto_reply).to_be_checked()
        auto_reply.uncheck()
        page.get_by_role('button', name='保存配置', exact=True).click()
        expect(page.get_by_role('status')).to_have_text('配置已保存')
        page.reload(); page.wait_for_load_state('networkidle')
        category('通用设置')
        expect(auto_reply).not_to_be_checked()
        saved = page.request.get(base + '/amr-test-work/api/state').json()
        assert next(row['controller'] for row in saved['projects'] if row.get('controller'))['autoReplyEnabled'] is False
        for name, model, label in [('消息整理','fixture-model','消息处理并行上限'), ('事项回顾','review-model','待办复核并行上限'), ('推荐回复','fixed','推荐回复并发数')]:
            category(name)
            expect(page.get_by_label(name+'模型', exact=True)).to_have_value('["fixture","'+model+'"]')
            expect(page.get_by_label(label, exact=True)).to_have_value('2')
        category('事项回顾')
        expect(page.get_by_label('事项回顾思考等级', exact=True)).to_have_value('high')
        category('消息整理')
        expect(page.get_by_label('消息整理思考等级', exact=True)).to_have_value('low')
        expect(page.get_by_role('status')).to_have_count(0)
        for theme in ['light','dark']:
            page.emulate_media(color_scheme=theme)
            for name in ['消息整理','事项回顾','推荐回复','通用设置','派发规则']:
                category(name)
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                panel = page.locator('.controller-settings .project-preference-panel')
                assert nav.bounding_box()['x'] + nav.bounding_box()['width'] < panel.bounding_box()['x']
                expect(region(name)).to_have_css('background-color', 'rgba(0, 0, 0, 0)')
                expect(region(name)).to_have_css('border-top-width', '0px')
                expect(region(name)).to_have_css('box-shadow', 'none')
                if name == '消息整理':
                    controls = [page.get_by_label(label, exact=True).bounding_box() for label in ['消息整理模型','消息整理思考等级','整理间隔（秒）','消息处理并行上限']]
                    assert max(row['x'] for row in controls)-min(row['x'] for row in controls) < 2, controls
                page.screenshot(animations='disabled', path=str(out / ('controller-settings-'+name+'-'+theme+'.png')))
        category('消息整理')
        page.get_by_label('消息整理模型', exact=True).focus()
        page.keyboard.press('Tab')
        expect(page.get_by_label('消息整理思考等级', exact=True)).to_be_focused()
        page.goto(base + '/shell'); page.wait_for_load_state('networkidle')
        page.get_by_role('navigation', name='工作导航').get_by_role('button', name='更多', exact=True).click()
        expect(page.get_by_role('menuitem', name='主控配置', exact=True)).to_be_visible()
        expect(page.get_by_role('menuitem', name='主控 Agent', exact=True)).to_have_count(0)
        page.get_by_role('menuitem', name='主控配置', exact=True).click()
        expect(page.frame_locator('iframe').get_by_role('main', name='主控配置', exact=True)).to_be_visible()
        assert not errors, errors
        checks.append('automatic replies default off; keyboard toggles on, saves and reloads; off persists after another save and reload; three models, six settings categories, both themes and renamed menu pass at 1920x1080')
        result = {'checks':checks,'errors':errors,'viewport':page.viewport_size}
        (out / 'controller-settings-result.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
        print(json.dumps(result,ensure_ascii=False)); browser.close(); sys.exit(0)

    if args.project_assistant_only:
        created = page.request.post(base + '/amr-test-work/api/projects/create', data={
            'id': '33333333-3333-4333-8333-333333333333',
            'target': {'kind': 'local', 'workspaceId': 'algo', 'path': '/example/Algo-Test-Platform', 'name': 'Algo-Test-Platform'},
            'chatIds': [], 'provider': 'fixture', 'model': 'fixture-model'})
        assert created.ok, created.text()
        snapshot = page.request.get(base + '/amr-test-work/api/state').json()
        local = next(project for project in snapshot['projects'] if project['name'] == 'Algo-Test-Platform')
        assert not local['assistant'].get('workspaceId'), local
        navigation = page.request.get(base + '/amr-test-work/api/navigation').json()
        navigation['projects'].append({**next(project for project in navigation['projects'] if project['id'] == local['id']),
            'id': 'cloud-project', 'name': '云端项目', 'target': {'kind': 'cloud', 'name': '云端项目 / Agent'},
            'assistant': {'name': '云端项目 · 助理'}})
        page.route('**/amr-test-work/api/navigation', lambda route: route.fulfill(json=navigation))
        page.goto(base + '/shell')
        page.wait_for_load_state('networkidle')
        tree = page.get_by_role('region', name='项目工作区')
        expect(tree).to_be_visible()
        expect(tree.get_by_role('button', name='新建云端项目工作对话')).to_have_count(0)
        group = tree.locator('[data-project-id="' + local['id'] + '"]')
        group.locator('.amr-project-heading').hover()
        group.get_by_role('button', name='新建Algo-Test-Platform工作对话').click()
        expect(page.locator('main')).to_contain_text('new:algo')
        legacy = tree.locator('[data-project-id="11111111-1111-4111-8111-111111111111"]')
        legacy.get_by_role('button', name='设备接入回归', exact=True).click()
        legacy.get_by_role('button', name='已有助理对话', exact=True).click()
        expect(page.locator('main')).to_contain_text('assistant-session')
        page.screenshot(path=str(out / 'project-assistant-workspaces.png'))
        assert not errors, errors
        (out / 'project-assistant-results.json').write_text(json.dumps({'passed': True, 'viewport': BROWSER_VIEWPORT,
            'checks': ['creation without assistant workspace', 'local native conversation', 'cloud without local conversation action', 'legacy assistant conversation retained'],
            'pageErrors': errors}, ensure_ascii=False, indent=2))
        browser.close()
        print('PASS project creation, native local entry, cloud entry and legacy assistant history')
        sys.exit(0)

    if args.todo_default_only:
        out = Path('.runtime/verification/todo-default')
        out.mkdir(parents=True, exist_ok=True)
        snapshot = page.request.get(base + '/amr-test-work/api/state').json()
        worker = next(project for project in snapshot['projects'] if not project.get('controller'))
        controller = next(project for project in snapshot['projects'] if project.get('controller'))
        controller['controller']['enabled'] = True
        worker['profile'] = {'available': True, 'summary': '设备回归', 'sources': [], 'fingerprint': 'fixture', 'updatedAt': 1}
        snapshot.update(paused=False, hostAvailable=True, runs=[], replies=[])
        def todo(id, **extra):
            return dict(id=id, title=id, detail='本地合成事项', action='test', messageIds=[], chatId='fixture-chat',
                        senderId='fixture-source', senderName='张工', target=worker['target'], projectId=worker['id'],
                        controllerId=controller['id'], state='pending', createdAt=1, autoAdvance=True, followupAction='test', **extra)
        def owner_review(action):
            return dict(summary='已复核', nextStep=action, needsAttention=True, checkedAt=10, nextCheckAt=20, eventId='owner-review',
                ownerAttention=dict(summary='需本人决定', counterpart='张工', reason='需要本人确认', action=action))
        owner = todo('需确认验收版本', questions=['请确认按哪个版本验收？'], review=owner_review('请确认验收版本'))
        ready = todo('主控自主推进')
        source = todo('等待来源补充', questions=['来源设备型号？'], sourceQuestions=['来源设备型号？'])
        failed = todo('核对失败结果', review=owner_review('请核对失败结果')); failed['state'] = 'failed'
        running = todo('执行中事项'); running['state'] = 'running'
        merged = todo('审查并确认合入', pullRequest={'url': 'https://fixture.example/mr/1', 'branch': 'codex/work-fixture', 'commit': 'a'*40, 'targetBranch': 'develop'})
        merged['state'] = 'tracking'
        merged['requestTracking'] = dict(merged['pullRequest'], state='open', deployments=[])
        snapshot['todos'] = [owner, ready, source, failed, running, merged]
        snapshot['seenTodoIds'] = [item['id'] for item in snapshot['todos']]
        page.route('**/amr-test-work/api/state', lambda route: route.fulfill(json=snapshot))
        def visit(query=''):
            snapshot['seenTodoIds'] = [item['id'] for item in snapshot['todos']]
            page.goto(base + '/amr-test-work/' + query)
            page.wait_for_load_state('networkidle')
        filters = page.get_by_role('group', name='事项状态')
        titles = page.locator('.todo-caption strong')
        def active(name):
            expect(filters.get_by_role('button', name=re.compile('^' + re.escape(name) + '（') if name in ['需我处理', '待处理', '执行中'] else name, exact=True)).to_have_attribute('aria-pressed', 'true')
        visit()
        active('需我处理')
        expect(filters.get_by_role('button', name='待处理（5）', exact=True)).to_be_visible()
        expect(filters.get_by_role('button', name='执行中（1）', exact=True)).to_be_visible()
        expect(page.locator('.todo-filters').get_by_text('事项时间', exact=True)).to_have_count(0)
        expect(titles).to_have_text(['需确认验收版本', '核对失败结果', '审查并确认合入'])
        page.screenshot(path=str(out / 'attention-desktop.png'), full_page=True)
        original = snapshot['todos'][:]
        snapshot['todos'] += [todo('未复核缺信息-'+str(i), questions=['需要补充上下文'], needsClarification=True) for i in range(69)]
        snapshot['todos'] += [dict(todo('未复核项目-'+str(i)), projectId=controller['id']) for i in range(38)]
        snapshot['todos'] += [dict(todo('旧失败待复核', questions=['旧问题']), state='failed'), todo('等待来源复核', sourceQuestions=['来源上下文'], questions=['来源上下文'])]
        visit('?view=messages')
        expect(page.locator('.pixel-confirm small')).to_have_text('3 项需我处理')
        page.get_by_role('button', name='用户确认提示', exact=True).click()
        confirmation = page.get_by_role('dialog', name='用户确认详情')
        expect(confirmation.locator('.pixel-status-list > div').nth(0)).to_contain_text('2 项')
        expect(confirmation.locator('.pixel-status-list > div').nth(1)).to_contain_text('1 项')
        confirmation.get_by_role('button', name='查看需我处理 · 3 项').click()
        active('需我处理')
        expect(titles).to_have_text(['需确认验收版本', '核对失败结果', '审查并确认合入'])
        page.screenshot(path=str(out / 'owner-with-legacy-backlog.png'), full_page=True)
        snapshot['todos'] = original
        owner['answers'] = [dict(id='answered', at=11, text='测试环境', questions=owner['questions'])]
        visit('?view=todos&todoFilter=owner')
        expect(titles).to_have_text(['核对失败结果', '审查并确认合入'])
        owner.pop('answers')
        visit()
        filters.get_by_role('button', name=re.compile(r'^待处理（\d+）$'), exact=True).click()
        expect(titles).to_have_count(5)
        # Opening the same nav item resets a manual filter.
        page.locator('nav').get_by_role('button', name='待办事项', exact=True).click()
        active('需我处理')
        page.get_by_label('按事项时间筛选').select_option('recent')
        expect(titles).to_have_count(0)
        expect(filters.get_by_role('button', name='待处理（5）', exact=True)).to_be_visible()
        expect(filters.get_by_role('button', name='执行中（1）', exact=True)).to_be_visible()
        page.locator('nav').get_by_role('button', name='消息', exact=True).click()
        page.locator('nav').get_by_role('button', name='待办事项', exact=True).click()
        active('需我处理')
        expect(page.get_by_label('按事项时间筛选')).to_have_value('all')
        visit('?view=todos&todoFilter=pending')
        active('待处理'); expect(titles).to_have_count(5)
        visit('?view=messages')
        expect(page.locator('.message-panel')).to_be_visible()
        visit('?embedded=1&view=todos')
        active('需我处理')
        expect(titles).to_have_count(3)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert len({button.bounding_box()['y'] for button in filters.get_by_role('button').all()}) == 1
        filters.get_by_role('button', name='全部', exact=True).click()
        expect(titles).to_have_count(6)
        filters.get_by_role('button', name=re.compile('^需我处理（')).click()
        expect(titles).to_have_count(3)
        page.screenshot(path=str(out / 'attention-detail.png'), full_page=True)
        visit('?view=todos')
        snapshot['todos'] = [ready, source, running]
        # Default follows live state when the final owner decision is resolved.
        active('待处理')
        expect(titles).to_have_text(['主控自主推进', '等待来源补充'])
        expect(filters.get_by_role('button', name='待处理（2）', exact=True)).to_be_visible()
        expect(filters.get_by_role('button', name='执行中（1）', exact=True)).to_be_visible()
        visit(); active('待处理')
        expect(titles).to_have_count(2)
        page.screenshot(path=str(out / 'pending-fallback.png'), full_page=True)
        # Resolve scope using the selected project, not all projects.
        other = dict(worker, id='other-worker', name='另一个项目')
        snapshot['projects'].append(other)
        snapshot['todos'] = [owner, dict(ready, id='other-ready', title='另项目待处理', projectId=other['id'])]
        visit('?embedded=1&view=todos&project=other-worker')
        active('待处理'); expect(titles).to_have_text(['另项目待处理'])
        expect(filters.get_by_role('button', name='待处理（1）', exact=True)).to_be_visible()
        expect(filters.get_by_role('button', name='执行中（0）', exact=True)).to_be_visible()
        for name in ['待办事项', '执行记录', '项目设置']:
            page.get_by_role('navigation', name='项目页面').get_by_role('button', name=name, exact=True).click()
            expect(page.locator('.project-page-bar')).to_have_text('待办事项执行记录项目设置')
        page.get_by_role('navigation', name='项目页面').get_by_role('button', name='待办事项', exact=True).click()
        page.screenshot(path=str(out / 'project-tabs-counts-desktop.png'), full_page=True)
        page.emulate_media(color_scheme='dark')
        page.screenshot(path=str(out / 'project-tabs-counts-dark.png'), full_page=True)
        page.emulate_media(color_scheme='light')
        expect(filters.get_by_role('button', name='待处理（1）', exact=True)).to_be_visible()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        page.screenshot(path=str(out / 'project-tabs-counts-detail.png'), full_page=True)
        snapshot['todos'] = []
        visit(); active('待处理')
        expect(filters.get_by_role('button', name='待处理（0）', exact=True)).to_be_visible()
        expect(filters.get_by_role('button', name='执行中（0）', exact=True)).to_be_visible()
        expect(page.get_by_text('暂无待办事项', exact=True)).to_be_visible()
        assert not errors, errors
        print('PASS: todo default, owner actions, fallback, reentry, explicit pending shortcut, project scope, empty state, desktop')
        browser.close()
        sys.exit(0)

    if args.message_activity_only:
        out = Path('.runtime/verification/message-activity')
        out.mkdir(parents=True, exist_ok=True)
        snapshot = page.request.get(base + '/amr-test-work/api/state').json()
        controller = next(row for row in snapshot['projects'] if row.get('controller'))
        controller['controller'].update(enabled=True, phase='running', messageConcurrency=2)
        def activity(kind, chat, text, **extra):
            return dict(kind=kind, title='正在整理对话', model='fixture-model', startedAt=int(time.time()*1000),
                messages=[dict(id=chat, chatId=chat, chatName='设备回归群' if chat=='a' else '接口协作群', senderName='张工' if chat=='a' else '李工', text=text)],
                output='正在核对记录', **extra)
        first = activity('messages', 'a', '核对设备重连回归记录')
        second = activity('messages', 'b', '请确认接口兼容情况 ' + '较长消息内容。'*50)
        snapshot['controllerActivities'] = [activity('review', 'r', '复核来源不算消息并行', todoId='pixel-review'), first, second,
            activity('conversation', 'a', '核对设备重连回归记录')]
        snapshot['backgroundActivity'] = dict(reviewIds=['pixel-review'], maintenance=False)
        snapshot['workProgress'].update(processingMessages=3, waitingMessages=12)
        page.route('**/amr-test-work/api/state', lambda route: route.fulfill(json=snapshot))
        page.goto(base + '/amr-test-work/?view=messages')
        page.wait_for_load_state('networkidle')
        trigger = page.get_by_role('button', name='助理整理提示', exact=True)
        trigger.hover()
        panel = page.get_by_role('dialog', name='助理整理详情', exact=True)
        expect(panel).to_contain_text('2 个对话处理中 · 12 条待整理')
        expect(panel).to_contain_text('正在处理的对话 · 2 个')
        expect(panel).not_to_contain_text('并行上限')
        expect(panel).to_contain_text('设备回归群')
        expect(panel).to_contain_text('接口协作群')
        expect(panel).to_contain_text('张工：核对设备重连回归记录')
        expect(panel).to_contain_text('李工：请确认接口兼容情况')
        expect(panel).not_to_contain_text('复核来源不算消息并行')
        summaries = panel.locator('.pixel-current-message').filter(has=page.locator('strong'))
        expect(summaries).to_have_count(2)
        assert len(summaries.nth(1).inner_text()) < 110
        checks.append('all active conversations shown, same chat deduplicated, review sources excluded, summaries bounded')
        page.screenshot(animations='disabled', path=str(out / 'parallel-dialogues-desktop.png'))
        page.emulate_media(color_scheme='dark')
        page.screenshot(animations='disabled', path=str(out / 'parallel-dialogues-dark.png'))
        page.emulate_media(color_scheme='light')
        trigger.focus()
        page.wait_for_function("node => { const b=node.getBoundingClientRect(); return b.left>=12 && b.right<=innerWidth-11 && b.top>=12 && b.bottom<=innerHeight-11; }", arg=panel.element_handle())
        box = panel.bounding_box()
        assert box and box['x'] >= 12 and box['x'] + box['width'] <= page.viewport_size['width'] - 11 and box['y'] >= 12 and box['y'] + box['height'] <= page.viewport_size['height'] - 11, box
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        page.screenshot(animations='disabled', path=str(out / 'parallel-dialogues-detail.png'))
        page.keyboard.press('Escape')
        expect(panel).to_have_count(0)
        checks.append('light/dark desktop popovers fit viewport; keyboard close works')
        clock_now = int(time.time()*1000)
        selected = snapshot['controllerActivities'][-1]
        selected.update(title='长期处理中的对话', startedAt=clock_now-600000)
        controller['controller']['lastStartedAt'] = clock_now
        controller['controller'].setdefault('context', {})['lifecycle'] = dict(pending={
            'active': dict(todoId='pixel-review', nextAttemptAt=clock_now-1000),
            'ready': dict(todoId='ready', nextAttemptAt=clock_now-1000),
            'retry': dict(todoId='retry', nextAttemptAt=clock_now+60000),
            'blocked': dict(todoId='blocked', blocked=True, nextAttemptAt=clock_now-1000),
            'blocked-future': dict(todoId='blocked-future', blocked=True, nextAttemptAt=clock_now+60000),
        })
        page.reload(); page.wait_for_load_state('networkidle'); trigger.focus()
        expect(panel).to_contain_text('长期处理中的对话 · 已用 10 分钟')
        expect(panel).to_contain_text('1 项复核中 · 1 项排队 · 1 项待重试 · 2 项待新证据')
        checks.append('activity owns elapsed time; blocked reviews are distinct from ready work and backoff')
        page.screenshot(animations='disabled', path=str(out / 'queue-clock-desktop.png'))
        clock_now = int(time.time()*1000)
        selected['startedAt'] = clock_now-55000
        snapshot['replyActivity'] = dict(limit=2, waiting=0, running=[dict(messageId='clock-source', chatName='推荐演示', senderName='演示', text='合成资料', stage='构建回复', startedAt=clock_now-55000)])
        snapshot['backgroundActivity']['cancellationPending'] = True
        controller['controller']['context']['lifecycle']['pending']['retry']['nextAttemptAt'] = clock_now+2500
        page.unroute('**/amr-test-work/api/state')
        def unchanged_state(route):
            if route.request.headers.get('if-none-match') == '"queue-clock"':
                route.fulfill(status=304, headers={'ETag':'"queue-clock"'})
            else:
                route.fulfill(json=snapshot, headers={'ETag':'"queue-clock"'})
        page.route('**/amr-test-work/api/state', unchanged_state)
        page.reload(); page.wait_for_load_state('networkidle'); trigger.focus()
        expect(panel).to_contain_text('长期处理中的对话 · 已用 0 分钟')
        expect(panel).to_contain_text('取消收尾')
        expect(panel).to_contain_text('部分旧请求尚未结束')
        expect(panel).to_contain_text('1 项排队 · 1 项待重试 · 2 项待新证据')
        expect(panel).to_contain_text('2 项排队 · 2 项待新证据', timeout=8000)
        expect(panel).to_contain_text('长期处理中的对话 · 已用 1 分钟', timeout=8000)
        expect(panel).to_contain_text(re.compile(r'构建回复\s*· 已用 6\d 秒'))
        checks.append('elapsed clock and due queues advance while state polls return 304')
        page.unroute('**/amr-test-work/api/state')
        page.route('**/amr-test-work/api/state', lambda route: route.fulfill(json=snapshot))
        snapshot['controllerActivities'] = [second]
        page.reload(); page.wait_for_load_state('networkidle'); trigger.focus()
        expect(panel).to_contain_text('1 个对话处理中')
        expect(panel).not_to_contain_text('设备回归群')
        snapshot['controllerActivities'] = []
        snapshot['replyActivity']['running'] = []
        snapshot['backgroundActivity']['cancellationPending'] = False
        snapshot['backgroundActivity']['reviewIds'] = []
        snapshot['workProgress']['processingMessages'] = 0
        controller['controller']['phase'] = 'idle'
        page.reload(); page.wait_for_load_state('networkidle'); trigger.focus()
        expect(panel).to_contain_text('0 个对话处理中')
        expect(panel).to_contain_text('当前没有正在处理的对话')
        expect(panel).not_to_contain_text('接口协作群')
        expect(page.locator('.pixel-triage .pixel-body')).to_have_css('animation-name', 'none')
        checks.append('popover omits concurrency settings; completion removes summaries and stops animation')
        assert not errors, errors
        (out / 'result.json').write_text(json.dumps({'checks':checks,'pageErrors':errors},ensure_ascii=False,indent=2))
        browser.close()
        print(f'PASS: {len(checks)} message activity checks')
        sys.exit(0)

    if args.message_scroll_only:
        from message_scroll_browser import verify_message_scroll
        out = Path('.runtime/verification/message-scroll')
        out.mkdir(parents=True, exist_ok=True)
        verify_message_scroll(page, base, out, checks)
        assert not errors, errors
        (out / 'result.json').write_text(json.dumps({'checks': checks, 'pageErrors': errors}, ensure_ascii=False, indent=2))
        browser.close()
        print(f'PASS: {len(checks)} message scroll checks')
        sys.exit(0)

    if args.message_polish_only:
        from message_polish_browser import verify_message_polish
        out = Path('.runtime/verification/message-polish')
        out.mkdir(parents=True, exist_ok=True)
        verify_message_polish(page, base, out, checks)
        assert not errors, errors
        (out / 'result.json').write_text(json.dumps({'checks':checks,'pageErrors':errors},ensure_ascii=False,indent=2))
        browser.close()
        print(f'PASS: {len(checks)} message polish checks')
        sys.exit(0)

    if args.message_experience_only:
        out = Path('.runtime/verification/message-experience')
        out.mkdir(parents=True, exist_ok=True)
        def visit(view='messages'):
            page.goto(base + '/amr-test-work/?view=' + view)
            page.wait_for_load_state('networkidle')
        def snapshot():
            return page.request.get(base + '/amr-test-work/api/state').json()
        def in_viewport(node):
            page.wait_for_function("node => { const r=node.getBoundingClientRect(); return r.left>=0 && r.top>=0 && r.right<=innerWidth+1 && r.bottom<=innerHeight+1; }", arg=node.element_handle())
            box = node.bounding_box()
            assert box and box['x'] >= 0 and box['y'] >= 0, box
            assert box['x'] + box['width'] <= page.viewport_size['width'] + 1, box
            assert box['y'] + box['height'] <= page.viewport_size['height'] + 1, box
        visit()
        expect(page.locator('.work-overview-status')).to_have_count(0)
        expect(page.locator('.work-stages svg.pixel-agent')).to_have_count(5)
        expect(page.locator('.work-overview-heading')).not_to_contain_text('最近同步')
        pending = sum(row['state'] in ['pending', 'failed', 'tracking'] for row in snapshot()['todos'])
        page.get_by_role('button', name='消息同步提示', exact=True).hover()
        sync = page.get_by_role('dialog', name='消息同步详情', exact=True)
        expect(sync).to_contain_text('最近同步')
        expect(sync).to_contain_text('收件箱')
        in_viewport(sync)
        page.screenshot(animations="disabled", path=str(out / 'sync-details-desktop.png'))
        page.get_by_role('button', name='用户确认提示', exact=True).click()
        owner_count = int(page.locator('.pixel-confirm small').inner_text().split()[0])
        page.get_by_role('dialog', name='用户确认详情').get_by_role('button', name=f'查看需我处理 · {owner_count} 项').click()
        expect(page.locator('.todo-card')).to_have_count(owner_count)
        expect(page.get_by_role('button', name=f'需我处理（{owner_count}）', exact=True)).to_have_attribute('aria-pressed', 'true')
        checks.append('owner counter and confirmation destination use identical explicit owner actions')
        visit()
        page.get_by_role('button', name=f'查看 {pending} 项待处理任务').click()
        expect(page.locator('.todo-card')).to_have_count(pending)
        checks.append('metric also navigates directly to all pending todos')

        copy_rows = [
            {'id':'copy-peer','chatId':'qa','seq':901,'senderId':'peer','senderName':'同事','text':'完整第一行\n第二行 · **原样复制** 😀','time':int(time.time()*1000),'own':False},
            {'id':'copy-own','chatId':'qa','seq':902,'senderId':'fixture','senderName':'我','text':'本人完整消息','time':int(time.time()*1000),'own':True},
            {'id':'copy-file','chatId':'qa','seq':903,'senderId':'peer','senderName':'同事','text':'','time':int(time.time()*1000),'own':False,
             'attachment':{'key':'copy-image','source':'im','kind':'image','name':'示意图.png','size':100,'fileId':'image'}},
        ]
        def copy_history(route):
            route.fulfill(json=copy_rows)
        page.route('**/api/history', copy_history)
        visit()
        for index, expected in enumerate([copy_rows[0]['text'], copy_rows[1]['text'], '[图片] 示意图.png']):
            row = page.locator('.message-history .message').nth(index)
            row.get_by_role('button', name='复制消息', exact=True).click()
            page.wait_for_function('expected => navigator.clipboard.readText().then(value=>value===expected)', arg=expected)
            expect(row.get_by_role('button', name='已复制消息')).to_be_visible()
        page.screenshot(animations="disabled", path=str(out / 'message-copy.png'))
        page.evaluate("() => { navigator.clipboard.writeText = () => Promise.reject(new Error('fixture clipboard denied')); }")
        page.locator('.message-history .message').first.get_by_role('button', name='已复制消息', exact=True).click()
        expect(page.locator('.message-copy-error')).to_contain_text('复制失败，请重试')
        page.unroute('**/api/history', copy_history)
        checks.append('copy preserves multiline Unicode, own messages and attachment names; denial is visible')

        def concurrent_work(route):
            data = route.fetch().json()
            data['controllerActivities'] = [dict(kind='review', todoId='pixel-review', title='复核事项：设备回归', model='测试模型', startedAt=int(time.time()*1000), messages=[], output='')]
            data['backgroundActivity'] = dict(supervising=True, catalog=True, advancing=False, maintenance=False, reviewIds=['pixel-review',data['todos'][0]['id']])
            data['todos'][0]['review'] = dict(checkedAt=int(time.time()*1000), needsAttention=True,
                ownerAttention=dict(summary='验收环境待确认。',counterpart='张工',action='请确认目标验收环境。',reason='两个环境版本不同。'))
            data['todos'][1]['review'] = dict(checkedAt=int(time.time()*1000), needsAttention=True)
            data['syncStatus'] = 'syncing'
            data['runs'].append(dict(id='pixel-run', state='running', todoIds=[data['todos'][0]['id']]))
            route.fulfill(json=data)
        page.route('**/api/state', concurrent_work)
        visit()
        expect(page.locator('.pixel-triage small')).to_have_text('正在复核待办')
        silhouettes = page.locator('.pixel-agent .pixel-body').evaluate_all("nodes => nodes.map(n => n.querySelector('path').getAttribute('d'))")
        assert len(set(silhouettes)) == 5
        scopes = {'消息同步':'收件箱', '助理整理':'复核事项：设备回归', '用户确认':'补充与确认', '项目执行':'巡检 · 项目匹配', '反馈会话':'反馈草稿'}
        for title, expected in scopes.items():
            page.get_by_role('button', name=title+'提示', exact=True).click()
            panel = page.get_by_role('dialog', name=title+'详情', exact=True)
            expect(panel).to_contain_text(expected)
            for other, excluded in scopes.items():
                if title != other:
                    expect(panel).not_to_contain_text(excluded)
            if title == '助理整理':
                expect(panel).to_contain_text('2 项复核中')
                page.screenshot(animations="disabled", path=str(out / 'parallel-reviews.png'))
            if title == '项目执行':
                expect(panel).to_contain_text('1 项运行')
            expect(page.get_by_role('dialog')).to_have_count(1)
            in_viewport(panel)
            if title == '项目执行':
                page.screenshot(animations="disabled", path=str(out / 'parallel-work.png'))
            page.keyboard.press('Escape')
            expect(panel).to_have_count(0)
        visit('todos')
        page.get_by_role('button', name='需我处理（1）', exact=True).click()
        expect(page.locator('.todo-card')).to_have_count(1)
        expect(page.locator('.todo-card')).to_contain_text('请确认目标验收环境。')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        page.screenshot(animations="disabled", path=str(out / 'owner-actions-detail.png'))
        page.unroute('**/api/state', concurrent_work)
        checks.append('five different sprites show only role-specific status during concurrent work and close by keyboard')

        response = page.request.post(base + '/amr-test-work/api/fixture/controller-start', data={'enabled':True})
        assert response.ok
        visit()
        page.get_by_role('button', name='助理整理提示', exact=True).hover()
        triage = page.get_by_role('dialog', name='助理整理详情', exact=True)
        expect(triage).to_contain_text('请核对设备重连后的回归记录', timeout=10000)
        expect(triage).to_contain_text('已定位设备重连问题，正在核对回归记录')
        expect(page.locator('.pixel-triage .pixel-body')).to_have_css('animation-name', 'pixel-bob')
        in_viewport(triage)
        page.screenshot(animations="disabled", path=str(out / 'live-output-desktop.png'))
        page.emulate_media(color_scheme='dark')
        page.screenshot(animations="disabled", path=str(out / 'live-output-dark.png'))
        page.emulate_media(color_scheme='light', reduced_motion='reduce')
        expect(page.locator('.pixel-triage .pixel-body')).to_have_css('animation-name', 'none')
        page.emulate_media(reduced_motion='no-preference')
        page.get_by_role('button', name='助理整理提示', exact=True).focus()
        in_viewport(triage)
        page.screenshot(animations="disabled", path=str(out / 'live-output-detail.png'))
        page.keyboard.press('Escape')
        expect(triage).to_have_count(0)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        checks.append('current conversation and streaming output appear on hover/focus in both themes and fit the viewport; reduced motion honored')

        visit('controller')
        expect(page.get_by_role('button', name='保存配置', exact=True)).to_be_enabled()
        page.locator('.controller-settings select').first.select_option(label='固定模型 · fixture')
        page.get_by_label('整理间隔（秒）').fill('90')
        page.get_by_label('定时整理所有新消息').uncheck()
        page.get_by_role('navigation', name='主控配置分类').get_by_role('button', name='通用设置', exact=True).click()
        page.get_by_label('我的工作习惯').fill('先核对回归，再汇总')
        page.get_by_role('button', name='保存配置', exact=True).click()
        expect(page.get_by_role('status')).to_have_text('已保存，主动答复开关立即生效，其他配置下次任务生效')
        running = next(row for row in snapshot()['projects'] if row.get('controller'))
        assert running['assistant']['model'] == 'fixture-model'
        assert running['controller']['phase'] == 'running'
        assert running['controller']['pendingConfiguration']['model'] == 'fixed'
        assert running['controller']['autoReplyEnabled'] is False
        assert running['controller']['pendingConfiguration']['autoReplyEnabled'] is False
        page.reload(); page.wait_for_load_state('networkidle')
        expect(page.locator('.controller-settings select').first).to_have_value('["fixture","fixed"]')
        page.get_by_role('navigation', name='主控配置分类').get_by_role('button', name='通用设置', exact=True).click()
        expect(page.get_by_label('我的工作习惯')).to_have_value('先核对回归，再汇总')
        page.screenshot(animations="disabled", path=str(out / 'configuration-next-task.png'))
        result = page.request.post(base + '/amr-test-work/api/fixture/controller-release', data={})
        assert result.ok, result.text()
        page.wait_for_function("async () => { const s=await (await fetch('/amr-test-work/api/state')).json(); return s.projects.some(p=>p.controller && !p.controller.pendingConfiguration && p.assistant.model==='fixed'); }")
        assert page.request.post(base + '/amr-test-work/api/fixture/controller-start', data={'text':'用新配置处理第二次任务'}).ok
        visit()
        page.get_by_role('button', name='助理整理提示', exact=True).hover()
        expect(page.get_by_role('dialog', name='助理整理详情')).to_contain_text('当前模型 · fixed')
        result = page.request.post(base + '/amr-test-work/api/fixture/controller-release', data={})
        assert result.ok
        calls = result.json()['calls']
        assert calls[0]['model'] == 'fixture-model', calls
        assert calls[-1] == {'model':'fixed','preferences':'先核对回归，再汇总'}, calls
        visit()
        page.get_by_role('button', name='助理整理提示', exact=True).focus()
        expect(page.get_by_role('dialog', name='助理整理详情')).not_to_contain_text('已定位设备重连问题')
        checks.append('running task keeps old model; saved settings survive reload and are used by next actual task; completed output clears')

        page.goto(base + '/shell'); page.wait_for_load_state('networkidle')
        page.get_by_role('navigation', name='工作导航').get_by_role('button', name='消息', exact=True).click()
        frame = page.frame_locator('iframe')
        frame.locator('.work-metric-link').click()
        expect(page.locator('iframe')).to_have_attribute('src', re.compile('view=todos(?:&|$)'))
        expect(frame.locator('.todo-card')).to_have_count(sum(row['state'] in ['pending','failed','tracking'] for row in snapshot()['todos']))
        checks.append('embedded pending link also updates native navigation and opens an unscoped list')
        page.get_by_role('navigation', name='工作导航').get_by_role('button', name='消息', exact=True).click()
        frame.get_by_role('button', name='用户确认提示', exact=True).click()
        frame.get_by_role('button', name=re.compile('^查看需我处理 · ')).click()
        expect(page.locator('iframe')).to_have_attribute('src', re.compile('todoFilter=owner(?:&|$)'))
        expect(frame.get_by_role('button', name=re.compile('^需我处理（'))).to_have_attribute('aria-pressed', 'true')
        checks.append('embedded owner link explicitly opens the owner filter without widening to all pending')

        for platform in ['darwin', 'win32']:
            page.goto(base + '/shell?platform=' + platform)
            page.wait_for_load_state('networkidle')
            page.get_by_role('button', name='打开主控对话', exact=True).click()
            header = page.locator('[data-native-conversation-header]')
            expect(header).to_be_visible()
            tabs = page.get_by_role('tablist', name='工作模式')
            for collapsed in [False, True]:
                if collapsed: page.get_by_role('button', name='收起或展开侧栏').click()
                title_box, switch_box = page.locator('[data-native-conversation-title]').bounding_box(), tabs.bounding_box()
                assert title_box['y'] >= switch_box['y'] + switch_box['height'] + 4, (platform,title_box,switch_box)
                expect(page.locator('[data-amr-mac-chrome]')).to_have_count(1 if platform == 'darwin' else 0)
                assert round(switch_box['height']) == 32
                page.screenshot(animations="disabled", path=str(out / f'{platform}-header-{width}-{collapsed}.png'))
            page.get_by_role('button', name='收起或展开侧栏').click()
            anchor = tabs.bounding_box()
            page.get_by_role('tab', name='DSH', exact=True).click()
            assert tabs.bounding_box() == anchor
            page.get_by_role('tab', name='Work', exact=True).click()
            assert tabs.bounding_box() == anchor
        checks.append('macOS reserves a separate switch row; Windows stays native; long titles, sidebars and mode switching do not overlap')
        assert not errors, errors
        (out / 'result.json').write_text(json.dumps({'checks':checks,'pageErrors':errors},ensure_ascii=False,indent=2))
        browser.close()
        print(f'PASS: {len(checks)} message experience checks')
        sys.exit(0)

    if args.worker_report_only:
        page.goto(base + '/shell')
        page.wait_for_load_state('networkidle')
        page.get_by_role('tab', name='DSH', exact=True).click()
        page.get_by_role('button', name='已有执行对话', exact=True).click()
        answer = page.get_by_role('article')
        expect(answer).to_contain_text('仓位编码规则只接受四位数字')
        expect(answer).to_contain_text('是否也支持五位数字？')
        expect(answer).not_to_contain_text('AMR_RESULT')
        expect(answer).not_to_contain_text('needs_info')
        answer.get_by_role('button', name='复制回答').click()
        page.wait_for_function("async () => (await navigator.clipboard.readText()).includes('五位数字')")
        assert 'AMR_RESULT' not in page.evaluate('navigator.clipboard.readText()')
        page.screenshot(path=str(out / 'worker-report.png'))
        assert not errors, errors
        browser.close()
        print('PASS: worker reply and copy show the conclusion and question without the receipt')
        sys.exit(0)

    if args.cast_only:
        page.add_init_script("window.dshDesktop = {fileActions:{}};")
        cast_calls, pending_downloads, pending_starts, native_dialogs = [], [], [], []
        cast_status = {'installed': False, 'supported': True, 'platform': 'win32', 'arch': 'x64', 'downloadAvailable': True,
                       'downloadUrl': 'https://gitlab.example/fixture.zip', 'releaseUrl': 'https://gitlab.example/releases'}
        scenario = {'download': 'hold', 'start': 'ok'}

        def cast_route(route):
            endpoint = route.request.url.rsplit('/', 1)[-1]
            cast_calls.append({'endpoint': endpoint, 'method': route.request.method})
            if endpoint == 'status':
                route.fulfill(json=cast_status)
            elif endpoint == 'start' and scenario['start'] == 'missing':
                cast_status['installed'] = False
                route.fulfill(status=422, json={'error': 'Package absent', 'missingPackage': True, 'code': 'MISSING_PACKAGE'})
            elif endpoint == 'start' and scenario['start'] == 'hold':
                pending_starts.append(route)
            elif endpoint == 'download-online' and scenario['download'] == 'hold':
                pending_downloads.append(route)
            elif endpoint == 'download-online' and scenario['download'] == 'error':
                route.fulfill(status=502, json={'error': 'GitLab 暂时不可用，请重试', 'code': 'DOWNLOAD_FAILED'})
            elif endpoint in ('start', 'download-online'):
                route.fulfill(json={'ok': True})
            else:
                raise AssertionError('Unexpected cast endpoint: ' + endpoint)

        def native_dialog(dialog):
            native_dialogs.append(dialog.type)
            dialog.dismiss()

        page.on('dialog', native_dialog)
        # All cast writes terminate here, before the fixture or real local installer.
        page.route('**/amr-test-work/api/cast/**', cast_route)
        page.goto(base + '/shell')
        page.wait_for_load_state('networkidle')
        if not page.locator('main iframe').count():
            page.screenshot(path=str(out / 'cast-shell-failure.png'), full_page=True)
            (out / 'cast-shell-failure.html').write_text(page.content(), encoding='utf-8')
            assert not errors, errors
            raise AssertionError('Configured fixture shell did not render a Work iframe')
        original_src = page.locator('main iframe').get_attribute('src')
        original_frame = page.locator('main iframe').element_handle()
        more = page.get_by_role('button', name='更多', exact=True)
        modal = page.get_by_role('dialog', name='会议室投屏', exact=True)

        def open_cast():
            more.click()
            page.get_by_role('menuitem', name='会议室投屏', exact=True).click()

        def preserved():
            assert page.locator('main iframe').get_attribute('src') == original_src
            assert original_frame.evaluate('(node) => node.isConnected'), 'cast must not remount the existing page'

        # Host semantic variables drive the modal instead of a hard-coded light palette.
        page.evaluate("""() => { const s=document.documentElement.style;
          s.setProperty('--dsw-alias-bg-layer-1','#ffffff');s.setProperty('--dsw-alias-label-primary','#17212f');
          s.setProperty('--dsw-alias-label-secondary','#596574');s.setProperty('--dsw-alias-border-l3','#d6dce4');
          s.setProperty('--dsw-font-family','system-ui'); }""")
        open_cast()
        download = modal.get_by_role('button', name='下载并投屏', exact=True)
        expect(download).to_be_focused()
        expect(download).to_have_css('outline-style', 'none')
        expect(download).to_have_css('box-shadow', 'none')
        expect(modal).to_have_attribute('aria-modal', 'true')
        expect(modal).to_contain_text('GitLab')
        page.keyboard.press('Shift+Tab')
        expect(modal.get_by_role('button', name='取消', exact=True)).to_be_focused()
        page.keyboard.press('Tab')
        expect(download).to_be_focused()
        expect(download).to_have_css('text-decoration-line', 'underline')
        page.screenshot(path=str(out / 'cast-download-ready.png'), full_page=True)
        page.keyboard.press('Escape')
        expect(modal).to_have_count(0)
        preserved()
        assert all(c['method'] == 'GET' for c in cast_calls)
        assert page.evaluate("document.activeElement !== document.body"), 'closing modal must restore useful focus'
        checks.append('missing package dialog, keyboard focus, Escape cancellation and page retention')

        open_cast()
        modal.get_by_role('button', name='取消', exact=True).click()
        expect(modal).to_have_count(0)
        preserved()
        assert all(c['method'] == 'GET' for c in cast_calls)
        checks.append('cancel performs no write or path prompt')

        open_cast()
        page.evaluate("""() => { const s=document.documentElement.style;
          s.setProperty('--dsw-alias-bg-layer-1','#20242b');s.setProperty('--dsw-alias-label-primary','#f2f4f7');
          s.setProperty('--dsw-alias-label-secondary','#bdc6d2');s.setProperty('--dsw-alias-border-l3','#48515e');
          s.setProperty('--dsw-alias-state-error-primary','#ff8176'); }""")
        assert modal.evaluate('(node) => getComputedStyle(node).backgroundColor') == 'rgb(32, 36, 43)'
        page.screenshot(path=str(out / 'cast-download-dark.png'), full_page=True)
        download.evaluate('(button) => { button.click(); button.click(); }')
        expect(modal.get_by_role('status')).to_contain_text('完成后将自动启动投屏')
        expect(modal.get_by_role('button', name='取消', exact=True)).to_be_disabled()
        page.keyboard.press('Escape')
        expect(modal).to_be_visible()
        page.screenshot(path=str(out / 'cast-download-loading.png'), full_page=True)
        assert len(pending_downloads) == 1
        assert [c['endpoint'] for c in cast_calls if c['method'] == 'POST'] == ['download-online']
        pending_downloads.pop().fulfill(json={'ok': True})
        expect(modal).to_have_count(0)
        preserved()
        assert [c['endpoint'] for c in cast_calls if c['method'] == 'POST'] == ['download-online']
        checks.append('one click, single-flight installation and launch without second start or confirmation')

        scenario['download'] = 'error'
        open_cast()
        modal.get_by_role('button', name='下载并投屏', exact=True).click()
        expect(modal.get_by_role('alert')).to_contain_text('GitLab 暂时不可用')
        page.screenshot(path=str(out / 'cast-download-error.png'), full_page=True)
        scenario['download'] = 'ok'
        modal.get_by_role('button', name='重试下载并投屏', exact=True).click()
        expect(modal).to_have_count(0)
        preserved()
        checks.append('download failure retained and explicit retry succeeds')

        cast_status.update({'installed': True})
        scenario['start'] = 'hold'
        before_writes = len([c for c in cast_calls if c['method'] == 'POST'])
        open_cast()
        expect(modal.get_by_role('status')).to_contain_text('正在启动投屏')
        assert len(pending_starts) == 1
        assert len([c for c in cast_calls if c['method'] == 'POST']) == before_writes + 1
        pending_starts.pop().fulfill(json={'ok': True})
        expect(modal).to_have_count(0)
        preserved()
        checks.append('installed component starts directly')

        scenario['start'] = 'missing'
        open_cast()
        expect(download).to_be_visible()
        modal.get_by_role('button', name='取消', exact=True).click()
        expect(modal).to_have_count(0)
        checks.append('structured 422 missingPackage response recovers to download dialog')

        cast_status.update({'platform': 'darwin', 'supported': False, 'downloadAvailable': False, 'installed': False})
        before_writes = len([c for c in cast_calls if c['method'] == 'POST'])
        open_cast()
        expect(modal).to_contain_text('暂未提供 macOS 投屏版本')
        expect(download).to_have_count(0)
        page.screenshot(path=str(out / 'cast-macos-unavailable.png'), full_page=True)
        modal.get_by_role('button', name='关闭', exact=True).click()
        expect(modal).to_have_count(0)
        assert len([c for c in cast_calls if c['method'] == 'POST']) == before_writes
        preserved()
        checks.append('macOS explicitly unavailable with no download/start or false success')
        assert not native_dialogs, native_dialogs
        assert not errors, errors
        result = {'passed': True, 'checks': checks, 'pageErrors': errors, 'nativeDialogs': native_dialogs,
                  'castRequests': cast_calls, 'realPackageInstalled': False, 'viewport': page.viewport_size}
        (out / 'results.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
        print(json.dumps(result, ensure_ascii=False))
        browser.close()
        sys.exit(0)

    if args.connection_only:
        url = '**/api/state'
        page.route(url, lambda route: route.abort('connectionreset'))
        page.goto(base + '/amr-test-work/')
        expect(page.get_by_role('button', name='重试')).to_be_visible()
        page.wait_for_function("!document.body.innerText.includes('正在连接本地工作台')")
        message = page.locator('.loading p').inner_text()
        assert '工作台' in message and '连接' in message, message
        page.get_by_role('button', name='重试').click()
        page.unroute(url)
        expect(page.locator('.app')).to_be_visible(timeout=10000)
        expect(page.get_by_role('alert')).to_have_count(0)
        page.route(url, lambda route: route.abort('connectionreset'))
        expect(page.get_by_role('alert')).to_contain_text('连接中断', timeout=10000)
        page.unroute(url)
        expect(page.get_by_role('alert')).to_have_count(0, timeout=10000)

        pending = []
        page.route(url, lambda route: pending.append(route))
        with page.expect_request(url):
            page.reload()
        page.wait_for_timeout(3400)
        assert len(pending) == 1, 'slow state polling must not stack requests'
        pending[0].continue_()
        page.unroute(url)
        expect(page.locator('.app')).to_be_visible()

        pid = '11111111-1111-4111-8111-111111111111'
        page.route('**/api/catalog', lambda route: route.abort('connectionreset'))
        page.goto(base + '/amr-test-work/?view=project-settings&project=' + pid)
        expect(page.get_by_role('alert')).to_contain_text('连接中断')
        page.unroute('**/api/catalog')
        expect(page.get_by_label('思考等级')).to_be_visible(timeout=10000)
        expect(page.get_by_role('alert')).to_have_count(0)
        calls = []
        def lost_reply(route):
            calls.append(route.request.post_data_json)
            assert route.fetch().ok
            route.abort('connectionreset')
        page.route('**/api/projects/assistant', lost_reply)
        page.get_by_label('思考等级').select_option('high')
        page.get_by_role('button', name='保存执行模型').click()
        expect(page.get_by_role('alert')).to_contain_text('操作结果尚未确认')
        page.wait_for_timeout(3500)
        expect(page.get_by_role('alert')).to_contain_text('操作结果尚未确认')
        assert len(calls) == 1 and calls[0]['reasoningEffort'] == 'high', calls
        page.reload()
        expect(page.get_by_label('思考等级')).to_have_value('high')
        assert not errors, errors
        print('PASS: interrupted reads recover, lost write response is submitted once and kept for review')
        browser.close()
        sys.exit(0)

    if args.controller_history_only:
        page.goto(base + '/shell'); page.wait_for_load_state('networkidle')
        page.get_by_role('region', name='项目工作区').get_by_role('button', name='主控 Agent', exact=True).click()
        history = page.locator('.amr-controller-history')
        expect(history).to_contain_text('请保留这条完整历史消息 · controller-history-0')
        expect(page.locator('[data-hero]')).to_have_attribute('data-hero', 'false')
        expect(page.get_by_role('textbox', name='原生主控输入')).to_be_visible()
        original = page.locator('[data-entry-id="controller-history-0:2"]').inner_text()
        assert original.count('完整原文不截断。') == 100
        scroller = page.locator('[data-conversation-scroll]')
        assert scroller.evaluate('(e)=>e.scrollTop>0 && e.scrollHeight-e.scrollTop-e.clientHeight<100'), 'initial history must land at newest records'
        scroller.evaluate('(e)=>{e.scrollTop=200}')
        page.wait_for_timeout(3500)
        assert abs(scroller.evaluate('(e)=>e.scrollTop')-200)<2, 'polling must retain the reading position'
        scroller.evaluate('(e)=>{e.scrollTop=e.scrollHeight}')
        assert page.locator('.amr-history-message').count() <= 40
        expect(page.locator('[data-native-user-content]')).to_be_visible()
        expect(page.locator('[data-native-markdown]').last).to_be_visible()
        page.get_by_role('button',name='加载较早记录').last.click()
        expect(history).to_contain_text('较早历史原文 0')
        assert page.locator('.amr-history-message').count() <= 40
        page.get_by_role('button',name='回到最新').last.click()
        expect(history).to_contain_text('请保留这条完整历史消息 · controller-history-0')
        assert page.locator('.amr-history-message').last.bounding_box()['y'] + page.locator('.amr-history-message').last.bounding_box()['height'] <= page.locator('[data-test-composer]').bounding_box()['y'], 'history must clear the native composer'
        page.screenshot(path=str(out / 'controller-history-initial.png'), full_page=True)
        draft = page.get_by_role('textbox', name='原生主控输入')
        draft.fill('轮换时不要丢失的草稿')
        rotated = page.request.post(base + '/amr-test-work/api/fixture/rotate-controller', data={}).json()['sessionId']
        expect(history).to_contain_text('controller-history-2', timeout=12000)
        expect(draft).to_have_value('轮换时不要丢失的草稿')
        expect(page.locator('[data-native-stream]')).to_contain_text('controller-empty-0')
        draft.fill('')
        expect(page.locator('[data-native-stream]')).to_contain_text(rotated, timeout=12000)
        expect(history).to_contain_text('controller-history-2')
        page.screenshot(path=str(out / 'controller-history-rotated.png'), full_page=True)
        page.reload();page.wait_for_load_state('networkidle')
        page.get_by_role('region', name='项目工作区').get_by_role('button', name='主控 Agent', exact=True).click()
        expect(history).to_contain_text('controller-history-2')
        page.get_by_role('button',name='加载较早记录').last.click()
        expect(history).to_contain_text('controller-history-0')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        page.screenshot(path=str(out / 'controller-history-detail.png'), full_page=True)
        history.get_by_role('button', name='在原始对话中查看附件').first.click()
        expect(history).to_have_count(0)
        expect(page.locator('[data-native-stream]')).to_contain_text('controller-history-0')
        page.get_by_role('tab', name='DSH', exact=True).click()
        expect(page.locator('main')).to_contain_text('previous-session')
        assert not errors, errors
        result={'passed':True,'checks':['empty active retains full history','draft preserved during rotation','idle follows active segment','history survives reload','original attachment navigation','DSH navigation retained','page layout','bounded paging without text truncation','native user and Markdown components','latest landing and reading position','no composer overlap'],'pageErrors':errors}
        (out / 'controller-history-results.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
        print(json.dumps(result,ensure_ascii=False));browser.close();sys.exit(0)

    def goto(view):
        page.goto(base + '/amr-test-work/?embedded=1&view=' + view)
        page.wait_for_load_state('networkidle')
        expect(page.locator('.fixture-label')).to_be_visible()
        page.evaluate('window.scrollTo(0, 0)')

    def fits(label):
        dimensions = page.evaluate('({scroll: document.documentElement.scrollWidth, width: innerWidth})')
        assert dimensions['scroll'] <= dimensions['width'], (label, dimensions)
        checks.append(label + ': no horizontal overflow')

    def shot(name):
        page.evaluate('window.scrollTo(0, 0)')
        page.screenshot(path=str(out / (name + '.png')), full_page=True)

    if args.project_harness_only:
        from project_harness_browser import verify_project_harness
        verify_project_harness(page, goto, shot, checks, base)
        assert not errors, errors
        result = {'result':'PASS', 'checks':checks, 'pageErrors':errors, 'viewport':BROWSER_VIEWPORT}
        (out / 'project-harness-results.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
        print(json.dumps(result,ensure_ascii=False));browser.close();sys.exit(0)

    if args.reply_suggestions_only:
        from reply_suggestions_browser import verify_reply_suggestions
        verify_reply_suggestions(page, goto, shot, checks, base)
        assert not errors, errors
        result = {'result':'PASS', 'checks':checks, 'pageErrors':errors}
        (out / 'reply-suggestions-results.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
        print(json.dumps(result,ensure_ascii=False));browser.close();sys.exit(0)

    if args.merge_confirmation_only:
        goto('todos')
        card = page.locator('.todo-card').filter(has=page.get_by_role('button', name='确认合入', exact=True))
        todo_id = card.get_attribute('data-todo-id')
        dialog = page.get_by_role('dialog',name='确认合入')
        expect(card).to_contain_text('待审查')
        card.get_by_role('button',name='确认合入',exact=True).click()
        expect(dialog).to_contain_text('待确认合入')
        expect(dialog.get_by_role('link',name='查看 MR',exact=True)).to_be_visible()
        expect(dialog).to_contain_text('codex/work-fixture-excel → develop')
        expect(dialog).to_contain_text('a' * 40)
        expect(dialog.get_by_role('region',name='分支改动说明')).to_contain_text('优化 Excel 草稿导入')
        expect(dialog).to_contain_text('项目下新建对话')
        expect(dialog).to_contain_text('对话可更新分支、解决冲突并提交必要修改')
        expect(dialog).to_contain_text('不同合入任务可并行处理')
        fits('merge dialog desktop'); shot('merge-confirmation-desktop')
        dialog.get_by_role('button',name='取消').click()
        def item():
            return next(t for t in page.request.get(base+'/amr-test-work/api/state').json()['todos'] if t['id']==todo_id)
        assert not item().get('mergeApprovals')
        card.get_by_role('button',name='确认合入').click()
        assert page.request.post(base+'/amr-test-work/api/fixture/merge-observation',data={'state':'new-head'}).ok
        expect(dialog.get_by_role('button',name='同意合入')).to_be_disabled(timeout=12000)
        dialog.get_by_role('button',name='取消').click()
        card.get_by_role('button',name='确认合入').click()
        expect(dialog).to_contain_text('c' * 40)
        fits('merge dialog'); shot('merge-confirmation-detail')
        with page.expect_response('**/api/todos/confirm-merge') as saved:
            dialog.get_by_role('button',name='同意合入').click()
        assert saved.value.ok
        expect(dialog).to_have_count(0)
        page.get_by_role('button',name=re.compile(r'^执行中（\d+）$'),exact=True).click()
        saved_card=page.locator('[data-todo-id="'+todo_id+'"]')
        expect(saved_card).to_contain_text('合入执行中',timeout=12000)
        assert len(item()['mergeApprovals'])==1 and item()['state']=='tracking'
        assert item()['mergeApprovals'][0]['sessionId']=='fixture-worker-session'
        fits('merge execution'); shot('merge-execution-detail')
        fits('merge execution desktop'); shot('merge-execution-desktop')
        page.get_by_role('button',name=re.compile(r'^待处理（\d+）$'),exact=True).click()
        expect(saved_card).to_have_count(0)
        page.get_by_role('button',name=re.compile(r'^执行中（\d+）$'),exact=True).click()
        expect(saved_card).to_be_visible()
        page.reload()
        page.get_by_role('button',name=re.compile(r'^执行中（\d+）$'),exact=True).click()
        expect(saved_card).to_contain_text('合入执行中')
        expect(saved_card.get_by_role('button',name='确认合入')).to_have_count(0)
        assert page.request.post(base+'/amr-test-work/api/fixture/merge-observation',data={'state':'merged'}).ok
        assert item()['state']=='done' and item()['mergeVerification']['commit']=='d' * 40
        expect(saved_card).to_have_count(0,timeout=12000)
        page.get_by_role('button',name='本轮结束',exact=True).click()
        expect(saved_card).to_contain_text('合入验证通过',timeout=12000)
        assert not errors,errors
        print('PASS: change summary, cancel, stale approval, native project conversation, execution category, reload, desktop and verified completion on original todo')
        browser.close()
        sys.exit(0)

    if args.review_blockers_only:
        goto('todos')
        card = page.locator('.todo-card').filter(has_text='按规范修正仓位编码与 Schema 校验')
        second = page.locator('.todo-card').filter(has_text='修复 Excel 删除后重导冲突')
        expect(card.get_by_role('button',name='回答澄清',exact=True)).to_be_visible()
        expect(card).to_contain_text('需要你确认')
        expect(second.get_by_role('button',name='继续调查',exact=True)).to_be_visible()
        expect(second.get_by_role('button',name=re.compile('^(补充信息|回答澄清)$'),exact=True)).to_be_visible()
        fits('failed todos desktop'); shot('review-blockers-desktop')
        card.get_by_role('button',name='回答澄清',exact=True).click()
        dialog=page.get_by_role('dialog',name='回答澄清')
        expect(dialog).to_contain_text('协议升版采用新建草稿还是统一迁移？')
        fits('failed clarification'); shot('review-blockers-detail')
        page.get_by_label('补充回答').fill('采用新建协议草稿，发布前由我确认')
        with page.expect_response('**/api/controller/clarify') as saved:
            dialog.get_by_role('button',name='提交补充',exact=True).click()
        assert saved.value.ok
        expect(dialog).to_have_count(0)
        page.reload()
        card.locator(':scope > details > summary').click()
        card.get_by_text('已保存的补充回答（1）',exact=True).click()
        answers=card.locator('details').filter(has=page.get_by_text('已保存的补充回答（1）',exact=True)).last
        expect(answers).to_contain_text('采用新建协议草稿，发布前由我确认')
        expect(answers).to_contain_text('协议升版采用新建草稿还是统一迁移？')
        assert not errors,errors
        print('PASS: failed cards expose clarification/review, saved answer survives reload, desktop fit')
        browser.close();sys.exit(0)

    if args.answer_submit_only:
        goto('todos')
        card = page.locator('.todo-card').first
        todo_id = card.get_attribute('data-todo-id')
        card.get_by_role('button',name=re.compile('^(补充信息|回答澄清)$'),exact=True).click()
        page.get_by_label('补充回答').fill('两个都同意')
        with page.expect_response(lambda r: r.url.endswith('/controller/clarify') and r.request.method == 'POST') as saved:
            page.get_by_role('button',name='提交补充').click()
        assert saved.value.ok
        expect(page.get_by_role('dialog')).to_have_count(0)
        page.reload()
        card = page.locator('[data-todo-id="' + todo_id + '"]')
        card.locator(':scope > details > summary').click()
        card.get_by_text('已保存的补充回答（1）',exact=True).click()
        expect(card.get_by_text('两个都同意',exact=True)).to_be_visible()
        shot('saved-clarification'); fits('saved answer')
        assert not errors, errors
        print('PASS: real fixture submit acknowledges before model work, dialog closes, original answer survives reload')
        browser.close()
        sys.exit(0)

    if args.closure_only:
        goto('todos')
        card = page.locator('.todo-card').first
        todo_id = card.get_attribute('data-todo-id')
        card.get_by_label('更多操作', exact=True).click()
        card.get_by_role('button', name='关闭事项', exact=True).click()
        expect(page.locator('[data-todo-id="' + todo_id + '"]')).to_have_count(0)
        page.reload(); page.wait_for_load_state('networkidle')
        value = page.request.get(base + '/amr-test-work/api/state').json()
        closed = next(t for t in value['todos'] if t['id'] == todo_id)
        assert closed['state'] == 'closed' and closed['closure']['actor'] == 'user'
        assert not closed.get('questions') and not closed.get('needsClarification')
        page.get_by_role('button', name='已关闭', exact=True).click()
        card = page.locator('[data-todo-id="' + todo_id + '"]')
        expect(card.get_by_text('已关闭', exact=True)).to_be_visible()
        summary = card.locator(':scope > details > summary')
        expect(summary.get_by_text(closed['closure']['reason'], exact=True)).to_be_visible()
        fits('collapsed closed desktop'); shot('closed-summary-desktop')
        expect(summary.get_by_text(closed['closure']['reason'], exact=True)).to_be_visible()
        fits('collapsed closed'); shot('closed-summary-detail')
        card.locator(':scope > details > summary').click()
        card.get_by_text('关闭与重开记录', exact=True).click()
        expect(card.locator('.todo-body').get_by_text('用户关闭事项，必要时可重开', exact=False)).to_be_visible()
        fits('closed desktop'); shot('closed-todo-desktop')
        fits('closed'); shot('closed-todo-detail')
        card.get_by_role('button', name='重开事项', exact=True).click()
        expect(card).to_have_count(0)
        page.reload(); page.wait_for_load_state('networkidle')
        value = page.request.get(base + '/amr-test-work/api/state').json()
        reopened = next(t for t in value['todos'] if t['id'] == todo_id)
        assert reopened['state'] == 'pending' and len(reopened['transitions']) == 2
        assert 'closure' not in reopened
        long_reason = '已核对本人交付回复及发起人的完成确认，后续完整会话没有同一问题的新反馈；观察期已满，相关依据均已保存，必要时可以重开原事项。'
        assert page.request.post(base + '/amr-test-work/api/todos/transition',
            data={'id': todo_id, 'kind': 'close', 'reason': long_reason}).ok
        page.reload(); page.wait_for_load_state('networkidle')
        page.get_by_role('button', name='已关闭', exact=True).click()
        label = 'desktop'
        expect(card.locator(':scope > details')).not_to_have_attribute('open', '')
        expect(card.locator('.todo-summary').get_by_text(long_reason, exact=True)).to_be_visible()
        fits('long closure reasons ' + label); shot('closed-reasons-long-' + label)
        assert not errors, errors
        result = {'result':'PASS','checks':checks + ['closed summary shows the reason without clarification questions on desktop', 'long closure reasons remain visible after reload', 'close and reopen through real API; reload preserves state and audit history'], 'pageErrors':errors}
        (out / 'closure-results.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
        print(json.dumps(result,ensure_ascii=False));browser.close();sys.exit(0)

    if args.lifecycle_review_only:
        def reviewed(route):
            response = route.fetch()
            value = response.json()
            value['todos'][0].update(state='failed', title='调查报告待复核', progression={'phase': 'review', 'inputKey': 'fixture', 'errorKind': 'report'})
            todo = value['todos'][0]
            todo.update(runId='review-run', projectId=value['projects'][0]['id'])
            value['runs'].append({'id': 'review-run', 'projectId': todo['projectId'], 'todoIds': [todo['id']],
                'state': 'done', 'progression': {'phase': 'investigate'}})
            value['todos'][0]['review'] = {'summary': '调查已经结束，仍缺少设备型号。等待期间未重新执行。',
                'nextStep': '补充设备型号后继续核对测试条件。', 'needsAttention': True,
                'checkedAt': 1793797200000, 'nextCheckAt': 1793883600000, 'eventId': 'fixture-event'}
            route.fulfill(response=response, json=value)
        page.route('**/api/state', reviewed)
        goto('todos')
        card = page.locator('.todo-card').filter(has_text='调查报告待复核')
        expect(card).to_be_visible()
        card.locator(':scope > details > summary').click()
        card.get_by_text('主控复核 · 需要关注', exact=True).click()
        expect(card.get_by_text('建议下一步：补充设备型号后继续核对测试条件。', exact=True)).to_be_visible()
        expect(card.get_by_role('button', name='继续调查')).to_be_visible()
        expect(card.get_by_role('button', name='直接执行')).to_have_count(0)
        expect(card.get_by_text('复核建议不代表已执行', exact=False)).to_be_visible()
        fits('lifecycle review desktop'); shot('lifecycle-review-desktop')
        fits('lifecycle review'); shot('lifecycle-review-detail')
        assert not errors, errors
        print(json.dumps({'result': 'PASS', 'checks': checks + ['review expands with summary and next step; no browser errors']}, ensure_ascii=False))
        browser.close()
        sys.exit(0)

    if args.styles_only:
        def focus_appearance(scope):
            result = scope.locator('body').evaluate('''body => {
              const failures = []; let checked = 0;
              const previous = body.ownerDocument.activeElement;
              for (const el of body.querySelectorAll('button, input, select, textarea, a[href], summary, [tabindex]')) {
                if (!el.getClientRects().length || el.disabled || getComputedStyle(el).visibility === 'hidden') continue;
                el.focus({preventScroll: true});
                if (body.ownerDocument.activeElement !== el) continue;
                checked++;
                for (let node = el; node && node !== body; node = node.parentElement) {
                  const css = getComputedStyle(node);
                  if (css.outlineStyle !== 'none' && parseFloat(css.outlineWidth) > 0)
                    failures.push({tag: node.tagName, class: node.className, outline: css.outline});
                }
                el.blur();
              }
              if (previous && previous !== body) previous.focus({preventScroll: true});
              return {checked, failures};
            }''')
            assert not result['failures'], result
            return result['checked']

        def typography(scope):
            result = scope.locator('body').evaluate('''body => {
              const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
              const inspect = (selector, size) => [...body.querySelectorAll(selector)].filter(visible).flatMap(el => {
                const actual = getComputedStyle(el).fontSize, expected = typeof size === 'function' ? size(el) : size;
                return actual === expected ? [] : [{text: el.textContent.slice(0, 60), actual, expected}];
              });
              return {buttons: inspect('button:not(.work-metric-link), .button, .upload-button, .todo-more > summary', el => el.matches('.todo-filters button, .todo-row-actions button, .todo-more > summary, .todo-batch-actions button, .todo-card .modal-actions button, .todo-batch-dialog .modal-actions button, .preferences-page .settings-actions button, .settings-section-heading > button, .platform-connection-controls > button, .platform-connection-editor form > button') ? '13px' : '14px'),
                      metrics: inspect('.work-metric-link', el => getComputedStyle(el.closest('dd')).fontSize),
                      labels: inspect('label:not(.upload-button), legend', el => el.matches('.platform-connection-editor label') ? '12px' : '13px'),
                      fields: inspect('input:not([type="checkbox"]):not([type="radio"]), select, textarea', el => el.matches('.todo-age-filter, .platform-connection-editor input') ? '13px' : '14px'),
                      badges: inspect('.badge, .todo-process-mode span', '12px')};
            }''')
            assert all(not failures for failures in result.values()), result

        views = ['messages', 'controller', 'todos', 'runs', 'projects', 'calendar', 'documents', 'bots', 'settings',
                 'project-settings&project=11111111-1111-4111-8111-111111111111']
        focused_controls = 0
        for view in views:
            goto(view)
            typography(page)
            focused_controls += focus_appearance(page)
            expect(page.locator('main.content')).to_have_attribute('aria-label', re.compile('.+'))
            expect(page.locator('main.content h1, main.content .page-heading .eyebrow')).to_have_count(0)
            fits('1920 style ' + view)
            if view in ['messages', 'controller', 'todos', 'documents', 'settings']:
                shot('style-' + view)
            if view == 'documents':
                expect(page.locator('.upload-button input')).to_have_css('opacity', '0')
        checks.append('ten pages use the shared action and field scale, compact todo and settings controls, inherited metric figures and 12px pills')

        for theme in ['light', 'dark']:
            page.emulate_media(color_scheme=theme)
            for view in views:
                goto(view)
                focused_controls += focus_appearance(page)
            goto('messages')
            search = page.get_by_placeholder('搜索相关消息')
            search.click(); search.fill('张工')
            expect(search).to_have_value('张工')
            expect(search).to_have_css('outline-style', 'none')
            shot('focus-search-' + theme)
            search.fill('')
            page.locator('.inbox-item').first.click()
            editor = page.locator('.message-composer textarea')
            editor.click(); editor.fill('仅本地检查输入样式')
            expect(editor).to_have_value('仅本地检查输入样式')
            expect(editor).to_have_css('outline-style', 'none')
            expect(page.locator('.composer-surface')).to_have_css('outline-style', 'none')
            shot('focus-composer-' + theme)
            editor.fill('')
        page.emulate_media(color_scheme='light')
        checks.append(f'{focused_controls} focused controls across all ten pages in light/dark themes have no outer rectangles; search and composer still accept input')

        def overview_error(route):
            response = route.fetch()
            value = response.json()
            value.update(syncStatus='error', lastError='样式验收：模拟同步异常')
            route.fulfill(response=response, json=value)
        page.route('**/api/state', overview_error)
        goto('messages')
        error_hint = page.get_by_label('消息同步提示', exact=True)
        error_hint.hover()
        tooltip = page.get_by_role('dialog', name='消息同步详情', exact=True)
        expect(tooltip).to_be_visible()
        expect(tooltip).to_have_css('font-size', '12px')
        expect(tooltip).to_have_css('color', page.locator('html').evaluate('e=>getComputedStyle(e).color'))
        error_hint.focus()
        page.keyboard.press('Tab'); page.keyboard.press('Shift+Tab')
        expect(error_hint).to_be_focused()
        expect(error_hint).to_have_css('outline-style', 'none')
        expect(error_hint).not_to_have_css('background-color', 'rgba(0, 0, 0, 0)')
        shot('style-overview-error-popover')
        page.unroute('**/api/state', overview_error)
        checks.append('new overview error popover uses shared 12px text, theme colors and visible keyboard focus')

        goto('todos')
        page.get_by_role('checkbox', name='全选当前可处理事项').check()
        page.get_by_role('button', name='批量处理', exact=True).click()
        dialog = page.get_by_role('dialog')
        expect(dialog).to_be_visible()
        expect(dialog.locator('.todo-process-mode label').first).to_have_css('display', 'flex')
        expect(dialog.locator('.todo-process-mode label').first).to_have_css('flex-direction', 'row')
        typography(page)
        back = dialog.get_by_role('button', name='返回', exact=True)
        back.focus()
        back.press('Tab')
        page.keyboard.press('Shift+Tab')
        expect(back).to_be_focused()
        expect(back).to_have_css('outline-style', 'none')
        expect(back).not_to_have_css('background-color', 'rgba(0, 0, 0, 0)')
        focus_appearance(page)
        shot('style-batch-dialog')
        page.get_by_role('button', name='返回', exact=True).click()
        checks.append('batch dialog labels/actions share the same scale and keyboard focus remains visible')

        for view in ['messages', 'controller', 'todos', 'documents', 'settings']:
            goto(view)
            typography(page)
            fits(str(width) + ' readable controls ' + view)
            if view == 'messages':
                shot('style-messages-' + str(width))
        shot('style-settings-' + str(width))
        # Reuse installed DSH CSS as an independent reference when supplied.
        # No native code, credentials, services or live environment writes.
        native_css = ''
        if args.native_theme_css and args.native_controls_css:
            native_css = Path(args.native_theme_css).read_text() + '\n' + Path(args.native_controls_css).read_text()
        else:
            native_css = 'body{--dsw-font-family:system-ui;--dsw-radius-md:12px;--dsw-alias-button-primary-fill:#0f1115;--dsw-alias-label-primary-foreground:#fff;--dsw-alias-bg-base:#fff;--dsw-alias-bg-layer-2:#fff;--dsw-alias-bg-layer-3:#fff}'

        def styled_shell(route):
            response = route.fetch()
            route.fulfill(response=response, body=response.text().replace('<style>', '<style>' + native_css, 1))
        page.route('**/shell', styled_shell)
        page.goto(base + '/shell'); page.wait_for_load_state('networkidle')
        frame = page.frame_locator('iframe')
        expect(frame.locator('html')).to_have_attribute('data-work-host-theme', '')
        focus_appearance(page)
        for locator in [page.get_by_role('tab', name='Work', exact=True),
                        page.get_by_placeholder('搜索项目或对话'),
                        page.locator('.amr-project-name').first,
                        page.get_by_role('button', name='添加项目', exact=True)]:
            locator.focus()
            expect(locator).to_be_focused()
            expect(locator).to_have_css('outline-style', 'none')
            expect(locator).to_have_css('box-shadow', 'none')
        shot('focus-host-projects')
        page.get_by_role('button', name='更多', exact=True).click()
        page.get_by_role('menuitem', name='主控配置', exact=True).click()
        expect(frame.get_by_role('button', name='保存配置', exact=True)).to_be_visible()
        typography(frame)
        focus_appearance(frame)
        action = frame.get_by_role('button', name='保存配置', exact=True)
        fields = ['fontSize', 'lineHeight', 'borderRadius', 'height', 'backgroundColor', 'color']
        def appearance(locator):
            return locator.evaluate('(e, fields) => Object.fromEntries(fields.map(k=>[k,getComputedStyle(e)[k]]))', fields)
        if args.native_theme_css and args.native_controls_css:
            page.evaluate('''() => {
              const ref = document.createElement('button'); ref.id = 'native-style-reference';
              ref.className = '_button_1rv3m_2 _md_1rv3m_23 _primary_1rv3m_36';
              ref.textContent = '原生按钮'; ref.style.position = 'fixed'; ref.style.left = '-10000px';
              document.body.append(ref);
            }''')
            native = page.locator('#native-style-reference')
            assert appearance(action) == appearance(native), (appearance(action), appearance(native))
            checks.append('production primary action matches the installed DSH Button md computed styles')
        shot('style-host-light')
        light = appearance(action)
        page.evaluate("document.body.setAttribute('data-ds-dark-theme', '')")
        expect(frame.locator('html')).to_have_attribute('data-ds-dark-theme', '')
        if args.native_theme_css and args.native_controls_css:
            expect(action).to_have_css('background-color', appearance(native)['backgroundColor'])
            assert appearance(action) == appearance(native), (appearance(action), appearance(native))
            assert appearance(action)['backgroundColor'] != light['backgroundColor']
        shot('style-host-dark')
        page.evaluate("document.body.style.setProperty('--dsw-alias-button-primary-fill', '#765432'); document.body.style.fontFamily='monospace'")
        expect(action).to_have_css('background-color', 'rgb(118, 84, 50)')
        expect(action).to_have_css('font-family', 'monospace')
        page.evaluate("document.body.style.removeProperty('--dsw-alias-button-primary-fill'); document.body.style.removeProperty('font-family'); document.body.removeAttribute('data-ds-dark-theme')")
        expect(frame.locator('html')).not_to_have_attribute('data-ds-dark-theme', '')
        expect(action).to_have_css('background-color', light['backgroundColor'])
        checks.append('iframe follows host light/dark theme, font changes, token overrides and removal without reload')
        page.get_by_role('tab', name='DSH', exact=True).click()
        page.get_by_role('tab', name='Work', exact=True).click()
        page.get_by_role('navigation', name='工作导航').get_by_role('button', name='消息', exact=True).click()
        expect(frame.locator('.work-overview')).to_be_visible()
        expect(frame.locator('html')).to_have_attribute('data-work-host-theme', '')
        assert page.get_by_role('tab', name='Work', exact=True).evaluate('e=>getComputedStyle(e).fontSize') == '14px'
        mode_tabs = page.get_by_role('tablist', name='工作模式')
        bounds = mode_tabs.bounding_box()
        assert bounds['height'] == 32 and bounds['y'] == 8, bounds
        for _ in range(3):
            page.get_by_role('tab', name='DSH', exact=True).click()
            assert mode_tabs.bounding_box() == bounds
            page.get_by_role('tab', name='Work', exact=True).click()
            assert mode_tabs.bounding_box() == bounds
        shot('style-compact-mode-tabs')
        checks.append('DSH/Work controls retain 14px text in a 32px strip, 8px top clearance and stable bounds across three round trips')
        assert not errors, errors
        (out / 'style-results.json').write_text(json.dumps({'checks': checks, 'pageErrors': errors,
            'nativeCssCompared': bool(args.native_theme_css and args.native_controls_css)}, ensure_ascii=False, indent=2))
        print(json.dumps({'passed': len(checks), 'pageErrors': errors, 'evidence': str(out)}, ensure_ascii=False))
        browser.close()
        sys.exit(0)

    if args.project_catalog_only:
        snapshot = page.request.get(base + '/amr-test-work/api/state').json()
        project = next(p for p in snapshot['projects'] if not p.get('controller'))
        todo = next(t for t in snapshot['todos'] if t.get('controllerId'))
        snapshot['seenTodoIds'] = [t['id'] for t in snapshot['todos']]
        todo['catalogReview'] = {'at': int(time.time()*1000), 'matches': [
            {'projectId': project['id'], 'score': .94, 'reason': '设备回归职责与待办的重连测试相符', 'messageIds': todo['messageIds']}]}
        page.route('**/amr-test-work/api/state', lambda route: route.fulfill(json=snapshot))
        goto('todos')
        row = page.locator('[data-todo-id="' + todo['id'] + '"]')
        row.locator('.todo-details > summary').click()
        row.get_by_text('新增项目匹配评估', exact=True).click()
        expect(row.get_by_text('设备回归职责与待办的重连测试相符', exact=False)).to_be_visible()
        expect(row.get_by_text(project['name'] + ' · 94%', exact=True)).to_be_visible()
        fits('project catalog review')
        page.screenshot(path=str(out / ('project-catalog-' + str(width) + '.png')))
        assert not errors, errors
        browser.close()
        print('PASS project catalog review at the shared viewport')
        sys.exit(0)

    if args.todo_actions_only:
        import copy
        snapshot = page.request.get(base + '/amr-test-work/api/state').json()
        controller = next(p for p in snapshot['projects'] if p.get('controller'))
        project = next(p for p in snapshot['projects'] if not p.get('controller'))
        controller['controller']['enabled'] = True
        project['profile'] = {'available': True, 'summary': '设备回归', 'sources': ['README.md'], 'fingerprint': 'fixture', 'updatedAt': int(time.time()*1000)}
        ordinary = next(t for t in snapshot['todos'] if not t.get('controllerId'))
        todo = next(t for t in snapshot['todos'] if t.get('controllerId'))
        todo.update(projectId=project['id'], confirmedProject={'id': project['id'], 'action': todo['action']},
                    questions=['请确认设备型号与完成条件'], needsClarification=True,
                    progression={'phase': 'waiting', 'inputKey': 'fixture', 'summary': '待补充设备型号'})
        ready = dict(copy.deepcopy(todo), id='ready', title='检查设备连接与版本', needsClarification=False, questions=[], progression=None)
        snapshot['todos'].append(ready)
        snapshot['seenTodoIds'] = [t['id'] for t in snapshot['todos']]
        page.route('**/amr-test-work/api/state', lambda route: route.fulfill(json=snapshot))
        received = []
        def handoff(route):
            payload = route.request.post_data_json
            received.append(payload)
            for item in snapshot['todos']:
                if item['id'] in payload['ids']:
                    item.update(autoAdvance=payload['enabled'], followupAction=item['action'])
            route.fulfill(json={'ok': True})
        page.route('**/amr-test-work/api/todos/auto-progress', handoff)
        answers = []
        def clarify(route):
            answers.append(route.request.post_data_json)
            if len(answers) == 1:
                route.fulfill(status=500, json={'error': '模拟暂时失败，请重试'})
            else:
                route.fulfill(json={'ok': True})
        page.route('**/amr-test-work/api/controller/clarify', clarify)
        assigned = []
        def associate(route):
            payload = route.request.post_data_json
            assigned.append(payload)
            item = next(item for item in snapshot['todos'] if item['id'] == payload['id'])
            item.update(projectId=payload['targetProjectId'], autoAdvance=True, followupAction=item['action'])
            route.fulfill(json={'ok': True})
        page.route('**/amr-test-work/api/controller/associate', associate)
        goto('todos')
        page.get_by_role('group', name='事项状态').get_by_role('button', name=re.compile(r'^待处理（\d+）$'), exact=True).click()
        row = page.locator('[data-todo-id="' + todo['id'] + '"]')
        expect(row.locator('.todo-summary')).to_contain_text(project['name'])
        expect(row.locator('.todo-summary')).to_contain_text('待补充信息')
        expect(row.locator('.todo-summary')).to_contain_text('请确认设备型号与完成条件')
        expect(page.locator('[data-todo-id="ready"] .todo-summary')).to_contain_text('待主控推进')
        assert row.locator('.todo-details').get_attribute('open') is None
        filters = page.get_by_role('group', name='事项状态')
        expect(filters.get_by_role('button', name=re.compile(r'^待处理（\d+）$'), exact=True)).to_have_attribute('aria-pressed', 'true')
        expect(page.get_by_role('button', name='批量处理', exact=True)).to_have_count(0)
        expect(row.get_by_role('button', name='改项目', exact=True)).to_have_count(0)
        for control in [filters.get_by_role('button').first, row.get_by_role('button', name='回答澄清'),
                        row.get_by_label('更多操作'), page.get_by_label('按事项时间筛选')]:
            assert control.bounding_box()['height'] == 28
        page.screenshot(path=str(out / 'todo-actions-ready-desktop.png'))
        row.get_by_role('button', name=re.compile('^(补充信息|回答澄清)$'), exact=True).click()
        expect(page.get_by_role('dialog', name='回答澄清')).to_be_visible()
        page.get_by_label('补充回答').fill('设备型号 A，重连测试全部通过')
        page.get_by_role('button', name='提交补充', exact=True).click()
        expect(page.get_by_role('dialog').get_by_role('alert')).to_contain_text('模拟暂时失败')
        expect(page.get_by_label('补充回答')).to_have_value('设备型号 A，重连测试全部通过')
        page.get_by_role('button', name='提交补充', exact=True).click()
        expect(page.get_by_role('dialog')).to_have_count(0)
        assert len(answers) == 2 and answers[-1]['id'] == todo['id']
        row.get_by_label('更多操作', exact=True).click()
        row.get_by_role('button', name='改项目', exact=True).click()
        expect(page.get_by_label('执行项目', exact=True)).to_have_value(project['id'])
        page.get_by_role('button', name='关联并跟进').click()
        expect(row.locator('.todo-summary')).to_contain_text('已交办')
        assert assigned == [{'id': todo['id'], 'targetProjectId': project['id']}]
        assert row.locator('.todo-details').get_attribute('open') is None
        row.locator('.todo-more > summary').click()
        row.get_by_role('button', name='暂停跟进').click()
        expect(row.locator('.todo-summary')).to_contain_text('已暂停')
        row.get_by_role('button', name='智能跟进', exact=True).click()
        expect(row.locator('.todo-summary')).to_contain_text('已交办')
        checks.append('collapsed row supports clarification, retry with preserved draft, project assignment, pause and handoff')
        ordinary_row = page.locator('[data-todo-id="' + ordinary['id'] + '"]')
        ordinary_row.get_by_role('button', name=re.compile('^(补充信息|回答澄清)$'), exact=True).click()
        page.get_by_label('补充回答').fill('普通待办也能直接补充')
        page.get_by_role('button', name='提交补充', exact=True).click()
        expect(page.get_by_role('dialog')).to_have_count(0)
        assert answers[-1]['id'] == ordinary['id'] and answers[-1]['answer'] == '普通待办也能直接补充'
        assert answers[0]['requestId'] == answers[1]['requestId']
        ordinary_row.get_by_label('更多操作', exact=True).click()
        ordinary_row.get_by_role('button', name='改项目', exact=True).click()
        page.get_by_role('button', name='关联并跟进').click()
        expect(page.get_by_role('dialog')).to_have_count(0)
        assert assigned[-1] == {'id': ordinary['id'], 'targetProjectId': project['id']}
        assert ordinary_row.locator('.todo-details').get_attribute('open') is None
        checks.append('ordinary and controller rows share direct information/project entry points')
        row.locator('.todo-more > summary').click()
        row.get_by_role('button', name='直接执行').click()
        expect(page.get_by_role('radio', name='直接执行', exact=True)).to_be_checked()
        page.get_by_role('button', name='返回', exact=True).click()
        page.get_by_label('全选当前可处理事项').check()
        page.get_by_role('button', name='批量处理', exact=True).click()
        expect(page.get_by_role('radio', name='智能跟进 推荐')).to_be_checked()
        page.get_by_role('button', name='确认跟进', exact=True).click()
        expect(page.get_by_role('dialog')).to_have_count(0)
        assert received[-1]['ids'] == [t['id'] for t in snapshot['todos']]
        expect(page.get_by_role('main', name='待办事项', exact=True)).to_be_visible()
        checks.append('one batch dialog defaults to followup; direct row action selects execution; mixed handoff stays in todo view')
        # The batch toolbar has no wrapping control labels even with 100 selected items.
        snapshot['todos'].extend(dict(copy.deepcopy(ready), id='extra-' + str(i), title='校验设备接入回归结果 ' + str(i)) for i in range(99))
        snapshot['seenTodoIds'] = [t['id'] for t in snapshot['todos']]
        goto('todos')
        page.get_by_role('group', name='事项状态').get_by_role('button', name=re.compile(r'^待处理（\d+）$'), exact=True).click()
        page.get_by_label('全选当前可处理事项').check()
        expect(page.locator('.todo-card > input:checked')).to_have_count(100)
        expect(page.locator('.todo-card > input:disabled')).to_have_count(2)
        expect(page.locator('.todo-selection-count')).to_have_text('已选 100 / 102 项')
        expect(page.get_by_role('button', name='批量处理', exact=True)).to_be_visible()
        # Keep a useful screen-sized capture, not a 100-row image.
        page.screenshot(path=str(out / 'todo-actions-100-desktop.png'))
        fits(str(width) + ' batch 100')
        for control in page.locator('.todo-batch-actions > button, .todo-filters button, .todo-row-actions > button').all()[:20]:
            assert control.evaluate('(el) => getComputedStyle(el).whiteSpace') == 'nowrap'
        page.screenshot(path=str(out / ('todo-actions-100-' + str(width) + '.png')))
        checks.append('100-item limit, visible-row selection, desktop layout and unwrapped control labels')
        snapshot['todos'] = [todo, ordinary, ready]
        todo['title'] = '检查设备回归报告与工作区更新，保留完整事项描述。' * 12
        goto('todos')
        page.get_by_role('group', name='事项状态').get_by_role('button', name=re.compile(r'^待处理（\d+）$'), exact=True).click()
        fits('long title'); shot('todo-actions-long-detail')
        title = row.locator('.todo-caption strong')
        summary = row.locator('.todo-summary')
        collapsed_height = title.bounding_box()['height']
        assert collapsed_height == 2 * title.evaluate('(el) => parseFloat(getComputedStyle(el).lineHeight)')
        summary.press('Enter')
        expect(row.locator('.todo-details')).to_have_attribute('open', '')
        assert title.bounding_box()['height'] > collapsed_height
        summary.press('Enter')
        expect(row.locator('.todo-details')).not_to_have_attribute('open', '')
        assert len({button.bounding_box()['y'] for button in filters.get_by_role('button').all()}) == 1
        page.get_by_role('button', name='全部', exact=True).click()
        row.locator('.todo-more > summary').focus()
        row.locator('.todo-more > summary').press('Enter')
        expect(row.get_by_role('button', name='暂停跟进')).to_be_visible()
        row.get_by_role('button', name='暂停跟进').press('Escape')
        expect(row.get_by_role('button', name='暂停跟进')).not_to_be_visible()
        row.get_by_role('button', name=re.compile('^(补充信息|回答澄清)$')).click()
        page.get_by_label('补充回答').fill('尚未提交的补充')
        page.keyboard.press('Escape')
        expect(page.get_by_role('dialog')).to_have_count(0)
        row.get_by_role('button', name=re.compile('^(补充信息|回答澄清)$')).click()
        expect(page.get_by_label('补充回答')).to_have_value('尚未提交的补充')
        todo['state'] = 'running'
        expect(page.get_by_role('button', name='提交补充')).to_be_disabled(timeout=10000)
        expect(page.get_by_role('dialog')).to_contain_text('事项状态已变化')
        page.keyboard.press('Escape')
        checks.append('keyboard menus/dialogs, draft retention and polling invalidation')
        todo.update(title='汇总设备接入回归结果', state='pending')
        goto('todos')
        page.get_by_role('group', name='事项状态').get_by_role('button', name=re.compile(r'^待处理（\d+）$'), exact=True).click()
        fits('final todo desktop'); shot('todo-actions-desktop')
        touch = browser.new_context(viewport=BROWSER_VIEWPORT, has_touch=True, color_scheme='dark')
        mobile = touch.new_page()
        mobile.goto(page.url)
        mobile.wait_for_load_state('networkidle')
        assert mobile.evaluate("matchMedia('(pointer: coarse)').matches")
        for control in [mobile.get_by_role('group', name='事项状态').get_by_role('button').first,
                        mobile.locator('.todo-row-actions button:visible').first,
                        mobile.get_by_label('更多操作', exact=True).first, mobile.get_by_label('按事项时间筛选')]:
            assert control.bounding_box()['height'] >= 36
        mobile.get_by_label('更多操作', exact=True).first.tap()
        expect(mobile.get_by_role('button', name='直接执行', exact=True)).to_be_visible()
        mobile.screenshot(path=str(out / 'todo-actions-touch.png'))
        touch.close()
        checks.append('28px desktop controls, 36px touch controls, one-row phone filters and expandable long titles')
        assert not errors, errors
        (out / 'todo-actions-results.json').write_text(json.dumps(checks, ensure_ascii=False, indent=2))
        print('PASS: ' + '; '.join(checks))
        browser.close()
        sys.exit(0)

    if args.auto_progress_only:
        snapshot = page.request.get(base + '/amr-test-work/api/state').json()
        snapshot['seenTodoIds'] = [todo['id'] for todo in snapshot['todos']]
        todo = next(t for t in snapshot['todos'] if t.get('controllerId'))
        project = next(p for p in snapshot['projects'] if not p.get('controller'))
        todo.update(projectMatches=[{'projectId': project['id'], 'score': .96, 'reason': '设备接入与重连属于该项目职责', 'messageIds': todo['messageIds']}],
                    questions=['请确认需要验证的设备型号'], acceptance=['重连测试通过'], needsClarification=True,
                    progression={'phase': 'waiting', 'inputKey': 'fixture', 'summary': '已定位重连接口，缺少设备型号', 'nextStep': '回答后继续项目调查', 'evidence': ['src/reconnect.ts:10']})
        page.route('**/amr-test-work/api/state', lambda route: route.fulfill(json=snapshot))
        received = []
        page.route('**/amr-test-work/api/controller/clarify', lambda route: (received.append(route.request.post_data_json), route.fulfill(json={'ok': True})))
        goto('todos')
        page.locator('.controller-turn > summary').click()
        expect(page.get_by_label('自动推进')).to_contain_text('96%')
        expect(page.get_by_label('自动推进')).to_contain_text('需要你回答')
        page.locator('.todo-card').filter(has=page.locator('.controller-turn')).get_by_role('button', name=re.compile('^(补充信息|回答澄清)$')).click()
        page.get_by_label('补充回答').fill('设备型号 A')
        page.get_by_role('button', name='提交补充').click()
        expect(page.get_by_role('dialog')).to_have_count(0)
        assert len(received) == 1 and received[0]['id'] == todo['id'] and received[0]['answer'] == '设备型号 A'
        assert received[0]['questions'] == todo['questions'] and received[0]['requestId']
        fits('auto progress desktop'); shot('auto-progress-desktop')
        handed = []
        def handoff(route):
            payload = route.request.post_data_json
            handed.append(payload)
            for item in snapshot['todos']:
                if item['id'] in payload['ids']:
                    item['autoAdvance'] = payload['enabled']
                    item['followupAction'] = item['action']
            route.fulfill(json={'ok': True})
        page.route('**/amr-test-work/api/todos/auto-progress', handoff)
        page.locator('.todo-card').filter(has=page.locator('.controller-turn')).get_by_role('button', name='智能跟进', exact=True).click()
        expect(page.locator('.controller-turn > summary')).to_contain_text('已交办')
        page.get_by_label('全选当前可处理事项').check()
        page.locator('.todo-batch-bar .todo-more > summary').click()
        page.locator('.todo-batch-bar').get_by_role('button', name='暂停跟进', exact=True).click()
        expect(page.locator('.controller-turn > summary')).to_contain_text('已暂停')
        page.get_by_label('全选当前可处理事项').check()
        page.get_by_role('button', name='批量处理', exact=True).click()
        page.get_by_role('button', name='确认跟进', exact=True).click()
        expect(page.locator('.controller-turn > summary')).to_contain_text('已交办')
        assert len(handed) == 3 and handed[0] == {'ids': [todo['id']], 'enabled': True}
        todo['sourceQuestions'] = ['请确认需要验证的设备型号']
        snapshot['replies'].append({'id': 'source-question', 'runId': todo.get('runId', 'fixture'), 'chatId': todo['chatId'], 'at': [todo['senderId']], 'text': '请确认设备型号', 'state': 'sent',
                                   'clarification': {'todoId': todo['id'], 'owner': 'fixture', 'contentKey': 'fixture', 'questions': todo['sourceQuestions']}})
        goto('todos')
        page.locator('.controller-turn > summary').click()
        expect(page.get_by_label('自动推进')).to_contain_text('已发送，等待回复')
        fits('source clarification and handoff'); shot('source-clarification-handoff')

        next(p for p in snapshot['projects'] if p.get('controller'))['controller']['enabled'] = True
        todo.update(state='tracking', projectId=project['id'], target=project['target'], questions=[], sourceQuestions=[], needsClarification=False,
                    deploymentNotice={'messageId':todo['messageIds'][0], 'quote':'生产部署后通知我'},
                    pullRequest={'url': 'https://example.test/project/-/merge_requests/42', 'branch': 'codex/work-fixture', 'targetBranch': 'develop', 'commit': 'abc123'},
                    progression={'phase': 'verified', 'inputKey': 'fixture', 'summary': '本地实现与验证通过', 'nextStep': 'MR 待审查'})
        todo.pop('requestTracking', None)
        goto('todos')
        expect(page.locator('.todo-card').filter(has=page.locator('.controller-turn'))).to_contain_text('MR 状态待核对')
        todo['requestTracking'] = dict(todo['pullRequest'], state='open', deployments=[], changeSummary='本地验证通过，等待本人审查')
        goto('todos')
        expect(page.locator('.todo-card').filter(has=page.locator('.controller-turn'))).to_contain_text('待审查')
        page.locator('.controller-turn > summary').click()
        expect(page.get_by_role('link', name='查看 MR', exact=True)).to_have_attribute('href', todo['pullRequest']['url'])
        expect(page.get_by_label('代码交付')).to_contain_text('待审查')
        expect(page.get_by_label('自动推进')).not_to_contain_text('已验证完成')
        expect(page.get_by_label('代码交付')).to_contain_text('codex/work-fixture → develop')
        notice = page.locator('details').filter(has=page.locator('summary', has_text='上线通知 · 等待部署证据')).last
        notice.locator('summary').click()
        expect(notice.get_by_text('生产部署后通知我')).to_be_visible()
        expect(page.get_by_role('button',name='直接执行',exact=True)).to_have_count(0)
        fits('linked pull request'); shot('linked-pull-request')

        todo['pullRequest']['url'] = 'https://github.com/team/project/pull/42'
        todo['requestTracking']['url'] = todo['pullRequest']['url']
        goto('todos')
        page.locator('.controller-turn > summary').click()
        expect(page.get_by_role('link', name='查看 PR', exact=True)).to_be_visible()
        page.locator('.todo-card').filter(has=page.locator('.controller-turn')).get_by_role('button',name='确认合入',exact=True).click()
        dialog = page.get_by_role('dialog',name='确认合入')
        expect(dialog.get_by_role('link',name='查看 PR',exact=True)).to_be_visible()
        expect(dialog).to_contain_text('摘自当前 PR 的标题与描述')
        dialog.get_by_role('button',name='取消',exact=True).click()

        todo['pullRequest']['url'] = 'https://example.test/project/-/merge_requests/42'
        todo['requestTracking']['url'] = todo['pullRequest']['url']
        todo['requestTracking'].update(state='merged', mergeCommit='b'*40)
        todo['mergeVerification'] = dict(projectId=todo['projectId'], url=todo['pullRequest']['url'], targetBranch='develop',
                                         commit='b'*40, startedAt=1, attempts=1, state='queued', checks=[])
        for state, label in [('queued','待合入验证'), ('running','合入验证中'), ('failed','合入验证未通过')]:
            todo['mergeVerification']['state'] = state
            goto('todos')
            page.get_by_role('button',name='全部',exact=True).click()
            card = page.locator('.todo-card').filter(has=page.locator('.controller-turn'))
            expect(card.locator('summary').first).to_contain_text(label)
            page.locator('.controller-turn > summary').click()
            expect(page.get_by_label('代码交付')).to_contain_text(label)
            expect(page.get_by_label('自动推进')).not_to_contain_text('已验证完成')
            fits('merge stage ' + state); shot('merge-stage-' + state)
            if state == 'queued':
                page.emulate_media(color_scheme='dark')
                shot('merge-stage-queued-dark')
                page.emulate_media(color_scheme='light')
                fits('merge stage'); shot('merge-stage-detail')
        todo.pop('mergeVerification')
        todo['requestTracking'].update(state='open')
        todo['requestTracking'].pop('mergeCommit')
        todo['deploymentNotice']['replyId'] = 'deployment-notice'
        snapshot['replies'].append({'id':'deployment-notice','runId':'deployment-notice','chatId':todo['chatId'],'at':[todo['senderId']],'text':'生产已部署','state':'unknown'})
        goto('todos')
        page.locator('.controller-turn > summary').click()
        expect(page.get_by_label('自动推进')).to_contain_text('上线通知 · 发送结果待核对')
        fits('deployment notice receipt'); shot('deployment-notice-unknown')

        goto('controller')
        expect(page.get_by_label('高匹配度自动推进')).to_have_count(0)
        expect(page.get_by_text('不需要配置匹配阈值或发信规则', exact=False)).to_be_visible()
        fits('auto progress settings'); shot('auto-progress-settings')
        project['profile'] = {'summary': 'README.md: 负责设备接入测试', 'sources': ['README.md'], 'fingerprint': 'fixture', 'updatedAt': int(time.time()*1000), 'available': True,
                              'understanding': {'summary': '设备接入与回归验证', 'responsibilities': ['设备重连验证'], 'keywords': ['设备']}}
        removed = []
        page.route('**/amr-test-work/api/projects/remove', lambda route: (removed.append(route.request.post_data_json), route.fulfill(json={'ok': True})))
        goto('project-settings&project=' + project['id'])
        page.get_by_role('navigation', name='项目设置分类').get_by_role('button', name='项目记忆').click()
        expect(page.get_by_text('设备接入与回归验证', exact=True)).to_be_visible()
        page.get_by_role('button', name='移除项目', exact=True).click()
        fits('project memory lifecycle'); shot('project-memory-lifecycle')
        page.get_by_role('button', name='确认移除项目', exact=True).click()
        assert removed == [{'id': project['id']}]

        assert not errors, errors
        print('PASS: match explanation, questions, clarification submission, execution settings, console and layout')
        browser.close()
        sys.exit(0)

    if args.todo_age_only:
        snapshot = page.request.get(base + '/amr-test-work/api/state').json()
        now = 1793750400000
        day = 86400000
        page.add_init_script(f'Date.now = () => {now}')
        ordinary = next(t for t in snapshot['todos'] if not t.get('controllerId'))
        controller = next(t for t in snapshot['todos'] if t.get('controllerId'))
        source = snapshot['messages'][-1]
        # Deliberately scramble insertion/creation order. Test exact rolling boundaries.
        ages = [('old', 15), ('week', 7), ('unknown', None), ('new', 1),
                ('fortnight', 14), ('three', 3), ('past-week', 7+1/day), ('past-three', 3+1/day)]
        snapshot['todos'] = []
        snapshot['messages'] = []
        for i, (name, days) in enumerate(ages):
            template = controller if i % 2 else ordinary
            snapshot['todos'].append(dict(template, id=name, title=name, chatId='qa',
                messageIds=[name], createdAt=now+i*day))
            if days is not None:
                snapshot['messages'].append(dict(source, id=name, chatId='qa', time=now-days*day))
        snapshot['seenTodoIds'] = [t['id'] for t in snapshot['todos']]
        page.route('**/amr-test-work/api/state', lambda route: route.fulfill(json=snapshot))
        goto('todos')
        titles = page.locator('.todo-caption strong')
        expect(titles).to_have_text(['new', 'three', 'past-three', 'week', 'past-week', 'fortnight', 'old', 'unknown'])
        expect(page.locator('.todo-time-old')).to_have_count(3)
        # Resolve the active theme's danger token for both ordinary and controller rows.
        danger = page.evaluate("""() => {
          const swatch = document.createElement('span');
          swatch.style.color = 'var(--danger)';
          document.body.append(swatch);
          const color = getComputedStyle(swatch).color;
          swatch.remove();
          return color;
        }""")
        for timestamp in page.locator('.todo-time-old').all():
            expect(timestamp).to_have_css('color', danger)
        expect(page.locator('.todo-card').filter(has_text='past-week').locator('time')).to_contain_text('超过一周')
        fits('todo age desktop'); shot('todo-age-desktop')
        page.get_by_label('选择待办 new', exact=True).check()
        selector = page.get_by_label('按事项时间筛选')
        for value, expected in [('recent', ['new', 'three']), ('week', ['past-three', 'week']),
                                ('fortnight', ['past-week', 'fortnight']), ('older', ['old']), ('unknown', ['unknown'])]:
            selector.select_option(value)
            expect(titles).to_have_text(expected)
            expect(page.get_by_role('button', name='批量处理', exact=True)).to_have_count(0)
        selector.select_option('fortnight')
        page.get_by_label('全选当前可处理事项').check()
        expect(page.locator('.todo-card > input:checked')).to_have_count(2)
        page.get_by_role('button', name=re.compile(r'^执行中（\d+）$'), exact=True).click()
        expect(page.get_by_text('暂无符合条件的待办事项', exact=True)).to_be_visible()
        page.get_by_role('button', name=re.compile(r'^待处理（\d+）$'), exact=True).click()
        expect(titles).to_have_text(['past-week', 'fortnight'])
        page.get_by_role('button', name=re.compile(r'^执行中（\d+）$'), exact=True).click()
        expect(page.get_by_role('group', name='批量操作')).to_have_count(0)
        page.get_by_role('button', name='查看全部事项', exact=True).press('Enter')
        expect(page.get_by_role('button', name='全部', exact=True)).to_be_focused()
        expect(selector).to_have_value('all')
        expect(page.get_by_role('button', name='全部', exact=True)).to_have_attribute('aria-pressed', 'true')
        expect(titles).to_have_count(8)
        fits('todo age'); shot('todo-age-detail')
        expect(selector).to_be_visible()
        assert not errors, errors
        print('PASS: source-time descending order, unknown last, red age, exact 3/7/14-day boundaries, combined filters, selection reset, desktop')
        browser.close()
        sys.exit(0)

    if args.todo_time_only:
        snapshot = page.request.get(base + '/amr-test-work/api/state').json()
        snapshot['seenTodoIds'] = [todo['id'] for todo in snapshot['todos']]
        original = 1790985600000  # 2026-10-03T00:00:00Z, deliberately older than intake window
        later = original + 86400000
        source = dict(snapshot['messages'][-1], id='time-origin', chatId='qa', time=original)
        update = dict(source, id='time-update', time=later)
        snapshot['messages'] = [update, dict(source, id='unrelated', time=original-86400000), source]
        for todo in snapshot['todos']:
            todo.update(chatId='qa', messageIds=['time-update', 'time-origin'], createdAt=later+86400000)
        page.route('**/amr-test-work/api/state', lambda route: route.fulfill(json=snapshot))
        goto('todos')
        summaries = page.locator('.todo-summary')
        expect(summaries).to_have_count(2)
        assert page.locator('.controller-turn').count() == 1
        assert page.locator('.todo-details').count() == 2
        for summary in summaries.all():
            expect(summary.locator('time')).to_have_attribute('datetime', '2026-10-03T00:00:00.000Z')
            expect(summary).to_contain_text('事项时间')
            expect(summary).not_to_contain_text('创建于')
        fits('source timestamps desktop'); shot('todo-source-time-desktop')
        # Later evidence and a changed bookkeeping time must not move the origin.
        snapshot['messages'].append(dict(source, id='time-new', time=later+1000))
        for todo in snapshot['todos']:
            todo['messageIds'].append('time-new')
            todo['createdAt'] += 86400000
        goto('todos')
        for summary in summaries.all():
            expect(summary.locator('time')).to_have_attribute('datetime', '2026-10-03T00:00:00.000Z')
        # Missing, invalid and wrong-conversation evidence must not use creation time.
        snapshot['messages'] = [dict(source, time=0), dict(update, time=-1),
                                dict(source, id='time-new', chatId='other')]
        goto('todos')
        expect(summaries.locator('time')).to_have_count(0)
        for summary in summaries.all():
            expect(summary).to_contain_text('来源时间未知')
        fits('unknown source timestamps'); shot('todo-source-time-unknown-detail')
        snapshot['messages'] = []
        goto('todos')
        expect(summaries.locator('time')).to_have_count(0)
        for summary in summaries.all():
            expect(summary).to_contain_text('来源时间未知')
        assert not errors, errors
        print('PASS: ordinary/controller source time, oldest evidence, later updates, legacy missing/invalid evidence, console and layout')
        browser.close()
        sys.exit(0)

    if args.mentions_only:
        goto('messages')
        page.get_by_role('button', name='@我/所有人', exact=True).click()
        expect(page.locator('.inbox-item').filter(has_text='问题排查讨论组')).to_have_count(1)
        expect(page.locator('.inbox-item')).to_have_count(2)
        page.locator('.inbox-item').filter(has_text='问题排查讨论组').click()
        expect(page.locator('.message .mention-label')).to_have_text('@ 所有人')
        expect(page.locator('.message-history')).to_contain_text('请关注本轮回归通知')
        fits('personal and broadcast mentions')
        shot('broadcast-mention-desktop')
        page.get_by_placeholder('搜索相关消息').fill('无匹配的一周窗口检查')
        expect(page.get_by_text('近一周群内 @ 我、@ 所有人与收到的私聊', exact=True)).to_be_visible()
        shot('weekly-mention-empty-desktop')
        assert not errors, errors
        print('PASS: personal mention filter, broadcast inclusion, rendering, console')
        browser.close()
        sys.exit(0)

    def todo_alignment(label):
        for card in page.locator('.todo-card').all():
            checkbox = card.locator(':scope > input').bounding_box()
            title = card.locator('.todo-caption strong')
            box = title.bounding_box()
            line_height = title.evaluate('(el) => parseFloat(getComputedStyle(el).lineHeight)')
            delta = abs(checkbox['y'] + checkbox['height'] / 2 - box['y'] - line_height / 2)
            assert delta <= 1, (label, delta, checkbox, box)
        checks.append(label + ': checkbox aligned with first title line')

    def message_alignment():
        expect(page.locator('.message.own')).to_have_count(2)
        incoming = page.locator('.message:not(.own) .message-avatar').first.bounding_box()
        history = page.locator('.message-history').bounding_box()
        for message in page.locator('.message.own').all():
            avatar = message.locator('.message-avatar').bounding_box()
            bubble = message.locator(':scope > div > p, .attachment-card').bounding_box()
            assert avatar['x'] > history['x'] + history['width'] / 2, (history, avatar)
            assert bubble['x'] + bubble['width'] <= avatar['x'], (bubble, avatar)
            assert incoming['x'] < bubble['x'], (incoming, bubble)
        checks.append('own text and attachment aligned right; incoming avatar left')

    if args.platform_relay_only:
        posted = []
        association_complete = False
        manual_associations = []
        def platforms(route):
            data = route.fetch().json()
            memory = next(p for p in data['platforms'] if p['id'] == 'memory')
            memory.update(connected=association_complete, connecting=not association_complete)
            route.fulfill(json=data)
        page.route('**/amr-test-work/api/platforms', platforms)
        def manual_association(route):
            manual_associations.append(route.request.post_data_json)
            route.fulfill(json={'connected': True})
        page.route('**/amr-test-work/api/memory/connect', manual_association)
        def connected(route):
            posted.append(route.request.post_data_json)
            route.fulfill(json={'projects': [], 'agents': []})
        page.route('**/amr-test-work/api/cloud/connect', connected)
        goto('settings')
        page.get_by_role('button', name='更新 OA 密码', exact=True).click()
        expect(page.get_by_role('heading', name='OA 登录', exact=True)).to_be_visible()
        expect(page.get_by_text('OA 密码由 DSH 原生凭据服务保存', exact=False)).to_be_visible()
        expect(page.get_by_label('OA 密码', exact=True)).to_have_attribute('type', 'password')
        shot('oa-owned-keychain-login'); fits('1920 OA password update')
        goto('settings')
        expect(page.get_by_role('heading', name='云端测试平台', exact=True)).to_have_count(0)
        expect(page.get_by_role('article', name='智能测试工作台', exact=True)).to_have_count(1)
        account_box = page.locator('.account-settings-section').bounding_box()
        platform_box = page.locator('.platform-connections').bounding_box()
        assert platform_box['y'] - (account_box['y'] + account_box['height']) >= 28
        cards = page.locator('.platform-connection-card')
        assert cards.count() == 2
        memory_card = page.get_by_role('article', name='记忆中心', exact=True)
        expect(memory_card.get_by_role('status')).to_have_text('正在关联…')
        expect(memory_card.get_by_role('button', name='正在关联…')).to_be_disabled()
        association_complete = True
        expect(memory_card.get_by_role('status')).to_have_text('已连接', timeout=10000)
        assert not manual_associations, 'settings required a manual association'
        shot('platform-auto-association'); fits('1920 automatic OA association')
        left, right = cards.nth(0).bounding_box(), cards.nth(1).bounding_box()
        assert right['x'] - (left['x'] + left['width']) >= 18
        page.get_by_text('管理连接', exact=True).click()
        field = page.get_by_label('DSH 专用凭证')
        expect(field).to_have_attribute('type', 'password')
        field.fill('hkplug_fixture-only')
        page.get_by_role('button', name='使用凭证连接平台').click()
        expect(field).to_have_value('')
        assert posted[0]['auth'] == 'bearer'
        assert posted[0]['token'] == 'hkplug_fixture-only'
        shot('platform-plugin-credential'); fits('1920 plugin credential')
        def logged_out(route):
            data = route.fetch().json()
            data['account'] = None
            data['botAuthenticated'] = False
            route.fulfill(json=data)
        page.route('**/amr-test-work/api/state', logged_out)
        logins = []
        def login(route):
            logins.append(route.request.post_data_json)
            route.fulfill(json={'ok': True})
        page.route('**/amr-test-work/api/login', login)
        goto('settings')
        page.get_by_text('使用 DSH 专用凭证连接平台', exact=True).click()
        page.get_by_label('OA 用户名').fill('fixture')
        page.get_by_label('OA 密码').fill('fixture-password')
        page.get_by_label('DSH 专用凭证', exact=True).fill('hkplug_fixture-only')
        page.get_by_role('button', name='登录', exact=True).click()
        expect(page.get_by_label('DSH 专用凭证', exact=True)).to_have_value('')
        assert logins[0]['dshCredential'] == 'hkplug_fixture-only'
        assert logins[0]['cloudBase'].startswith('http://')
        shot('platform-credential-first-login'); fits('1920 first login credential')
        assert not errors, errors
        browser.close()
        print('PASS automatic OA association status, direct bearer connection and cleared secret')
        sys.exit(0)

    if args.controller_context_only:
        pointer = 'controller-session'
        def context_fixture(route):
            response = route.fetch(headers={key: value for key, value in route.request.headers.items()
                                            if key.lower() not in ('if-none-match', 'x-hikwork-delta')})
            value = response.json()
            value['controllerHistoryCount'] = 2
            project = next(p for p in value['projects'] if p.get('controller'))
            project['chatSessionId'] = pointer
            if isinstance(project.get('controller'), dict):
                project['controller']['memories'] = [
                    {'id':'old','fact':'每天提醒','messageIds':['native:1'],'status':'superseded','replacedBy':'new'},
                    {'id':'new','fact':'只在周五提醒','messageIds':['native:2'],'status':'active'}]
                project['controller']['context'] = {
                    'sessions':[{'id':'old-session','startedAt':1,'archivedAt':2},{'id':pointer,'startedAt':3}],
                    'checkpoint':{'id':'checkpoint','summary':'目标：重连测试。待确认设备编号；尚未执行。','sourceIds':['old-session:1','old-session:2'],'createdAt':3,'archive':'fixture','digest':'fixture'}}
            route.fulfill(response=response, json=value)
        page.route('**/api/state', context_fixture)
        page.route('**/api/navigation', context_fixture)
        def segments_fixture(route):
            response = route.fetch()
            value = response.json()
            value.update(total=2, sessions=[{'id': pointer, 'startedAt': 3, 'ordinal': 2},
                                           {'id': 'old-session', 'startedAt': 1, 'archivedAt': 2, 'ordinal': 1}], nextBefore=None)
            route.fulfill(response=response, json=value)
        page.route('**/api/controller/segments', segments_fixture)
        goto('controller')
        page.get_by_role('navigation', name='主控配置分类').get_by_role('button', name='通用设置', exact=True).click()
        page.get_by_text('已记住的习惯（1）', exact=True).click()
        page.get_by_text('记忆变更与来源', exact=True).click()
        expect(page.locator('.controller-page')).to_contain_text('已替代')
        expect(page.locator('.controller-page')).to_contain_text('native:2')
        page.get_by_text('历史会话与交接', exact=True).click()
        expect(page.get_by_role('button', name='历史会话 1', exact=True)).to_be_visible()
        expect(page.locator('blockquote')).to_contain_text('尚未执行')
        fits('1920 context history'); shot('controller-context-desktop')
        fits('context history'); shot('controller-context-detail')
        page.goto(base + '/shell'); page.wait_for_load_state('networkidle')
        page.locator('.amr-controller').click()
        expect(page.locator('main')).to_contain_text('controller-session')
        pointer = 'controller-next'
        expect(page.locator('main')).to_contain_text('controller-next', timeout=15000)
        checks.append('active native conversation follows the durable rotation pointer')
        # A selected business conversation must not be replaced by a controller rotation.
        page.get_by_role("button", name="设备接入回归", exact=True).click()
        page.get_by_role("button", name="已有执行对话", exact=True).click()
        expect(page.locator('main')).to_contain_text('worker-session')
        pointer = 'controller-third'
        with page.expect_response('**/api/navigation', timeout=15000):
            pass
        expect(page.locator('main')).to_contain_text('worker-session')
        checks.append('rotation preserves unrelated selected conversation')
        shot('controller-context-native')
        assert not errors, errors
        (out / 'context-results.json').write_text(json.dumps({'checks':checks,'pageErrors':errors},ensure_ascii=False,indent=2))
        print(json.dumps({'passed':len(checks),'pageErrors':errors},ensure_ascii=False))
        browser.close()
        sys.exit(0)

    if args.sidebar_init_only:
        def controller_navigation(route):
            response = route.fetch()
            value = response.json()
            next(project for project in value['projects'] if project.get('controller'))['chatSessionId'] = 'controller-session'
            route.fulfill(response=response, json=value)
        page.route('**/amr-test-work/api/navigation', controller_navigation)
        for restart in range(3):
            page.goto(base + '/shell'); page.wait_for_load_state('networkidle')
            navigation = page.get_by_role('navigation', name='工作导航')
            expect(page.get_by_role('tab', name='Work', exact=True)).to_have_attribute('aria-selected', 'true')
            expect(page.locator('iframe')).to_have_attribute('src', re.compile('view=todos(?:&|$)'))
            expect(navigation.get_by_role('button', name='消息', exact=True)).to_be_visible()
            expect(navigation.get_by_role('button', name='待办事项', exact=True)).to_be_visible()
            expect(navigation.get_by_role('button', name='插件', exact=True)).to_have_count(0)
            for _ in range(3):
                page.get_by_role('tab', name='DSH', exact=True).click()
                expect(navigation.get_by_role('button', name='插件', exact=True)).to_be_visible()
                page.get_by_role('tab', name='Work', exact=True).click()
                expect(page.locator('iframe')).to_have_attribute('src', re.compile('view=todos(?:&|$)'))
                expect(navigation.get_by_role('button', name='消息', exact=True)).to_be_visible()
                expect(navigation.get_by_role('button', name='待办事项', exact=True)).to_be_visible()
            page.get_by_role('button', name='消息', exact=True).click()
            page.frame_locator('iframe').locator('.work-overview').wait_for()
            checks.append('cold mount %s: cached sidebar takes over without collapse; 3 mode round trips and message navigation pass' % restart)
        for label in ['消息', '待办事项', '记忆中心']:
            icon = navigation.get_by_role('button', name=label, exact=True).locator('svg')
            expect(icon).to_be_visible()
            expect(icon).to_have_attribute('data-amr-navigation-icon', {'消息':'messages','待办事项':'todos','记忆中心':'memory'}[label])
            assert icon.bounding_box()['width'] == 16
            expect(icon).to_have_attribute('aria-hidden', 'true')
        controller = page.locator('.amr-controller')
        expect(controller.locator('svg')).to_be_visible()
        expect(controller).to_have_accessible_name('主控 Agent')
        folder = page.locator('.amr-project-folder').first
        project_name = page.locator('.amr-project-name').first
        assert abs(controller.locator('svg').bounding_box()['x'] - folder.bounding_box()['x']) < 1
        assert abs(controller.locator('span').bounding_box()['x'] - project_name.bounding_box()['x']) < 1
        assert controller.bounding_box()['height'] == 34
        shot('sidebar-icons')
        navigation.get_by_role('button', name='更多', exact=True).click()
        for item in page.get_by_role('menuitem').all():
            expect(item.locator('svg')).to_be_visible()
        assert page.get_by_role('menuitem').count() == 7
        shot('sidebar-icons-more')
        page.get_by_role('menuitem', name='主控配置', exact=True).click()
        expect(page.frame_locator('iframe').get_by_role('main', name='主控配置', exact=True)).to_be_visible()
        controller.click()
        expect(page.locator('main')).to_contain_text('controller-session')
        checks.append('native icon slots and More icons render; controller icon aligns with folders and opens native chat')
        page.request.post(base + '/amr-test-work/api/fixture/add-todo', data={})
        badge = page.locator('.amr-todo-badge')
        expect(badge).to_be_visible(timeout=10000)
        expect(navigation.get_by_role('button', name='待办事项', exact=True).locator('svg')).to_be_visible()
        page.get_by_role('button', name='收起或展开侧栏').click()
        for label in ['消息', '待办事项', '记忆中心']:
            icon = navigation.get_by_role('button', name=label, exact=True).locator('svg')
            expect(icon).to_be_visible()
            expect(icon).to_have_attribute('data-amr-navigation-icon', {'消息':'messages','待办事项':'todos','记忆中心':'memory'}[label])
            assert icon.bounding_box()['width'] == 18
        expect(badge).to_be_visible()
        shot('sidebar-icons-collapsed')
        page.get_by_role('button', name='收起或展开侧栏').click()
        checks.append('expanded and collapsed menus preserve icons with unseen todo badge')
        fits('1920 sidebar icons')
        shot('sidebar-initialization')
        assert not errors, errors
        (out / 'sidebar-results.json').write_text(json.dumps({'checks':checks,'pageErrors':errors},ensure_ascii=False,indent=2))
        print(json.dumps({'passed':len(checks),'pageErrors':errors}, ensure_ascii=False))
        browser.close()
        sys.exit(0)

    if args.controller_images_only:
        readings = [
            ('read', '主控已读取图片', '截图显示 E42：重连超时 5000 ms'),
            ('download_failed', '主控读图：下载失败', '图片已过期，无法下载'),
            ('recognition_failed', '主控读图：识别失败', '截图模糊，无法辨认错误码'),
            ('deferred', '主控尚未读取图片', '本轮图片读取额度已用完，尚未读取'),
        ]
        images = [{
            'id': 'vision-' + kind, 'chatId': 'qa', 'seq': 43 + i,
            'senderId': 'test-user', 'senderName': '测试用户', 'text': '',
            'time': int(time.time() * 1000) + i, 'own': False,
            'attachment': {'key': 'im:vision-' + kind, 'source': 'im', 'kind': 'image',
                'name': '故障截图.png', 'fileId': kind, 'size': 2048,
                'reading': {'state': kind, 'detail': detail, 'attemptedAt': int(time.time()*1000)}},
        } for i, (kind, label, detail) in enumerate(readings)]

        def with_readings(route):
            response = route.fetch()
            data = response.json()
            if isinstance(data, dict):
                data['messages'].extend(images)
            else:
                # Upstream history has no local analysis; the card must join by attachment key.
                data.extend([{**m, 'attachment': {k:v for k,v in m['attachment'].items() if k != 'reading'}} for m in images])
            route.fulfill(response=response, json=data)

        page.route('**/api/state', with_readings)
        page.route('**/api/history', with_readings)
        goto('messages')
        expect(page.locator('.image-reading')).to_have_count(4)
        for kind, label, detail in readings:
            panel = page.locator('.image-reading').filter(has_text=label)
            panel.locator('summary').click()
            expect(panel).to_contain_text(detail)
            if kind.endswith('failed'):
                expect(panel).to_have_class('image-reading inline-error')
                expect(panel).to_contain_text('5 分钟后')
        fits('controller image readings desktop'); shot('controller-images-desktop')
        fits('controller image readings'); shot('controller-images-detail')
        assert not errors, errors
        print(json.dumps({'result': 'PASS', 'checks': checks + ['four per-image statuses and details', 'fresh history joins persisted readings', 'no browser errors']}, ensure_ascii=False))
        browser.close()
        sys.exit(0)

    if args.composer_only:
        if not args.expect_send_failure:
            from composer_queue_browser import verify_composer_queue
            verify_composer_queue(page, goto, shot, checks)
        goto('messages')
        page.get_by_role('button', name=re.compile('全部会话')).click()
        page.locator('.chat-choice').filter(has_text='文件传输助手').click()
        field = page.get_by_role('textbox', name='消息内容', exact=True)
        expect(field).to_be_visible()
        image = base64.b64encode(Path('assets/bot-avatars/2.png').read_bytes()).decode()
        page.evaluate("""async data => {
          const blob = await (await fetch('data:image/png;base64,' + data)).blob();
          await navigator.clipboard.write([new ClipboardItem({'image/png': blob})]);
        }""", image)
        field.focus()
        field.press('ControlOrMeta+V')
        preview = page.get_by_alt_text('待发送图片预览')
        expect(preview).to_be_visible()
        assert preview.evaluate('(img) => img.complete && img.naturalWidth > 0')
        expect(page.get_by_text('将作为图片发送', exact=True)).to_be_visible()
        box = page.locator('.message-composer').bounding_box()
        assert box['y'] + box['height'] <= 1080, box
        fits('image composer'); shot('image-composer-preview')
        send = page.locator('.message-composer').get_by_role('button', name='发送', exact=True)
        with page.expect_request('**/messages/send-file?*') as sent:
            send.click()
        assert 'kind=image' in sent.value.url
        if args.expect_send_failure:
            expect(page.locator('.composer-status')).to_contain_text('发送未确认')
            expect(preview).to_be_visible()
            expect(send).to_be_disabled()
            shot('image-composer-uncertain')
        else:
            expect(preview).to_have_count(0)
            card = page.locator('.message.own .attachment-card.image').filter(has_text='image.png')
            expect(card).to_have_count(1)
            thumb = card.get_by_role('button', name=re.compile('查看原图'))
            expect(thumb.locator('img')).to_be_visible()
            thumb.focus()
            thumb.press('Enter')
            dialog = page.get_by_role('dialog')
            expect(dialog.locator('img')).to_be_visible()
            assert dialog.locator('img').evaluate('img => img.complete && img.naturalWidth > 0 && img.src') == thumb.locator('img').get_attribute('src')
            shot('sent-image-preview')
            page.keyboard.press('Escape')
            expect(dialog).to_have_count(0)
            expect(thumb).to_be_focused()
            card.get_by_role('button', name='下载', exact=True).wait_for()
            checks.append('sent image opens from history without saving a file and returns keyboard focus on close')
            # Picking a normal file must keep file semantics.
            with page.expect_file_chooser() as chooser:
                page.get_by_role('button', name='添加文件副本').click()
            chooser.value.set_files({'name': 'notes.txt', 'mimeType': 'text/plain', 'buffer': b'fixture document'})
            expect(preview).to_have_count(0)
            with page.expect_request('**/messages/send-file?*') as sent_file:
                send.click()
            assert 'kind=file' in sent_file.value.url
            expect(page.locator('.composer-attachment')).to_have_count(0)
            expect(page.locator('.message.own .attachment-card.file').filter(has_text='notes.txt')).to_be_visible()
            checks.append('file helper shows the pasted clipboard image and the selected file as separate message types')
            # Dropping a PNG uses the same image path and remove releases its preview.
            field.evaluate("""(field, data) => {
              const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
              const dt = new DataTransfer();
              dt.items.add(new File([bytes], 'drop.png', {type:'image/png'}));
              field.closest('form').dispatchEvent(new DragEvent('drop', {bubbles:true, dataTransfer:dt}));
            }""", image)
            expect(preview).to_be_visible()
            page.get_by_role('button', name='移除附件', exact=True).click()
            expect(preview).to_have_count(0)
            shot('image-composer-sent')
        assert not errors, errors
        print(json.dumps({'result': 'PASS', 'failure_mode': args.expect_send_failure, 'checks': checks + ['clipboard PNG preview and native image request', 'no browser errors']}, ensure_ascii=False))
        browser.close()
        sys.exit(0)

    goto('controller')
    page.get_by_role('button', name='通道设置', exact=True).click()
    expect(page.locator('.project-preferences .settings-card')).to_have_count(0)
    expect(page.get_by_role('heading', name='HikBot 通道')).to_be_visible()
    expect(page.get_by_role('button', name='同步列表')).to_be_visible()
    fits('1920 controller channel settings'); shot('controller-channel-settings')
    expect(page.locator('.shell.embedded > .activity')).not_to_be_visible()
    checks.append('controller channel settings open directly in a single column')

    goto('todos')
    details = page.locator('.todo-list > .todo-card > details')
    expect(details).to_have_count(2)
    for i in range(2):
        assert details.nth(i).get_attribute('open') is None
        expect(details.nth(i).locator('summary time')).to_contain_text('事项时间')
    shot('todos-collapsed-desktop')
    todo_alignment('collapsed todos')
    rows = [card.bounding_box() for card in page.locator('.todo-card').all()]
    assert all(row['height'] <= 125 and row['width'] <= 1120 for row in rows), rows
    assert rows[1]['y'] - rows[0]['y'] - rows[0]['height'] <= 6, rows
    checks.append('compact desktop todos: rows <= 125px with visible readiness, gap <= 6px, width <= 1120px')
    for i in range(2):
        details.nth(i).locator(':scope > summary').click()
        expect(details.nth(i)).to_have_attribute('open', '')
    # Nested details retain their open state when the parent is collapsed.
    page.locator('.todo-guidance > summary').first.click()
    page.locator('.controller-turn > summary').click()
    shot('todos-nested-collapsed-desktop')
    todo_alignment('collapsed parent with open nested guidance')
    page.locator('.controller-turn > summary').click()
    todo_alignment('expanded todos')
    page.wait_for_timeout(3200)  # One production polling interval must preserve expansion.
    for i in range(2):
        expect(details.nth(i)).to_have_attribute('open', '')
    page.get_by_role('button', name='关联项目', exact=True).click()
    page.get_by_role('button', name='关联并跟进', exact=True).click()
    expect(page.locator('.controller-turn > summary')).to_contain_text('设备接入回归')
    expect(page.locator('.controller-turn > summary')).to_contain_text('已交办')
    state = page.request.get(base + '/amr-test-work/api/state').json()
    assert len(state['runs']) == 0
    checks.append('both todo types collapsed, source time visible, expansion survives polling, association does not execute')
    shot('todos-expanded-desktop')

    # State overrides need a complete snapshot even when the UI polls with an ETag.
    def fetch_snapshot(route):
        return route.fetch(headers={**route.request.headers, 'if-none-match': ''})

    def long_todos(route):
        response = fetch_snapshot(route)
        data = response.json()
        for todo in data['todos']:
            todo['title'] = '核对设备回归报告中出现的长标题与工作区文件更新情况，保留完整事项描述和处理结果。' * 3
        route.fulfill(response=response, json=data)

    page.route('**/api/state', long_todos)
    goto('todos')
    todo_alignment(str(width) + ' long titles')
    fits(str(width) + ' long titles'); shot('todos-long-' + str(width))
    checkbox = page.locator('.todo-card > input').first
    checkbox.focus(); checkbox.press('Space')
    expect(checkbox).to_be_checked()
    summary = page.locator('.todo-card > details > summary').first
    summary.focus(); summary.press('Enter')
    expect(page.locator('.todo-card > details').first).to_have_attribute('open', '')
    todo_alignment(str(width) + ' expanded long titles')
    checks.append('long titles wrap fully; keyboard selection and expansion work on desktop')
    page.unroute('**/api/state', long_todos)
    goto('messages')
    expect(page.locator('.work-metrics > div')).to_have_count(6)
    expect(page.locator('.work-stages > li')).to_have_count(5)
    expect(page.locator('.message-composer textarea')).to_be_visible()
    message_alignment()
    shot('messages-desktop'); fits('1920 messages')
    composer = page.locator('.message-composer').bounding_box()
    assert composer['y'] + composer['height'] <= 1080, composer
    checks.append('composer remains in desktop viewport')
    page.get_by_role('button', name='@我/所有人', exact=True).click()
    expect(page.locator('.inbox-item').filter(has_text='问题排查讨论组')).to_have_count(1)
    expect(page.locator('.inbox-item')).to_have_count(2)
    shot('broadcast-mention-desktop')
    checks.append('mention filter includes broadcast-only groups')
    for view in ['messages', 'controller', 'todos', 'runs', 'projects', 'calendar', 'documents', 'bots', 'settings']:
        goto(view)
        if view == 'messages':
            message_alignment()
        if view == 'todos':
            todo_alignment(str(width) + ' todos')
        fits(str(width) + ' ' + view)
        if view in ['messages', 'todos', 'controller']:
            shot(view + '-' + str(width))
    goto('controller')
    page.get_by_role('button', name='通道设置', exact=True).click()
    fits(str(width) + ' channel cards'); shot('channel-cards-' + str(width))

    def backlog(route):
        response = fetch_snapshot(route)
        value = response.json()
        template = value['todos'][0]
        value['todos'] = [
            {**template, 'id': f'backlog-owner-{i}', 'state': 'pending',
             'autoAdvance': True, 'feedbackOnly': False, 'answers': [],
             'review': {'checkedAt': 1, 'ownerAttention': {'action': '请核对结果'}}}
            for i in range(3)
        ]
        value['syncStatus'] = 'error'
        value['workProgress'].update(totalMessages=240000, syncAdded=1280, processingMessages=40, waitingMessages=12120, failedTodos=3)
        route.fulfill(response=response, json=value)
    page.route('**/api/state', backlog)
    goto('messages')
    expect(page.locator('.work-metrics')).to_contain_text('240,000')
    expect(page.locator('.work-overview-status')).to_have_count(0)
    page.get_by_role('button', name='消息同步提示', exact=True).hover()
    expect(page.get_by_role('dialog', name='消息同步详情')).to_contain_text('同步异常')
    expect(page.get_by_role('dialog', name='消息同步详情')).not_to_contain_text('执行未完成')
    page.get_by_role('button', name='用户确认提示', exact=True).click()
    expect(page.get_by_role('dialog', name='用户确认详情').get_by_role('button', name='查看需我处理 · 3 项')).to_be_visible()
    fits('large counters and failure state'); shot('messages-backlog-detail')
    page.unroute('**/api/state', backlog)

    controller_phase, paused, enabled = 'error', False, True
    def controller_status(route):
        response = fetch_snapshot(route)
        value = response.json()
        value['paused'] = paused
        controller = next(project['controller'] for project in value['projects'] if project.get('controller'))
        controller.update(phase=controller_phase, enabled=enabled, intervalSeconds=60,
                          error='主控整理请求超过 20 分钟' if controller_phase == 'error' else None,
                          lastStartedAt=int(time.time() * 1000) - 180000, noticeError=None)
        value['workProgress']['processingMessages'] = 40 if controller_phase == 'running' else 0
        route.fulfill(response=response, json=value)
    page.route('**/api/state', controller_status)
    goto('controller')
    expect(page.locator('.controller-heading .badge')).to_have_text('等待自动重试')
    expect(page.locator('.inline-error')).to_contain_text('60 秒整理间隔自动重试')
    expect(page.locator('.controller-page')).to_contain_text('每轮结束后开始计算整理间隔')
    fits(str(width) + ' controller automatic retry'); shot('controller-retry-' + str(width))
    goto('messages')
    expect(page.locator('.work-stages')).to_contain_text('等待自动重试')
    page.get_by_role('button', name='助理整理提示', exact=True).hover()
    expect(page.get_by_role('dialog', name='助理整理详情')).to_contain_text('60 秒间隔自动重试')
    fits(str(width) + ' overview automatic retry'); shot('messages-retry-' + str(width))
    paused = True
    goto('controller')
    expect(page.locator('.controller-heading .badge')).to_have_text('工作台已暂停')
    expect(page.locator('.inline-error')).to_contain_text('恢复后继续整理')
    expect(page.locator('.inline-error')).not_to_contain_text('自动重试')
    paused, enabled = False, False
    goto('controller')
    expect(page.locator('.inline-error')).to_contain_text('自动整理已关闭')
    enabled, controller_phase = True, 'running'
    goto('controller')
    expect(page.get_by_role('button', name='保存配置', exact=True)).to_be_enabled()
    goto('messages')
    page.get_by_role('button', name='助理整理提示', exact=True).hover()
    expect(page.get_by_role('dialog', name='助理整理详情')).to_contain_text('正在准备上下文或保存整理结果')
    fits('running controller'); shot('messages-processing-detail')
    checks.append('retry interval, paused/disabled distinction and editable running configuration displayed correctly')
    page.unroute('**/api/state', controller_status)

    page.goto(base + '/shell'); page.wait_for_load_state('networkidle')
    tabs = page.get_by_role('tablist', name='工作模式')
    expect(tabs).to_have_count(1)
    before = tabs.bounding_box()
    navigation = page.get_by_role('navigation', name='工作导航')
    assert navigation.get_by_role('button').all_text_contents() == ['消息', '待办事项', '更多']
    expect(page.get_by_role('button', name='项目管理', exact=True)).to_have_count(0)
    navigation.get_by_role('button', name='更多', exact=True).click()
    assert page.get_by_role('menuitem').all_text_contents() == ['主控配置','执行记录','日历与会议','云文档','HikBot','会议室投屏','设置']
    for label in ['执行记录','日历与会议','云文档','HikBot','设置','主控配置']:
        page.get_by_role('menuitem', name=label, exact=True).click()
        expect(page.get_by_role('menu')).to_have_count(0)
        navigation.get_by_role('button', name='更多', exact=True).click()
        expect(page.get_by_role('menuitem', name=label, exact=True)).to_have_attribute('aria-current','page')
    navigation.get_by_role('button', name='更多', exact=True).click()
    checks.append('only messages and todos stay outside More; project management removed; all six folded pages open and preserve active state')
    expect(page.locator('nav[aria-label="工作导航"] svg')).to_have_count(2)
    for _ in range(3):
        page.get_by_role('tab', name='DSH', exact=True).click()
        expect(tabs).to_have_count(1)
        assert tabs.bounding_box() == before
        expect(page.locator('nav[aria-label="工作导航"] svg')).to_have_count(1)
        page.get_by_role('tab', name='Work', exact=True).click()
        assert tabs.bounding_box() == before
    page.get_by_role('button', name='消息', exact=True).click()
    page.frame_locator('iframe').locator('.work-overview').wait_for()
    page.get_by_role('button', name='收起或展开侧栏').click()
    assert tabs.bounding_box() == before
    expect(navigation.get_by_role('button', name='消息', exact=True).locator('svg')).to_be_visible()
    page.get_by_role('button', name='收起或展开侧栏').click()
    assert tabs.bounding_box() == before
    shot('host-shell-messages')
    checks.append('host contract: one persistent switch, 3 round trips stable, collapse/expand preserves Work icons, native DSH glyphs restored')
    # New items accumulate outside the list; reload and Work reentry open todos.
    badge = page.locator('.amr-todo-badge')
    expect(badge).to_have_count(0)
    def add_todo():
        response = page.request.post(base + '/amr-test-work/api/fixture/add-todo', data={})
        assert response.ok
    add_todo()
    expect(badge).to_have_text('1', timeout=10000)
    add_todo()
    expect(badge).to_have_text('2', timeout=10000)
    row = page.get_by_role('button', name='待办事项', exact=True)
    assert badge.bounding_box()['x'] > row.bounding_box()['x'] + row.bounding_box()['width'] / 2
    shot('new-todo-badge')
    page.reload(); page.wait_for_load_state('networkidle')
    expect(badge).to_have_count(0, timeout=10000)
    row.click()
    expect(badge).to_have_count(0, timeout=10000)
    add_todo()
    page.wait_for_timeout(6500)
    expect(badge).to_have_count(0)
    page.get_by_role('button', name='消息', exact=True).click()
    add_todo()
    expect(badge).to_have_text('1', timeout=10000)
    page.get_by_role('tab', name='DSH', exact=True).click()
    add_todo()
    page.get_by_role('tab', name='Work', exact=True).click()
    expect(badge).to_have_count(0, timeout=10000)
    checks.append('new todo badge accumulates outside list, clears on reload or Work reentry into default todos, stays clear in list, resumes after leaving')

    # The actual host adapter opens the existing project selection dialog.
    page.get_by_role('button', name='添加项目', exact=True).click()
    creation_dialog = page.get_by_role('dialog', name='新建项目', exact=True)
    expect(creation_dialog).to_be_visible()
    frame = creation_dialog.frame_locator('iframe')
    expect(frame.locator('label').filter(has_text='已打开的项目').locator('select')).to_contain_text('设备接入回归')
    expect(frame.locator('label').filter(has_text='已打开的项目').locator('select')).to_have_value('')
    expect(frame.locator('input[type=file]')).to_have_count(0)
    shot('existing-project-picker')
    def cloud_catalog(route):
        route.fulfill(json={'projects':[{'id':'cloud-project','name':'平台测试项目'}], 'agents':[{'id':'cloud-agent','name':'测试 Agent','modelId':'model'}]})
    page.route('**/api/cloud/catalog', cloud_catalog)
    frame.get_by_role('button', name='云端 Agent', exact=True).click()
    frame.locator('label').filter(has_text='云端项目').locator('select').select_option('cloud-project')
    frame.locator('label').filter(has_text='功能 Agent').locator('select').select_option('cloud-agent')
    shot('platform-project-agent-picker')
    expect(frame.get_by_role('textbox', name='项目名称')).to_have_count(0)
    expect(frame.get_by_role('combobox', name='插件项目')).to_have_count(0)
    frame.get_by_role('button', name='DSH 本地').click()
    local = frame.get_by_label('已打开的项目')
    local.select_option('demo-project')
    local.select_option('algo')
    frame.get_by_label('项目执行模型').select_option(label='回归测试模型 · fixture')
    with page.expect_response('**/api/projects/create') as saved:
        frame.get_by_role('button', name='创建项目', exact=True).click()
    assert saved.value.ok, saved.value.text()
    project = saved.value.json()
    assert project['name'] == 'Algo-Test-Platform' and project['target']['path'] == '/example/Algo-Test-Platform'
    expect(creation_dialog).to_have_count(0)
    frame = page.frame_locator('main iframe')
    expect(frame.locator('.project-page-bar')).to_have_text('待办事项执行记录项目设置')
    page.unroute('**/api/cloud/catalog', cloud_catalog)
    checks.append('native add project opens DSH open-project selector and platform project/Agent selector, with no directory picker')
    page.goto(base + '/amr-test-work/'); page.wait_for_load_state('networkidle')
    standalone_nav = page.locator('aside.nav > nav')
    expect(standalone_nav.locator('em')).to_have_count(0)
    standalone_nav.get_by_role('button', name='待办事项').click()
    expect(standalone_nav.locator('em')).to_have_count(0)
    expect(page.locator('.project-nav small')).to_have_count(0)
    standalone_nav.get_by_role('button', name='消息', exact=True).click()
    add_todo()
    expect(standalone_nav.locator('em')).to_have_text('1', timeout=10000)
    checks.append('standalone menu shares persisted unseen count and hides all zero badges')
    # Group blocking and mixed bulk actions use production workbench methods in the fixture.
    def reset_tasks():
        page.request.post(base + '/amr-test-work/api/logout', data={})
        page.request.post(base + '/amr-test-work/api/login', data={'username': 'fixture', 'network': 'blue'})
    reset_tasks()
    goto('messages')
    page.get_by_role('button', name='屏蔽此群', exact=True).click()
    expect(page.get_by_role('button', name='解除屏蔽', exact=True)).to_be_visible()
    expect(page.locator('.blocked-notice')).to_be_visible()
    expect(page.locator('.inbox-item').filter(has_text='设备测试协作群')).to_have_count(0)
    shot('blocked-group')
    page.reload(); page.wait_for_load_state('networkidle')
    page.get_by_role('button', name='全部会话', exact=False).click()
    page.get_by_role('button', name='已屏蔽', exact=True).click()
    expect(page.locator('.drawer-chats .chat-row')).to_have_count(1)
    page.locator('.chat-choice').click()
    expect(page.get_by_role('button', name='解除屏蔽', exact=True)).to_be_visible()
    page.get_by_role('button', name='解除屏蔽', exact=True).click()
    expect(page.get_by_role('button', name='屏蔽此群', exact=True)).to_be_visible()
    state = page.request.get(base + '/amr-test-work/api/state').json()
    assert state['blockedChatIds'] == []
    page.reload(wait_until='networkidle')
    page.get_by_role('button', name='全部会话', exact=False).click()
    page.get_by_role('button', name='已屏蔽', exact=True).click()
    expect(page.locator('.drawer-chats .chat-row')).to_have_count(0)
    checks.append('group block removes inbox entry, survives reload, is discoverable and can be reversed')

    goto('todos')
    page.get_by_role('checkbox', name='全选当前可处理事项').check()
    expect(page.get_by_role('button', name='批量处理', exact=True)).to_be_enabled()
    expect(page.locator('.todo-card input[type=checkbox]:checked')).to_have_count(2)
    shot('batch-selected')
    page.get_by_role('button', name='批量处理', exact=True).click()
    page.get_by_role('radio', name='直接执行', exact=True).check()
    target_select = page.get_by_role('combobox', name='执行项目 · 汇总设备接入回归结果')
    expect(target_select).to_have_value('11111111-1111-4111-8111-111111111111')
    target_select.select_option('')
    expect(page.get_by_role('button', name='确认并执行', exact=True)).to_be_disabled()
    target_select.select_option('11111111-1111-4111-8111-111111111111')
    shot('batch-confirm-projects')
    page.get_by_role('button', name='确认并执行', exact=True).click()
    expect(page.get_by_role('main', name='执行记录', exact=True)).to_be_visible()
    state = page.request.get(base + '/amr-test-work/api/state').json()
    assert len(state['runs']) == 1 and set(state['runs'][0]['todoIds']) == {'task-a', 'task-b'}
    assert all(t['state'] == 'running' for t in state['todos'])
    goto('todos')
    expect(page.get_by_role('button', name='批量处理', exact=True)).to_have_count(0)
    checks.append('mixed controller and ordinary selection executes once in one project; missing target disables confirmation')

    reset_tasks(); goto('todos')
    page.get_by_role('checkbox', name='全选当前可处理事项').check()
    page.get_by_role('button', name='批量处理', exact=True).click()
    page.get_by_role('radio', name='直接执行', exact=True).check()
    page.request.post(base + '/amr-test-work/api/dismiss', data={'ids':['task-a']})
    expect(page.get_by_role('button', name='确认并执行', exact=True)).to_be_disabled(timeout=10000)
    page.get_by_role('button', name='返回', exact=True).click()
    expect(page.locator('.todo-selection-count')).to_have_text('已选 1 / 1 项')
    page.locator('.todo-batch-bar .todo-more > summary').click()
    page.locator('.todo-batch-bar').get_by_role('button', name='忽略事项', exact=True).click()
    expect(page.get_by_role('button', name='批量处理', exact=True)).to_have_count(0)
    page.get_by_role('button', name='已忽略', exact=True).click()
    expect(page.locator('.todo-card input[type=checkbox]:disabled')).to_have_count(2)
    checks.append('polling prunes stale selections, blocks stale confirmation, and dismissed items cannot be selected')

    reset_tasks(); goto('todos')
    page.get_by_role('checkbox', name='全选当前可处理事项').check()
    fits('batch selection'); shot('batch-selection-detail')
    page.get_by_role('button', name='批量处理', exact=True).click()
    page.get_by_role('radio', name='直接执行', exact=True).check()
    fits('batch confirmation'); shot('batch-confirm-detail')
    page.get_by_role('button', name='返回', exact=True).click()
    page.locator('.todo-batch-bar .todo-more > summary').click()
    page.locator('.todo-batch-bar').get_by_role('button', name='忽略事项', exact=True).click()
    page.get_by_role('button', name='已忽略', exact=True).click()
    expect(page.locator('.todo-card input[type=checkbox]:disabled')).to_have_count(2)
    state = page.request.get(base + '/amr-test-work/api/state').json()
    assert all(t['state'] == 'dismissed' for t in state['todos']) and not state['runs']
    checks.append('bulk ignore handles both todo types with no execution')
    reset_tasks()
    page.goto(base + '/shell'); page.wait_for_load_state('networkidle')
    tree = page.get_by_role('region', name='项目工作区')
    expect(tree).to_be_visible()
    project_group = tree.locator('[data-project-id="11111111-1111-4111-8111-111111111111"]')
    expect(tree.locator('[data-project-id]')).to_have_count(1)
    expect(project_group.locator('details')).to_have_count(0)
    project_group.get_by_role('button', name='设备接入回归', exact=True).click()
    frame = page.frame_locator('iframe')
    expect(frame.get_by_role('navigation', name='项目页面')).to_be_visible()
    expect(frame.get_by_role('navigation', name='项目页面').get_by_role('button')).to_have_count(3)
    expect(frame.get_by_role('main', name='待办事项', exact=True)).to_be_visible()
    assert frame.get_by_role('navigation', name='项目页面').get_by_role('button').all_text_contents() == ['待办事项', '执行记录', '项目设置']
    expect(frame.get_by_role('textbox', name='助理名称')).to_have_count(0)
    for name in ['待办事项','执行记录','项目设置']:
        frame.get_by_role('navigation', name='项目页面').get_by_role('button', name=name).click()
        expect(frame.locator('.project-page-bar')).to_have_text('待办事项执行记录项目设置')
    project_group.get_by_role('button', name='收起设备接入回归', exact=True).click()
    expect(project_group.locator('.amr-project-contents')).to_have_count(0)
    expect(frame.get_by_role('navigation', name='项目页面')).to_be_visible()
    project_group.get_by_role('button', name='设备接入回归', exact=True).click()
    expect(project_group.locator('.amr-project-contents')).to_be_visible()
    project_group.get_by_role('button', name='设备接入回归', exact=True).hover()
    summary = page.locator('.amr-project-summary')
    expect(summary).to_be_visible()
    expect(summary).to_contain_text('2 次对话')
    expect(summary).to_contain_text('/example/device-tests')
    expect(summary).to_contain_text('待确认 1')
    expect(summary).to_contain_text('执行中 0')
    for theme, surface, primary, secondary in [
        ('light', 'rgb(255, 255, 255)', 'rgb(15, 17, 21)', 'rgb(97, 102, 107)'),
        ('dark', 'rgb(38, 40, 44)', 'rgb(245, 245, 245)', 'rgb(196, 198, 202)')]:
        for prop, value in [('bg-layer-1', surface), ('label-primary', primary), ('label-secondary', secondary)]:
            page.evaluate('([k,v]) => document.documentElement.style.setProperty("--dsw-alias-"+k,v)', [prop,value])
        assert summary.evaluate('(e) => getComputedStyle(e.parentElement).backgroundColor') == surface
        assert summary.evaluate('(e) => getComputedStyle(e).color') == secondary
        assert summary.locator('strong').evaluate('(e) => getComputedStyle(e).color') == primary
        summary.locator('..').screenshot(path=str(out / ('project-hover-' + theme + '.png')))
    for prop in ['bg-layer-1','label-primary','label-secondary']:
        page.evaluate('k => document.documentElement.style.removeProperty("--dsw-alias-"+k)', prop)
    shot('project-hover-desktop'); fits('1920 native project row')
    project_group.get_by_role('button', name='设备接入回归项目菜单').click()
    expect(summary).not_to_be_visible()
    page.get_by_role('menuitem', name='执行记录', exact=True).click()
    expect(frame.get_by_role('main', name='执行记录', exact=True)).to_be_visible()
    checks.append('project hover shows full chat count, target path and scoped todo counts; native menu switches project pages')
    expect(project_group.locator('.amr-project-assistant')).to_have_count(0)
    project_group.get_by_role('button', name='已有助理对话', exact=True).click()
    expect(page.locator('main')).to_contain_text('assistant-session')
    project_group.get_by_role('button', name='已有执行对话', exact=True).click()
    expect(page.locator('main')).to_contain_text('worker-session')
    page.once('dialog', lambda dialog: dialog.accept('重命名工作对话'))
    project_group.get_by_role('button', name='已有执行对话菜单', exact=True).click()
    expect(project_group.get_by_role('button', name='重命名工作对话', exact=True)).to_be_visible()
    project_group.locator('.amr-project-heading').hover()
    project_group.get_by_role('button', name='新建设备接入回归工作对话').click()
    expect(page.locator('main')).to_contain_text('new:demo-project')
    checks.append('project tabs switch in place; no fixed assistant; native work session open, menu and create actions retained')
    project_group.get_by_role('button', name='设备接入回归', exact=True).click()
    frame.get_by_role('navigation', name='项目页面').get_by_role('button', name='项目设置', exact=True).click()
    expect(frame.get_by_role('button', name='保存执行模型')).to_be_visible()
    sections = frame.get_by_role('navigation', name='项目设置分类')
    for section, heading in [('通道与会话', '关联会话'), ('自动处理', '自动处理规则'), ('项目记忆', '主控项目记忆'), ('常规', '执行模型')]:
        sections.get_by_role('button', name=section, exact=True).click()
        expect(frame.get_by_role('heading', name=heading, exact=True)).to_be_visible()
    expect(frame.locator('.project-preferences .settings-card')).to_have_count(0)
    levels = frame.get_by_label('思考等级')
    expect(levels).to_contain_text('跟随 DSH 默认（低）')
    levels.select_option('high')
    with page.expect_response('**/api/projects/assistant') as saved:
        frame.get_by_role('button', name='保存执行模型').click()
    assert saved.value.ok
    frame.get_by_role('navigation', name='项目页面').get_by_role('button', name='待办事项', exact=True).click()
    frame.get_by_role('navigation', name='项目页面').get_by_role('button', name='项目设置', exact=True).click()
    expect(levels).to_have_value('high')
    shot('project-reasoning-settings')
    selector = frame.get_by_role('combobox', name='模型', exact=True)
    selector.select_option(label='固定模型 · fixture')
    expect(levels).to_have_count(0)
    selector.select_option(label='回归测试模型 · fixture')
    expect(levels).to_have_value('')
    expect(frame.locator('.project-facts')).to_contain_text('/example/device-tests')
    expect(frame.get_by_role('textbox', name='项目名称', exact=True)).to_have_count(0)
    expect(project_group.locator('.amr-project-name')).to_have_text('设备接入回归')
    checks.append('project settings show the execution target without a rename control')
    tree.get_by_role('searchbox', name='搜索项目或对话').fill('重命名工作对话')
    expect(project_group.get_by_role('button', name='重命名工作对话', exact=True)).to_be_visible()
    tree.get_by_role('searchbox', name='搜索项目或对话').fill('')
    page.get_by_role('tab', name='DSH', exact=True).click()
    expect(page.locator('[data-native-workspaces] li')).to_have_count(3)
    expect(page.get_by_role('region', name='项目工作区')).to_have_count(0)
    page.get_by_role('tab', name='Work', exact=True).click()
    expect(tree.locator('[data-project-id]')).to_have_count(1)
    checks.append('search and DSH/Work switch retain native workspace state')
    fits('900 project tree'); shot('project-tree-detail')
    goto('project-settings&project=11111111-1111-4111-8111-111111111111')
    expect(page.locator('.project-facts')).to_contain_text('/example/device-tests')
    fits('project settings'); shot('project-settings-detail')
    assert not errors, errors
    (out / 'results.json').write_text(json.dumps({'checks': checks, 'pageErrors': errors}, ensure_ascii=False, indent=2))
    print(json.dumps({'passed': len(checks), 'pageErrors': errors, 'evidence': str(out)}, ensure_ascii=False))
    browser.close()
