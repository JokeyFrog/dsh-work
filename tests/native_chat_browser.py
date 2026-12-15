import json
import re
from playwright.sync_api import expect

def verify_native_chat(page, base, out):
    evidence = {}
    errors = []
    page.on("pageerror",lambda error:errors.append(str(error)))
    for mode in ['verbose', 'standard']:
        page.goto(base + '/native-codex?mode=' + mode)
        page.wait_for_load_state('networkidle')
        assert not errors, {"errors":errors,"detail":page.evaluate("globalThis.__nativeFixtureError") }
        expect(page.locator('[data-native-case="replay"]')).to_be_visible()
        expect(page.locator('[data-native-case="controller-record"]').get_by_text('主控进展已保存', exact=True)).to_be_visible()
        states = {}
        for name in ['live', 'answer-live', 'settled', 'closed', 'replay']:
            section = page.locator('[data-native-case="' + name + '"]')
            expect(section).to_contain_text('先读取 README，再汇总结果。')
            expect(section.locator('[data-chat-call-id]')).to_have_count(1)
            if name != 'live':
                expect(section.get_by_role('heading', name='核对结果', exact=True)).to_have_count(1)
                expect(section.locator('code')).to_have_text('README.md')
            states[name] = section.locator('[data-chat-flow-kind]').evaluate_all('(nodes) => nodes.filter(n => n.textContent.trim() && !n.textContent.includes("Native DSH call") && ["assistant-step","tool-call"].includes(n.dataset.chatFlowKind)).map(n => n.dataset.chatFlowKind)')
        assert states['live'] == ['assistant-step', 'tool-call'], states
        for name in ['answer-live', 'settled', 'closed', 'replay']:
            assert states[name] == ['assistant-step', 'tool-call', 'assistant-step'], states
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        page.screenshot(path=str(out / ('native-chat-' + mode + '.png')), full_page=True)
        evidence[mode] = states
    (out / 'native-chat-results.json').write_text(json.dumps({'result':'PASS','nativeComponents':True,'states':evidence,'projections':page.evaluate('globalThis.__nativeProjections')},ensure_ascii=False,indent=2))
    return evidence


