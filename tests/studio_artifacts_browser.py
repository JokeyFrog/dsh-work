"""Verify the *built* ZIPs and both games through the production Work HTTP handler.
Run from the repository root after npm run build: py -3 tests/studio_artifacts_browser.py.
"""
import json
import subprocess
import tempfile
from pathlib import Path
from zipfile import ZipFile

from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
handler = """
import {createServer} from 'node:http';
import {createHandler} from './src/http.ts';
const router = createHandler({requireLogin(){}},process.cwd());
const server = createServer(router);
server.listen(0,'127.0.0.1',()=>console.log(server.address().port));
"""
with tempfile.TemporaryDirectory(prefix='work-studio-downloads-') as temporary:
    dest = Path(temporary)
    proc = subprocess.Popen(['node','--import','tsx','--input-type=module','-e',handler],cwd=root,stdout=subprocess.PIPE,text=True)
    try:
        base = f'http://127.0.0.1:{int(proc.stdout.readline())}/amr-test-work/'
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel='chrome',args=['--enable-unsafe-swiftshader'])
            page = browser.new_page(viewport={'width':1920,'height':1080},device_scale_factor=1)
            errors, unexpected = [], []
            page.on('pageerror',lambda e:errors.append(str(e)))
            page.on('request',lambda r:unexpected.append(r.url) if r.url.startswith(('http:','https:')) and not r.url.startswith(base) else None)
            for kit in ('engine','collector','voxel','starter'):
                resp = page.request.get(base + f'api/game-studio/{kit}.zip',headers={'X-Hikwork-Client':'1'})
                assert resp.ok, resp.status
                archive = dest/(kit+'.zip'); archive.write_bytes(resp.body())
                with ZipFile(archive) as z:
                    assert z.testzip() is None
                    z.extractall(dest/kit)
            # Real parent response applies Work's CSP. Stand up only the fixed demo iframe.
            page.goto(base+'?view=messages')
            for kit in ('collector','voxel'):
                page.evaluate('''src => { document.body.replaceChildren(); const f=document.createElement('iframe'); f.sandbox='allow-scripts'; f.width=390; f.height=844; f.src=src; document.body.append(f); }''','./examples/'+kit+'.html')
                frame = page.frame_locator('iframe')
                canvas = frame.locator('canvas#game'); canvas.wait_for()
                game = canvas.element_handle().owner_frame()
                # Use DevTools evaluation directly: Playwright's string predicate polling
                # calls eval() inside the page, which is intentionally blocked by this CSP.
                assert game.evaluate("typeof window.__gameState === 'function'"), kit
                state = game.evaluate('window.__gameState()'); assert state['phase'] == 'title', (kit,state,errors)
                canvas.click(position={'x':180,'y':410})
                state = game.evaluate('window.__gameState()'); assert state['phase'] == 'playing', (kit,state,errors)
                assert game.evaluate("(()=>{try{return parent.document===document}catch{return 'isolated'}})()") == 'isolated'
                assert game.evaluate("document.title")
                assert (dest/kit/'dist/index.html').read_bytes() == page.request.get(base+'examples/'+kit+'.html').body()
                subprocess.run(['node',str(dest/'engine/cli.mjs'),'export-wechat',str(dest/kit)],check=True,stdout=subprocess.DEVNULL)
                project = json.loads((dest/kit/'wx-minigame/project.config.json').read_text(encoding='utf-8'))
                assert project['compileType']=='game' and project['appid']=='touristappid'
                print(kit, 'playing in sandbox; downloaded project rebuilt')
            assert not errors and not unexpected, (errors,unexpected)
            browser.close()
    finally:
        proc.terminate(); proc.wait(timeout=10)
