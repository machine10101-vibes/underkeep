"""Publish a reproducible offline game snapshot alongside every Pages release."""
import hashlib
import json
import shutil
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
dist = root / 'dist'
pack = dist / 'underkeep-game.zip'
apk = dist / 'downloads' / 'Underkeep.apk'
manifest = ElementTree.parse(root / 'android/AndroidManifest.xml').getroot()
android = '{http://schemas.android.com/apk/res/android}'
with ZipFile(pack, 'w') as z:
    files = [dist / p for p in ['game.html', 'index.html']]
    for folder in ('art', 'assets'):
        files.extend(sorted((dist / folder).rglob('*')))
    for file in files:
        if file.is_file():
            entry = ZipInfo(file.relative_to(dist).as_posix())
            z.writestr(entry, file.read_bytes(), compress_type=ZIP_DEFLATED)

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

meta = dict(format=1, game=digest(pack), code=int(manifest.get(android+'versionCode')),
            version=manifest.get(android+'versionName'))
if apk.is_file():
    meta['apk'] = digest(apk)
    # Keep the stable path for older auto-updaters and a unique URL for manual installs.
    shutil.copyfile(apk, apk.with_name("Underkeep-" + meta["version"] + ".apk"))
(dist / 'android.json').write_text(json.dumps(meta, indent=2)+'\n')
print('Android release', meta)