def audit_native_chat(page, base, out):
    observations = {}
    stopped = []
    page.route('**/api/codex-runtime/wait-status', lambda route: route.fulfill(json={'active': True}))
    def stop_wait(route):
        stopped.append(route.request.post_data_json['id'])
        route.fulfill(json={'stopped': True})
    page.route('**/api/codex-runtime/stop-wait', stop_wait)
    for kind,stage in [('recovery-request','请求模型'),('recovery-compact','压缩上下文')]:
        page.goto(base + '/native-codex?audit=' + kind)
        page.wait_for_load_state('networkidle')
        if kind == 'recovery-compact':
            page.evaluate('document.body.setAttribute("data-ds-dark-theme", "")')
        section = page.locator('[data-native-case="replay"]')
        failure_rows = section.locator('[data-chat-flow-kind="turn-error"]')
        expect(failure_rows.last).to_contain_text(stage + ' · HTTP 413')
        if kind == 'recovery-compact':
            expect(failure_rows.first).to_contain_text('请求模型 · HTTP 413')
        expect(section.get_by_text(re.compile(r'\d+ 字节|最后成功步骤|模型重试：'))).to_have_count(0)
        expect(section.get_by_role('textbox', name='续聊摘要')).to_have_count(0)
        trigger = section.locator('[data-turn-tail]').get_by_role('button', name='预览续聊摘要')
        expect(trigger).to_have_count(1)
        assert trigger.evaluate('(node) => node.getBoundingClientRect().width < node.closest("[data-turn-tail]").clientWidth')
        trigger.press('Enter')
        dialog = page.get_by_role('dialog', name='续聊摘要')
        draft = dialog.get_by_role('textbox', name='续聊摘要')
        expect(draft).to_be_focused()
        text = draft.input_value()
        assert all(value in text for value in ['读取 README','继续核对未完成的项目','已有结果','（回执 '])
        assert not any(value in text for value in ['dsh-session:', '暂无', '未完成事项'])
        page.evaluate('document.body.style.setProperty("--dsh-font-family-text", "Georgia")')
        assert 'Georgia' in draft.evaluate('(node) => getComputedStyle(node).fontFamily')
        page.evaluate('document.body.style.removeProperty("--dsh-font-family-text")')
        assert draft.evaluate("""(node) => {
          const field = node.getBoundingClientRect(), dialog = node.closest('[role=dialog]').getBoundingClientRect();
          return field.left >= dialog.left && field.right <= dialog.right && field.bottom <= dialog.bottom;
        }""")
        page.screenshot(path=str(out / ('native-audit-' + kind + '-summary.png')), animations='disabled')
        assert page.evaluate('window.__recoveryCreated') == 0
        draft.press('Escape')
        expect(dialog).to_have_count(0)
        expect(trigger).to_be_focused()
        trigger.click()
        draft.fill(' ')
        expect(dialog.get_by_role('button',name='用摘要新建对话')).to_be_disabled()
        draft.fill(text + '\n仅核对剩余验收项')
        page.route('**/api/sessions/harness/select',lambda route: route.fulfill(json={'selection':{'harness':'codex'}}))
        dialog.get_by_role('button',name='用摘要新建对话').click()
        page.wait_for_function('window.__recoveryOpened === "new-recovery"')
        assert page.evaluate('window.__recoveryCreated') == 1
        assert page.evaluate('window.__recoveryCreateOptions') == (
            {'workspaceId':'fixture-workspace'} if kind == 'recovery-request' else {'cwd':'/fixture'})
        prompt = text + '\n仅核对剩余验收项\n原对话（仅定位） @[原对话](dsh-session:Im5hdGl2ZS11aSI)'
        assert page.evaluate('window.__recoveryDraft()') == prompt
        assert page.evaluate('window.__recoverySent') == []
        expect(dialog).to_have_count(0)
        page.evaluate('window.__recoverySubmit()')
        assert page.evaluate('window.__recoverySent') == [prompt]
        page.unroute('**/api/sessions/harness/select')
    cases = ['child-wait','plan-stream','plan-complete','plan-progress','mcp-image','mcp-progress','collaboration','image-view','image-generation','native-error','native-retry','native-recovered','relay-wait','relay-continues']
    for name in cases:
        page.goto(base + '/native-codex?mode=verbose&audit=' + name)
        page.wait_for_load_state('networkidle')
        section = page.locator('[data-native-case="replay"]')
        expect(section).to_be_visible()
        if name == 'collaboration':
            expect(section.get_by_text('AUDIT_CHILD_RESULT', exact=True)).to_have_count(0)
            expect(section.get_by_text('AUDIT_COLLAB_TASK', exact=True)).to_have_count(0)
            section.get_by_text('协作 · 启动子代理 · 已完成', exact=True).click()
            expect(section.get_by_text('AUDIT_COLLAB_TASK', exact=True)).to_be_visible()
            section.get_by_text('子代理 · 分析员 · 已完成', exact=True).click()
            expect(section.get_by_text('AUDIT_CHILD_RESULT', exact=True)).to_be_visible()
        observations[name] = {
            'text': section.inner_text(),
            'imageCount': section.locator('img').count(),
            'imagesDecoded': section.locator('img').evaluate_all('(images) => images.every(image => image.complete && image.naturalWidth > 0)'),
            'toolCount': section.locator('[data-chat-call-id]').count(),
            'projections': page.evaluate('globalThis.__nativeProjections.replay'),
            'horizontalOverflow': page.evaluate('document.documentElement.scrollWidth > innerWidth'),
        }
        page.screenshot(path=str(out / ('native-audit-' + name + '.png')),full_page=True)
        if name in ['relay-wait', 'child-wait']:
            expect(section).to_contain_text('第 2 次重试')
            section.get_by_role('button', name='停止本次任务').click()
            expect(section).to_contain_text('本次模型等待已结束')
    assert stopped == ['d039d396-5b9b-45c6-ba14-efc3c096a982'] * 2
    assert '等待模型服务' in observations['child-wait']['text']
    assert 'AUDIT_PLAN_DRAFT' in observations['plan-complete']['text'], observations
    assert observations['mcp-image']['imageCount'] == 1, observations
    assert observations['mcp-image']['imagesDecoded'], observations
    assert 'iVBOR' not in observations['mcp-image']['text'], observations
    for name in ['image-view', 'image-generation']:
        assert observations[name]['imageCount'] == 1 and observations[name]['imagesDecoded'], observations[name]
        assert 'iVBOR' not in observations[name]['text'], observations[name]
    assert 'AUDIT_CHILD_RESULT' in observations['collaboration']['text'], observations['collaboration']
    assert 'AUDIT_COLLAB_RESULT' in observations['collaboration']['text'], observations['collaboration']
    assert 'AUDIT_NATIVE_ERROR' in observations['native-error']['text'], observations['native-error']
    assert '正在等待自动重试' in observations['relay-wait']['text']
    assert '正在继续本次任务' in observations['relay-continues']['text']
    assert 'Codex 正在重试' in observations['native-retry']['text'], observations['native-retry']
    assert 'Codex 已恢复' in observations['native-recovered']['text'], observations['native-recovered']
    assert '正在等待自动重试' in observations['relay-wait']['text']
    assert '正在继续本次任务' in observations['relay-continues']['text']
    assert 'Codex 正在重试' not in observations['native-recovered']['text'], observations['native-recovered']
    assert all(not case['horizontalOverflow'] for case in observations.values()), observations
    result = {'status':'AUDIT_COMPLETE','nativeComponents':True,'observations':observations,
        'gaps':{
            'planDeltaMissing':'AUDIT_PLAN_DRAFT' not in observations['plan-stream']['text'],
            'planProgressMissing':'AUDIT_PLAN_PROGRESS' not in observations['plan-progress']['text'],
            'mcpImageShownAsJson':observations['mcp-image']['imageCount']==0 and 'mimeType' in observations['mcp-image']['text'] and 'iVBOR' in observations['mcp-image']['text'],
            'mcpProgressMissing':'AUDIT_MCP_PROGRESS' not in observations['mcp-progress']['text'],
        }}
    assert not any(result['gaps'].values()), result
    page.goto(base + '/native-codex?audit=questions')
    page.wait_for_load_state('networkidle')
    secret = page.get_by_label('秘密回答')
    expect(secret).to_have_attribute('type','password')
    for question in ['执行环境','部署方式']:
        closed = page.locator('fieldset').filter(has=page.get_by_text(question,exact=True))
        expect(closed.locator('textarea')).to_have_count(0)
        expect(closed.get_by_text('其他回答',exact=True)).to_have_count(0)
    expect(page.locator('textarea')).to_have_count(1)
    secret.fill('SYNTHETIC_SECRET')
    assert 'SYNTHETIC_SECRET' not in page.locator('body').inner_text()
    assert 'SYNTHETIC_SECRET' not in page.evaluate('JSON.stringify({...localStorage,...sessionStorage})')
    page.evaluate('globalThis.__remountQuestion()')
    expect(secret).to_have_value('')
    secret.fill('SYNTHETIC_SECRET')
    page.get_by_label('测试环境',exact=False).check()
    page.get_by_label('手动部署',exact=True).check()
    page.get_by_label('其他回答',exact=True).fill('FIXTURE_FREE_ANSWER')
    page.screenshot(path=str(out / 'native-questions-secret.png'),full_page=True)
    page.get_by_role('button',name='提交',exact=True).click()
    page.wait_for_function('globalThis.__questionResult !== undefined')
    assert page.evaluate('globalThis.__questionResult.answers[0].custom') == 'SYNTHETIC_SECRET'
    assert page.evaluate('globalThis.__questionResult.answers[2].selected') == ['手动部署']
    assert page.evaluate('globalThis.__questionResult.answers[3].custom') == 'FIXTURE_FREE_ANSWER'
    expect(page.locator('input[type=password]')).to_have_count(0)
    page.reload();page.wait_for_load_state('networkidle')
    page.get_by_label('秘密回答').fill('SYNTHETIC_SECRET')
    page.evaluate('globalThis.__abortQuestion()')
    expect(page.locator('input[type=password]')).to_have_count(0)
    assert 'SYNTHETIC_SECRET' not in page.evaluate('JSON.stringify({...localStorage,...sessionStorage})')
    result['secretQuestion'] = {'password':True,'draftStoreUnused':True,'remountClears':True,'closedChoice':True,'omittedIsOtherClosed':True,'explicitIsOtherOpen':True,'submission':True,'abortClears':True}
    page.goto(base + '/native-codex?audit=form')
    page.wait_for_load_state('networkidle')
    answer = page.locator('textarea')
    expect(answer).to_have_count(1)
    answer.fill('{"source":"fixture-source"}')
    answer.press('Enter')
    page.wait_for_function('globalThis.__formAttempts === 2')
    expect(page.get_by_text('data must have property target when property source is present',exact=False)).to_be_visible()
    content = {'source':'fixture-source','target':'fixture-target'}
    answer.fill(json.dumps(content))
    page.screenshot(path=str(out / 'native-form-json.png'),full_page=True)
    answer.press('Enter')
    page.wait_for_function('globalThis.__formResult !== undefined')
    assert page.evaluate('globalThis.__formResult') == {'action':'accept','content':content}
    assert page.evaluate('globalThis.__formError === undefined')
    result['arbitraryForm'] = {'nativeComposer':True,'missingPropertyRejected':True,'completeJsonAccepted':True}
    result['status']='PASS'
    (out / 'native-chat-audit-results.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
    return {'status':result['status'],'gaps':result['gaps']}
