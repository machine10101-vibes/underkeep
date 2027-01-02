"""Run after npm run build with Playwright and Chromium, like verify-gameplay.py."""
import os
import tempfile
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright, expect

DIST = Path(__file__).resolve().parents[1] / 'dist'
HOME = 'http://localhost/underkeep/'

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),
                                 args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = browser.new_page(has_touch=True)
    errors, paths = [], []

    def serve(route):
        path = urlsplit(route.request.url).path.removeprefix('/underkeep/')
        paths.append(path)
        file = (DIST / (path or 'index.html')).resolve()
        if not file.is_relative_to(DIST) or not file.is_file():
            errors.append(path)
            return route.abort()
        route.fulfill(path=file)

    page.route('**/*', serve)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_default_timeout(90000)
    # Keep simulation ticks deterministic while exercising the real WebGL boot path.
    page.add_init_script("if (location.pathname.endsWith('/game.html')) window.requestAnimationFrame = () => 1")
    def check_brand():
        assert page.locator('link[rel="icon"]').get_attribute('href') == '/underkeep/art/brand/favicon.png'
        assert page.locator('link[rel="apple-touch-icon"]').get_attribute('href') == '/underkeep/art/brand/stacked-180.png'
        assert page.locator('link[rel="manifest"]').get_attribute('href') == '/underkeep/art/underkeep.webmanifest'
        assert page.locator('meta[property="og:image"]').get_attribute('content').endswith('/underkeep/underkeep-share.jpg')
    page.goto(HOME)
    check_brand()
    assert page.locator("#app-icon").count() == 0
    assert page.locator('h1 img').evaluate("img => img.naturalWidth && img.alt === 'Underkeep'")
    assert page.locator('.brand img').evaluate("img => img.naturalWidth > 0")
    page.evaluate('document.fonts.ready')
    for width, height in [(1440,900),(1280,720),(820,1180),(390,844),(320,568),(844,390)]:
        page.set_viewport_size(dict(width=width,height=height))
        assert page.evaluate('document.body.scrollWidth <= innerWidth')
        launch = page.locator('.launch')
        expect(launch).to_have_text('Play now')
        rect = launch.bounding_box()
        assert rect['y'] + rect['height'] <= height
        apk = page.locator('.apk')
        expect(apk).to_be_visible()
        rect = apk.bounding_box()
        assert rect and rect['x'] >= 0 and rect['x'] + rect['width'] <= width
        assert rect['y'] >= 0 and rect['y'] + rect['height'] <= height, rect
        expect(apk).to_have_attribute('href', './downloads/Underkeep-1.2.2.apk')
    # Browser-managed downloads bypass Playwright's request interception.
    with tempfile.TemporaryDirectory() as tmp:
        Path(tmp, 'underkeep').symlink_to(DIST, target_is_directory=True)
        handler = partial(SimpleHTTPRequestHandler, directory=tmp)
        with ThreadingHTTPServer(('127.0.0.1', 0), handler) as server:
            Thread(target=server.serve_forever, daemon=True).start()
            try:
                phone = browser.new_page(has_touch=True, viewport=dict(width=390, height=844))
                phone.goto(f'http://127.0.0.1:{server.server_port}/underkeep/')
                with phone.expect_download() as download:
                    phone.tap('.apk')
                assert download.value.suggested_filename == 'Underkeep-1.2.2.apk'
                assert download.value.path().read_bytes() == (DIST / 'downloads' / 'Underkeep.apk').read_bytes()
                phone.close()
            finally:
                server.shutdown()
    print('Android download matches signed build', flush=True)
    assert not any(path.startswith('assets/game-') for path in paths)
    print('Layout and deferred game loading passed', flush=True)
    page.set_viewport_size(dict(width=390,height=844))
    page.tap('#gallery')
    for i in range(4):
        page.locator('#preview').evaluate('img => img.decode()')
        expect(page.locator('#count')).to_have_text(f'{i+1} / 4')
        page.keyboard.press('ArrowRight')
    page.tap('#prev')
    expect(page.locator('#count')).to_have_text('4 / 4')
    page.keyboard.press('Escape')
    for i in range(3):
        page.locator('.features button').nth(i).tap()
        expect(page.locator('#count')).to_have_text(f'{i+1} / 3')
        page.tap('#close')
    page.tap('#controls')
    expect(page.locator('#bindings')).to_be_visible()
    page.tap('#close')
    page.tap('#audio')
    expect(page.locator('#audio')).to_have_attribute('aria-pressed','false')
    print('Guide, gallery, controls and audio passed', flush=True)
    page.tap('.launch')
    page.wait_for_url(HOME+'game.html')
    page.wait_for_function('!!window.__underkeep',polling=200)
    check_brand()
    assert page.locator('.boot-crest').evaluate('img => img.naturalWidth > 0')
    assert page.locator('#overlay-title').evaluate("el => getComputedStyle(el).backgroundImage.includes('underkeep.webp')")
    assert page.evaluate('window.__underkeep.audio.isMuted()')
    page.evaluate("document.querySelector('#overlay-btn').click()")
    page.evaluate("document.querySelector('#btn-menu').click()")
    assert page.locator('#menu-home').is_visible()
    page.evaluate("""window.write = Storage.prototype.setItem;
        Storage.prototype.setItem = () => { throw new Error('storage unavailable'); };
        document.querySelector('#menu-home').click();""")
    assert 'failed' in page.locator('#menu-home').inner_text()
    page.evaluate("""Storage.prototype.setItem = window.write;
        window.__underkeep.gold = 717;
        document.querySelector('#menu-home').click()""")
    page.wait_for_url(HOME)
    expect(launch).to_have_text('Continue')
    expect(page.locator('.intro .saved')).to_contain_text('717 gold')
    expect(page.locator('#audio')).to_have_attribute('aria-pressed','false')
    page.set_viewport_size(dict(width=1280,height=720))
    page.click('.launch')
    page.wait_for_function('!!window.__underkeep',polling=200)
    assert page.evaluate('window.__underkeep.gold === 717 && window.__underkeep.restoredFromSave')
    page.evaluate("window.__underkeep.gold = 2500; window.__underkeep.checkMissionWin()")
    page.goto(HOME)
    expect(launch).to_have_text('View result')
    expect(page.locator('small').first).to_have_text('Victory')
    page.click('.launch')
    page.wait_for_function('!!window.__underkeep',polling=200)
    assert page.locator('#overlay-title').text_content() == 'Victory — Gold'
    with page.expect_navigation():
        page.evaluate("document.querySelector('#overlay-btn').click()")
    page.wait_for_function('!!window.__underkeep',polling=200)
    assert page.evaluate("""!window.__underkeep.restoredFromSave && !window.__underkeep.gameOver &&
        !localStorage.getItem('underkeep-save-v1') && !localStorage.getItem('underkeep-save-v1-previous')""")
    print('Completed run, landing result, victory and clean restart passed')
    assert not errors, errors
    print('Launch, failed save protection, return home and resume passed')
    browser.close()
