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
    adaptive = 'res/mipmap-anydpi-v26/dungeon_heart.xml'
    assert z.read(adaptive) == z.read('res/mipmap-anydpi-v26/icon.xml')
    logo = z.read('res/mipmap-nodpi-v4/dungeon_heart.png')
    assert logo == (root/'public/art/brand/stacked.png').read_bytes()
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
    aliases = compiled.split('E: activity-alias ')[1:]
    assert len(aliases) == 4
    for section, name in zip(aliases[2:], ('KeepActivity', 'UnderkeepLauncher')):
        assert f'".{name}"' in section and '".GameActivity"' in section
        assert 'android.intent.category.LAUNCHER' not in section

    for section, name, enabled in zip(aliases, ('UnderkeepAppLauncher','DungeonHeart'), ('true','false')):
        assert f'".{name}"' in section and '".GameActivity"' in section
        assert any('android:enabled(' in line and line.endswith('=' + enabled) for line in section.splitlines())
        assert 'android.intent.category.LAUNCHER"' in section and 'android.intent.action.MAIN"' in section
    assert 'android.intent.action.MY_PACKAGE_REPLACED' not in compiled
    resources = dump('resources')
    icon, = [line.split()[1] for line in resources.splitlines() if ' mipmap/dungeon_heart' in line]
    assert icon == '0x7f030020'
    # Verify compiled resource resolution, including original installs and the
    # icon path used in the 1.1.6 adaptive build.
    for old in ('0x7f010000 drawable/heart', '0x7f030000 mipmap/ic_launcher',
                '0x7f030001 mipmap/underkeep_stacked', '0x7f030002 mipmap/underkeep_logo'):
        assert 'resource ' + old + '\n      () @mipmap/dungeon_heart' in resources
    assert 'resource 0x7f030010 mipmap/icon' in resources
    layers = dump('xmltree', '--file', adaptive)
    for slot in ('0x7f030011', '0x7f030012', '0x7f030013'):
        assert '=@' + slot in layers
    refs = [line for line in compiled.splitlines() if 'android:icon(' in line or 'android:roundIcon(' in line]
    assert len(refs) == 2 and all('=@' + icon in line for line in refs)
    print('Verified historic icon IDs, adaptive and legacy artwork, exact PNG and launcher registration')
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
    version = os.getenv('UNDERKEEP_PREVIOUS_VERSION', '1.1.7') if previous else info['version']
    agent = 'Mobile WebView UnderkeepAPK/' + version
    if not previous:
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
    assert page.locator('.eyebrow a[href="./launcher-info"]').count() == (0 if previous else 1)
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
    assert page.locator('.eyebrow a[href="./launcher-info"]').count() == (0 if previous else 1)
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
