"""Inspect the APK and run its embedded game on a simulated local WebView origin."""
from pathlib import Path
import hashlib, io, json, mimetypes, os, subprocess, tempfile, zipfile
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
dist = root / 'dist'
info = json.loads((dist/'android.json').read_text())
apk = dist/'downloads/Underkeep.apk'
assert hashlib.sha256(apk.read_bytes()).hexdigest() == info['apk']
assert apk.read_bytes() == apk.with_name(f"Underkeep-{info['version']}.apk").read_bytes()
with zipfile.ZipFile(apk) as z:
    assert z.testzip() is None and 'classes.dex' in z.namelist()
    assert {'res/mipmap-anydpi-v26/underkeep_stacked.xml', 'res/mipmap-anydpi-v33/underkeep_stacked.xml',
            'res/drawable/keep_background.xml'} <= set(z.namelist())
    # aapt2 can add version qualifiers and recompress the PNGs.
    def check_icon(prefix, filename, size):
        paths = [n for n in z.namelist() if n.startswith('res/' + prefix) and n.endswith('/' + filename)]
        assert len(paths) == 1, paths
        png = z.read(paths[0])
        assert png.startswith(bytes.fromhex('89504e470d0a1a0a')) and png[16:24] == size.to_bytes(4, 'big') * 2, paths
    for layer in ('keep_foreground.png', 'keep_mono.png'):
        check_icon('drawable-xxxhdpi', layer, 432)
    check_icon('mipmap-nodpi', 'shortcut_art.png', 256)
    for density, size in [('mdpi', 48), ('hdpi', 72), ('xhdpi', 96), ('xxhdpi', 144), ('xxxhdpi', 192)]:
        check_icon('mipmap-' + density, 'underkeep_stacked.png', size)
    bundled = z.read('assets/underkeep-game.zip')
if os.getenv('BUILD_TOOLS'):
    tool = Path(os.environ['BUILD_TOOLS']) / 'aapt2'
    badging = subprocess.check_output([tool, 'dump', 'badging', apk], text=True)
    assert f"versionCode='{info['code']}' versionName='{info['version']}'" in badging
    assert badging.count("launchable-activity:") == 1
    assert "launchable-activity: name='online.underkeep.game.UnderkeepLauncher'" in badging
    compiled = subprocess.check_output([tool, 'dump', 'xmltree', apk, '--file', 'AndroidManifest.xml'], text=True)
    assert compiled.count('android.intent.category.LAUNCHER" (Raw:') == 1
    assert 'activity-alias' in compiled and '".KeepActivity"' in compiled
    assert 'targetActivity' in compiled and '".UnderkeepLauncher"' in compiled
    resources = subprocess.check_output([tool, 'dump', 'resources', apk], text=True)
    logo = next(line.split()[1] for line in resources.splitlines() if ' mipmap/underkeep_stacked' in line)
    assert logo != '0x7f030000', "Do not reuse the old launcher icon ID"
    assert all('@' + logo in line for line in compiled.splitlines()
               if 'android:icon(' in line or 'android:roundIcon(' in line)
    for label in ('application:', 'launchable-activity:'):
        line = next(line for line in badging.splitlines() if line.startswith(label))
        assert 'underkeep_stacked' in line, line
download = (dist/'underkeep-game.zip').read_bytes()
assert hashlib.sha256(download).hexdigest() == info['game']
with tempfile.TemporaryDirectory() as tmp:
    subprocess.run(['javac', '--release', '8', '-d', tmp, root/'android/src/GamePack.java',
                    root/'android/test/PackTest.java'], check=True)
    subprocess.run(['java', '-cp', tmp, 'online.underkeep.game.PackTest',
                    dist/'underkeep-game.zip', info['game'], tmp], check=True)
HOME = 'https://appassets.androidplatform.net/underkeep/'
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),
                                 args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    previous = os.getenv('UNDERKEEP_PREVIOUS_PACK')
    # Both APK 1.1.4 and 1.1.5 expose the native launcher icon preview.
    version = '1.1.4' if previous else info['version']
    agent = 'Mobile WebView UnderkeepAPK/' + version + ' UnderkeepIcon/1'
    page = browser.new_page(user_agent=agent, has_touch=True, viewport={'width':844, 'height':390})
    page.set_default_timeout(120000)
    failures = []
    page.on('pageerror', lambda error: failures.append(str(error)))
    page.add_init_script("window.requestAnimationFrame = () => 1")
    # Can also simulate a device already running a previously downloaded game pack.
    snapshot = zipfile.ZipFile(previous if previous else io.BytesIO(bundled))
    def serve(route):
        url = route.request.url
        name = urlsplit(url).path.removeprefix('/underkeep/') or 'index.html'
        if not url.startswith(HOME) or name not in snapshot.namelist():
            failures.append(url)
            return route.abort()
        route.fulfill(body=snapshot.read(name), content_type=mimetypes.guess_type(name)[0] or 'application/octet-stream')
    page.route('**/*', serve)
    page.goto(HOME)
    assert page.locator('.apk').is_hidden()
    page.evaluate("document.querySelector('.launch').click()")
    page.wait_for_url(HOME+'game.html')
    page.wait_for_function("!!window.__underkeep",polling=200)
    page.evaluate("""window.__underkeep.hud.hideOverlay();
        window.__underkeep.gold=715;
        window.__underkeep.wagersClosed=true;
        window.__underkeep.studySeconds=13;
        document.querySelector('#menu-home').click()""")
    page.wait_for_url(HOME)
    snapshot = zipfile.ZipFile(io.BytesIO(download))
    page.reload()
    label = page.locator('.eyebrow').inner_text().lower()
    assert 'pass 73' in label
    assert 'apk ' + version in label, label
    icon_link = page.locator('#app-icon')
    assert icon_link.is_visible()
    assert icon_link.get_attribute('href') == './app-icon'
    assert icon_link.locator('img').evaluate('img => img.naturalWidth === 512')
    assert page.locator('.apk').is_hidden()
    assert page.locator('.launch').inner_text().lower() == 'continue'
    assert page.locator('.brand img').evaluate('img => img.naturalWidth === 512')
    assert page.locator('h1 img').evaluate('img => img.naturalWidth === 1600')
    page.evaluate("document.querySelector('.launch').click()")
    page.wait_for_url(HOME+'game.html')
    page.wait_for_function("!!window.__underkeep",polling=200)
    assert page.locator('#menu .release').text_content() == 'Pass 73'
    assert page.evaluate('window.__underkeep.restoredFromSave && window.__underkeep.gold===715')
    if previous:
        assert page.evaluate('window.__underkeep.wagersClosed && window.__underkeep.studySeconds===13')
    assert not failures, failures
    print('Offline APK resources, launch, save and resume from published game pack passed')
    browser.close()
