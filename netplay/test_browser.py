# SPDX-License-Identifier: GPL-3.0-or-later
"""Browser UI/transport test with a synthetic core, not a PS2 or game test."""
import asyncio
import os
import re
from pathlib import Path
from aiohttp import web
from playwright.async_api import async_playwright
from server import make_app

WEB = Path(__file__).resolve().parents[1] / "pcsx2-wasm" / "web"
MOCK = """
let active=false, queue=[], consumed=0;
const bios = new Uint8Array([1,2,3,4]);
const disc = new File([new Uint8Array([5,6,7,8])],'test.dat');
window.EliteOnline.bind({
  files:()=>({disc,bios,build:'elite-v04-score-dev'}),
  matches:()=>true, unlock:()=>{}, enable:()=>true,
  boot:()=>{active=true}, stop:()=>{active=false},
  state:()=>active?2:0, consumed:()=>consumed,
  waiting:()=>queue.length===0, checkpoint:()=>({f:0,h:0}), scoreEnable:()=>{}, scoreSample:()=>((Math.floor(consumed/30)<<14)|0)>>>0,
  push:(f,v)=>{queue.push({f,v});return true}, sample:()=>Array(25).fill(0),
  selectBios:()=>{}, selectDisc:()=>{}, fileStatus:()=>'Arquivos simulados'
});
setInterval(()=>{if(active&&queue.length){queue.shift();consumed++}},16);
"""
async def main():
    app=make_app()
    section=re.search(r'<section id="elite-panel".*?</section>', (WEB/'index.html').read_text(), re.S).group()
    async def fixture(request):
        return web.Response(text=f'<html><head><link rel="stylesheet" href="/elite-online.css"></head><body><a id="elite-online-link"></a>{section}<script src="/elite-online.js"></script><script>{MOCK}</script></body></html>',content_type='text/html')
    app.router.add_get('/',fixture)
    app.router.add_get('/elite-online.js',lambda _:web.FileResponse(WEB/'elite-online.js'))
    app.router.add_get('/elite-online.css',lambda _:web.FileResponse(WEB/'elite-online.css'))
    runner=web.AppRunner(app)
    await runner.setup()
    site=web.TCPSite(runner,'127.0.0.1',8765)
    await site.start()
    try:
        async with async_playwright() as p:
            browser=await p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox'])
            a,b=await browser.new_page(),await browser.new_page()
            errors=[]
            for page in (a,b):
                page.on('pageerror',lambda e:errors.append(str(e)))
                await page.goto('http://127.0.0.1:8765/?online=1')
            await a.locator('#elite-create').click()
            await a.wait_for_function("document.querySelector('#elite-code').textContent.length===6")
            code=await a.locator('#elite-code').inner_text()
            await b.locator('#elite-invite').fill(code)
            await b.locator('#elite-join').click()
            await b.wait_for_function("document.querySelector('#elite-port').textContent==='Controle 2'")
            await a.locator('#elite-ready').click()
            await a.wait_for_timeout(250)
            assert await a.locator('#elite-frames').inner_text()=='0', 'started before second ready'
            await b.locator('#elite-ready').click()
            for page in (a,b):
                await page.wait_for_function("Number(document.querySelector('#elite-frames').textContent)>20",timeout=10000)
            pa,pb=[int(await page.locator('#elite-frames').inner_text()) for page in (a,b)]
            assert abs(pa-pb)<=10,(pa,pb)
            await a.locator('#elite-leave').click()
            await b.wait_for_function("document.querySelector('#elite-status').textContent.includes('Recarregue')")
            assert not errors,errors
            print('Browser UI and relay with mock core: OK',pa,pb)
            await browser.close()
    finally:
        await runner.cleanup()

if __name__=='__main__':
    asyncio.run(main())
