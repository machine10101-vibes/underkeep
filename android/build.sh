#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tools="${BUILD_TOOLS:-${ANDROID_HOME:-}/build-tools/35.0.0}"
platform="${ANDROID_JAR:-${ANDROID_HOME:-}/platforms/android-35/android.jar}"
: "${UNDERKEEP_KEYSTORE:?Use the private Underkeep PKCS12 file}"
: "${UNDERKEEP_PASSWORD_FILE:?Use the private keystore password file}"
out=android/out
mkdir -p "$out"
out=$(mktemp -d "$out/release.XXXXXX")
mkdir -p "$out"/{classes,assets,dex}
npm run build
cp dist/underkeep-game.zip "$out/assets/"
# Keep the first release's numeric icon ID. Both launcher forms inherit it.
cp -R android/res "$out/res"
mkdir -p "$out/res/mipmap-xxxhdpi"
cp public/art/brand/stacked-192.png "$out/res/mipmap-xxxhdpi/fortress.png"
"$tools/aapt2" compile --no-crunch --dir "$out/res" -o "$out/res.zip"
"$tools/aapt2" link --stable-ids android/icon-ids.txt --java "$out/generated" -o "$out/base.apk" -I "$platform" --manifest android/AndroidManifest.xml -A "$out/assets" "$out/res.zip"
javac --release 8 -classpath "$platform" -d "$out/classes" android/src/*.java "$out"/generated/online/underkeep/game/R.java
"$tools/d8" --min-api 26 --lib "$platform" --output "$out/dex" "$out"/classes/online/underkeep/game/*.class
zip -q -j "$out/base.apk" "$out/dex/classes.dex"
"$tools/zipalign" -f 4 "$out/base.apk" "$out/aligned.apk"
"$tools/apksigner" sign --ks "$UNDERKEEP_KEYSTORE" --ks-key-alias underkeep \
  --ks-pass "file:$UNDERKEEP_PASSWORD_FILE" --v4-signing-enabled false \
  --out "$out/Underkeep.apk" "$out/aligned.apk"
"$tools/apksigner" verify --verbose --print-certs "$out/Underkeep.apk" | tee "$out/verification.txt"
grep -Fxq "Signer #1 certificate SHA-256 digest: f793d81bd7b6ac91a40bc3987196823d45065381729481fa4e8b72c9e9836568" "$out/verification.txt"
unzip -p "$out/Underkeep.apk" 'res/mipmap-xxxhdpi*/fortress.png' | cmp - public/art/brand/stacked-192.png
unzip -p "$out/Underkeep.apk" 'res/drawable-nodpi*/fortress_layer.png' | cmp - android/res/drawable-nodpi/fortress_layer.png
"$tools/aapt2" dump badging "$out/Underkeep.apk" > "$out/badging.txt"
grep -q "^launchable-activity: name='online.underkeep.game.KeepActivity'" "$out/badging.txt"
"$tools/aapt2" dump resources "$out/Underkeep.apk" > "$out/resources.txt"
grep -q 'resource 0x7f010000 mipmap/fortress$' "$out/resources.txt"
mkdir -p public/downloads dist/downloads
cp "$out/Underkeep.apk" public/downloads/
cp "$out/Underkeep.apk" dist/downloads/
python3 scripts/android-pack.py
