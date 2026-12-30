"""Verify the actual signed APK's shell against a simulated paired WebView."""
from pathlib import Path
import os
from zipfile import ZipFile
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

base = Path(__file__).resolve().parents[2] / 'public'
with ZipFile(base/'downloads/ligera-player.apk') as apk, sync_playwright() as runtime:
    browser = runtime.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    for host in ['studio.bonappetitcafe.co.uk', 'chromebook-player.ligerasynergy.co.uk']:
        page = browser.new_page(service_workers='block')
        page.set_default_timeout(5000)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.add_init_script("""if (!localStorage.screenPair) localStorage.screenPair=JSON.stringify({id:'demo',key:'fixture'});""")
        offline = False
        def handle(r):
            path = urlsplit(r.request.url).path
            if path in ['/android-player.html', '/android-player.js']:
                return r.fulfill(body=apk.read('assets'+path),content_type='text/html' if path.endswith('html') else 'application/javascript')
            if offline:
                return r.abort()
            if path == '/api/feed':
                assert r.request.headers.get('x-screen-key') == 'fixture'
                return r.fulfill(json=dict(revision='one',items=[dict(id='1',mime='image/png',duration=10,url='https://'+host+'/poster.png',contentKey='image1')],display=dict(loop=True)))
            if path == '/poster.png':
                return r.fulfill(path=base/'player-192.png')
            return r.fulfill(json={})
        page.route('**/*',handle)
        page.goto('https://'+host+'/android-player.html')
        page.wait_for_function('!!localStorage.studioOfflineLoop')
        offline = True
        page.reload()
        page.wait_for_function("""[...document.querySelectorAll('main img')].some(i=>i.naturalWidth && i.src.startsWith('blob:') && i.style.opacity !== '0')""")
        assert not errors, errors
        print(host, 'paired shell and cached restart passed')
        page.close()
    browser.close()
