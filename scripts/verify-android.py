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
    icons = {
        'res/mipmap-xxxhdpi-v4/fortress.png': (root/'public/art/brand/stacked-192.png', 192),
        'res/drawable-nodpi-v4/fortress_layer.png': (root/'android/res/drawable-nodpi/fortress_layer.png', 432),
        'res/drawable-nodpi-v4/fortress_theme.png': (root/'android/res/drawable-nodpi/fortress_theme.png', 432),
    }
    for name, (source, side) in icons.items():
        data = z.read(name)
        assert data == source.read_bytes()
        assert data[16:24] == side.to_bytes(4, 'big') * 2
    assert {n for n in z.namelist() if n.startswith('res/') and not n.endswith('.xml')} == set(icons)
    assert b'requestPinShortcut' not in z.read('classes.dex')
    assert b'setComponentEnabledSetting' not in z.read('classes.dex')
    bundled = z.read('assets/underkeep-game.zip')
    with zipfile.ZipFile(io.BytesIO(bundled)) as pack:
        assert b'app-icon' not in pack.read('index.html')
if os.getenv('BUILD_TOOLS'):
    tool = Path(os.environ['BUILD_TOOLS']) / 'aapt2'
    def dump(kind, *args):
        return subprocess.check_output([tool, 'dump', kind, apk, *args], text=True)
    badging = dump('badging')
    assert f"name='online.underkeep.game' versionCode='{info['code']}' versionName='{info['version']}'" in badging
    assert "launchable-activity: name='online.underkeep.game.KeepActivity'" in badging
    compiled = dump('xmltree', '--file', 'AndroidManifest.xml')
    assert compiled.count('E: activity (') == 1 and 'activity-alias' not in compiled
    assert compiled.count('android.intent.category.LAUNCHER" (Raw:') == 1
    refs = [line for line in compiled.splitlines() if 'android:icon(' in line or 'android:roundIcon(' in line]
    assert len(refs) == 2 and all('=@0x7f010000' in line for line in refs)
    resources = dump('resources')
    assert 'resource 0x7f010000 mipmap/fortress' in resources
    assert resources.count(' mipmap/') == 1
    for api in (26,33):
        adaptive = f'res/mipmap-anydpi-v{api}/fortress.xml'
        layers = dump('xmltree', '--file', adaptive)
        assert 'E: foreground' in layers and 'E: background' in layers
        assert ('E: monochrome' in layers) == (api == 33)
        for part in ['color/ember','drawable/fortress_layer'] + (['drawable/fortress_theme'] if api == 33 else []):
            rid, = [line.split()[1] for line in resources.splitlines() if line.endswith(' ' + part)]
            assert '=@' + rid in layers
    print('Verified a single KeepActivity, the original icon ID, three PNGs and both Android icon definitions')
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
    version = os.getenv('UNDERKEEP_PREVIOUS_VERSION', '1.1.9') if previous else info['version']
    agent = 'Mobile WebView UnderkeepAPK/' + version
    if not previous or version in ('1.1.8', '1.1.9', '1.2.0', '1.2.1'):
        agent += ' UnderkeepLauncherInfo/1'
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
    assert page.locator('.eyebrow a[href="./launcher-info"]').count() == int('UnderkeepLauncherInfo/1' in agent)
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
    assert page.locator('.eyebrow a[href="./launcher-info"]').count() == int('UnderkeepLauncherInfo/1' in agent)
    assert 'pass 75' in label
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
    assert page.locator('#menu .release').text_content() == 'Pass 75'
    assert page.evaluate('window.__underkeep.restoredFromSave && window.__underkeep.gold===715')
    if previous:
        assert page.evaluate('window.__underkeep.wagersClosed && window.__underkeep.studySeconds===13')
    assert not failures, failures
    print('Offline APK resources, launch, save and resume from published game pack passed')
    browser.close()
