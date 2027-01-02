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
    adaptive = 'res/mipmap-anydpi-v26/icon.xml'
    assert adaptive in z.namelist()
    assert not any('shortcut_art' in name or 'underkeep_stacked' in name for name in z.namelist())
    assert b'requestPinShortcut' not in z.read('classes.dex')
    # Lossless WebP assets should survive aapt2 byte for byte. Cover the fallback
    # and every adaptive layer in the default folder and all five densities.
    layers = ('icon', 'icon_background', 'icon_foreground', 'icon_monochrome')
    for density, size in [('',192), ('-mdpi',48), ('-hdpi',72), ('-xhdpi',96),
                          ('-xxhdpi',144), ('-xxxhdpi',192)]:
        folder = 'mipmap' + density
        for layer in layers:
            filename = layer + '.webp'
            paths = [n for n in z.namelist() if n in (f'res/{folder}/{filename}', f'res/{folder}-v4/{filename}')]
            assert len(paths) == 1, (folder, filename)
            data = z.read(paths[0])
            assert data == (root/'android/res'/folder/filename).read_bytes()
            assert data[8:16] == b'WEBPVP8L' and data[20] == 0x2f
            dims = int.from_bytes(data[21:25], 'little')
            side = size if layer == 'icon' else size * 108 // 48
            assert (dims & 16383) + 1 == ((dims >> 14) & 16383) + 1 == side, paths
    bundled = z.read('assets/underkeep-game.zip')
    with zipfile.ZipFile(io.BytesIO(bundled)) as pack:
        assert b'app-icon' not in pack.read('index.html')
if os.getenv('BUILD_TOOLS'):
    tool = Path(os.environ['BUILD_TOOLS']) / 'aapt2'
    def dump(kind, *args):
        return subprocess.check_output([tool, 'dump', kind, apk, *args], text=True)
    badging = dump('badging')
    assert f"name='online.underkeep.game' versionCode='{info['code']}' versionName='{info['version']}'" in badging
    assert f"application: label='Underkeep' icon='{adaptive}'" in badging
    compiled = dump('xmltree', '--file', 'AndroidManifest.xml')
    # aapt2 badging may omit launchable-activity for an activity-alias.
    assert compiled.count('android.intent.category.LAUNCHER" (Raw:') == 1
    launcher, = [a for a in compiled.split('E: activity-alias ')[1:] if 'android.intent.category.LAUNCHER' in a]
    assert '".UnderkeepAppLauncher"' in launcher and '".UnderkeepActivity"' in launcher
    assert 'android.intent.action.MAIN' in launcher and 'android.intent.category.DEFAULT' in launcher
    assert '".KeepActivity"' in compiled and '".UnderkeepLauncher"' in compiled
    resources = dump('resources')
    ids = {line.split()[2]: line.split()[1] for line in resources.splitlines() if line.strip().startswith('resource ')}
    icon = ids['mipmap/icon']
    assert icon not in ('0x7f030000', '0x7f030001')
    assert compiled.count('android:icon(') == 1 and 'android:roundIcon(' not in compiled
    assert '=@' + icon in compiled.split('E: activity ')[0]
    xml = dump('xmltree', '--file', adaptive)
    for part in ('foreground','background','monochrome'):
        element = xml.split('E: ' + part + ' ')[1].split('E: ')[0]
        assert '=@' + ids['mipmap/icon_' + part] in element
    print('Verified launcher alias, application icon and 24 packaged launcher resources')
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
    version = '1.1.5' if previous else info['version']
    agent = 'Mobile WebView UnderkeepAPK/' + version
    if previous:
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
