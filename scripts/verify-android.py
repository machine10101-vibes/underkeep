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
    # The launcher gets the original, complete color image. No XML indirection,
    # stale vectors, alternate bitmap densities, or shortcut-specific art.
    icons = [n for n in z.namelist() if n.startswith('res/mipmap')]
    assert len(icons) == 1 and icons[0].endswith('/dungeon_heart.png'), icons
    logo = z.read(icons[0])
    assert logo == (root/'public/art/brand/stacked.png').read_bytes()
    assert logo[16:24] == (512).to_bytes(4, 'big') * 2
    assert b'requestPinShortcut' not in z.read('classes.dex')
    bundled = z.read('assets/underkeep-game.zip')
    with zipfile.ZipFile(io.BytesIO(bundled)) as pack:
        assert b'app-icon' not in pack.read('index.html')
if os.getenv('BUILD_TOOLS'):
    tool = Path(os.environ['BUILD_TOOLS']) / 'aapt2'
    def dump(kind, *args):
        return subprocess.check_output([tool, 'dump', kind, apk, *args], text=True)
    badging = dump('badging')
    assert f"name='online.underkeep.game' versionCode='{info['code']}' versionName='{info['version']}'" in badging
    assert f"application: label='Underkeep' icon='{icons[0]}'" in badging
    activities = [line for line in badging.splitlines() if line.startswith('launchable-activity:')]
    assert len(activities) == 1 and "name='online.underkeep.game.UnderkeepAppLauncher'" in activities[0]
    assert f"icon='{icons[0]}'" in activities[0]
    compiled = dump('xmltree', '--file', 'AndroidManifest.xml')
    assert compiled.count('android.intent.category.LAUNCHER" (Raw:') == 1
    assert 'E: activity-alias' not in compiled
    assert 'android.intent.action.MY_PACKAGE_REPLACED' in compiled and '".LauncherRefresh"' in compiled
    resources = dump('resources')
    icon, = [line.split()[1] for line in resources.splitlines() if ' mipmap/dungeon_heart' in line]
    assert icon not in ('0x7f030000', '0x7f030001', '0x7f030010')
    refs = [line for line in compiled.splitlines() if 'android:icon(' in line or 'android:roundIcon(' in line]
    assert len(refs) == 3 and all('=@' + icon in line for line in refs)
    print('Verified direct application, round and launcher logo, original PNG bytes and update receiver')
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
    version = os.getenv('UNDERKEEP_PREVIOUS_VERSION', '1.1.6') if previous else info['version']
    agent = 'Mobile WebView UnderkeepAPK/' + version
    if version in ('1.1.4', '1.1.5'):
        agent += ' UnderkeepIcon/1'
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
    if not previous:
        assert page.locator('#app-icon').count() == 0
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
    assert page.locator('#app-icon, a[href="./app-icon"]').count() == 0
    assert page.locator('.actions a:visible').count() == 1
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
