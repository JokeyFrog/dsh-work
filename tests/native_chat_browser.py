import json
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
        states = {}
        for name in ['live', 'answer-live', 'settled', 'closed', 'replay']:
            section = page.locator('[data-native-case="' + name + '"]')
            expect(section).to_contain_text('先读取 README，再汇总结果。')
            expect(section.locator('[data-chat-call-id]')).to_have_count(1)
            if name != 'live':
                expect(section.get_by_role('heading', name='核对结果', exact=True)).to_have_count(1)
                expect(section.locator('code')).to_have_text('README.md')
            states[name] = section.locator('[data-chat-flow-kind]').evaluate_all('(nodes) => nodes.filter(n => n.textContent.trim() && ["assistant-step","tool-call"].includes(n.dataset.chatFlowKind)).map(n => n.dataset.chatFlowKind)')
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
    cases = ['plan-stream','plan-complete','plan-progress','mcp-image','mcp-progress']
    for name in cases:
        page.goto(base + '/native-codex?mode=verbose&audit=' + name)
        page.wait_for_load_state('networkidle')
        section = page.locator('[data-native-case="replay"]')
        expect(section).to_be_visible()
        observations[name] = {
            'text': section.inner_text(),
            'imageCount': section.locator('img').count(),
            'toolCount': section.locator('[data-chat-call-id]').count(),
            'projections': page.evaluate('globalThis.__nativeProjections.replay'),
            'horizontalOverflow': page.evaluate('document.documentElement.scrollWidth > innerWidth'),
        }
        page.screenshot(path=str(out / ('native-audit-' + name + '.png')),full_page=True)
    assert 'AUDIT_PLAN_DRAFT' in observations['plan-complete']['text'], observations
    result = {'status':'AUDIT_COMPLETE','nativeComponents':True,'observations':observations,
        'gaps':{
            'planDeltaMissing':'AUDIT_PLAN_DRAFT' not in observations['plan-stream']['text'],
            'planProgressMissing':'AUDIT_PLAN_PROGRESS' not in observations['plan-progress']['text'],
            'mcpImageShownAsJson':observations['mcp-image']['imageCount']==0 and 'mimeType' in observations['mcp-image']['text'] and 'iVBOR' in observations['mcp-image']['text'],
            'mcpProgressMissing':'AUDIT_MCP_PROGRESS' not in observations['mcp-progress']['text'],
        }}
    (out / 'native-chat-audit-results.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
    return {'status':result['status'],'gaps':result['gaps']}
