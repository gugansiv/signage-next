"""Run against the Vite output. All requests, including pairing, stay local."""
import os
import time
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
DIST = Path(os.environ.get("STUDIO_DIST", ROOT / "dist"))
APK = 'https://studio.bonappetitcafe.co.uk/downloads/ligera-player.apk'
ORIGIN = 'https://studio.test'


def route(r):
    path = urlsplit(r.request.url).path
    if path == '/api/kiosk':
        return r.fulfill(json=dict(code='DUMMY432', ticket='private', expires=int(time.time()*1000)+600000))
    if path.startswith('/api/'):
        return r.fulfill(json={})
    asset = {'/tv':'player.html', '/':'index.html'}.get(path, path.lstrip('/'))
    if r.request.url.startswith(ORIGIN+'/') and (DIST / asset).is_file():
        return r.fulfill(path=str(DIST / asset))
    return r.abort()


def check(browser, path, width, height):
    page = browser.new_page(service_workers='block', viewport=dict(width=width, height=height))
    page.set_default_timeout(6000)
    page.route('**/*',route)
    page.goto(ORIGIN + path)
    page.add_script_tag(path=str(ROOT / 'node_modules/jsqr/dist/jsQR.js'))
    def decode(selector):
        return page.locator(selector).evaluate("""canvas => {
            const { width, height } = canvas;
            const px = canvas.getContext('2d').getImageData(0,0,width,height);
            return jsQR(px.data, width, height)?.data;
        }""")
    page.locator('.apk-file').wait_for()
    assert page.locator('.apk-file').get_attribute('href') == APK
    assert page.locator('.apk-checksum').get_attribute('href') == APK+'.sha256'
    assert not page.locator('.apk-scan').is_visible()
    page.get_by_role('button', name='Show download QR').click()
    page.locator('.apk-scan canvas').wait_for()
    assert decode('.apk-scan canvas') == APK
    if path == '/tv':
        page.locator('.pair-card canvas').wait_for()
        assert decode('.pair-card canvas') == ORIGIN+'/#connect=DUMMY432'
        assert page.locator('#tv-code').inner_text() == 'DUMM-Y432'
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert page.locator('.apk-install').evaluate('s => s.scrollWidth <= s.clientWidth')
    page.get_by_role('button', name='Hide download QR').click()
    assert not page.locator('.apk-scan').is_visible()
    page.close()
    print(path,width,height,'passed')


with sync_playwright() as runtime:
    chrome = runtime.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    for viewport in [(360,740),(1280,720)]:
        for path in ['/', '/tv']:
            check(chrome,path,*viewport)
    chrome.close()
