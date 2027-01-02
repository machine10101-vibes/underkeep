# Underkeep for Android

[Download Underkeep.apk](https://machine10101-vibes.github.io/underkeep/downloads/Underkeep-1.2.2.apk) or use **Download APK** on the [home page](https://machine10101-vibes.github.io/underkeep/). Requires Android 8.0 or higher, OpenGL ES 3 and a current Android System WebView with WebGL 2. Android may ask to allow installation from the browser.

The signed APK includes an offline copy of the home screen and game. The app uses its own local save storage, separate from the browser. Keep the app installed when upgrading to retain that save. The Back button opens the game menu. Use **Save & return home** to leave a dungeon.

## Launcher icon

Version 1.2.0 restores the original concrete `.KeepActivity` as the only launcher. Both `android:icon` and `android:roundIcon` use `@mipmap/fortress`, pinned to the original numeric ID `0x7f010000`. Keep that ID and activity name stable in future releases. The build uses a 192px PNG fallback, a color background and 432px PNG foreground on Android 8+, and a monochrome layer on Android 13+. No shortcut requests or component toggles are used.

Tap the version above the title to compare the PNG read from the installed APK with the result from Android's LauncherApps service. Android can mask or theme the icon. The check cannot read private cached images from a Home app. The information stays on the device. Some launchers may remove a Home tile linked to a retired activity alias. In that case, restore it from the drawer. Keep app and Home data intact.

## Automatic updates

The app checks the project's HTTPS Pages origin when opened, when returning to the foreground and every 20 minutes while active. Each Pages build generates a game ZIP and a manifest with SHA-256 checksums. An update is downloaded and checked in the background. The active game keeps its current resources until the next game launch or return home. An interrupted download leaves the existing snapshot intact. A failed startup can fall back to the embedded copy. The game runs at an isolated local HTTPS origin with file and content access disabled and no JavaScript bridge.

The Pages deployment is trusted to deliver game content. Protect write access to the repository and deployment branch. Changes to the Android shell require a new signed APK with an increased version code. The app automatically downloads the replacement, checks the digest, app ID, version code and signing certificate, then offers installation on the home screen. Android handles approval. Installation is optional and the game runs offline.

## Build and release

Use Node 22, Python 3, a JDK, Android SDK platform 35, Build Tools 35.0.0 and the zip command. Set ANDROID_HOME or override BUILD_TOOLS and ANDROID_JAR. Keep signing material outside the checkout. Set UNDERKEEP_KEYSTORE and UNDERKEEP_PASSWORD_FILE to absolute paths for the original PKCS12 key and password file. The alias is underkeep.

1. For native changes, increase versionCode and versionName in AndroidManifest.xml.
2. Run `npm ci` and `bash android/build.sh` from the repository root. The script verifies the signature and copies the APK into public/downloads.
3. Run `python3 scripts/verify-android.py`, `python3 scripts/verify-landing.py` and `python3 scripts/verify-gameplay.py` with Python Playwright and Chromium. CHROMIUM_PATH can point to a local Chromium executable.
4. Commit the signed APK with the native changes. The existing Pages workflow publishes the website, APK, game archive and android.json together when main changes. Routine game changes only require the normal website build.
5. Check the deployed download and launch on Android. For a native upgrade, test an in-place install over the previous release with a saved dungeon.

The v1.0.0 signer certificate SHA-256 is `f793d81bd7b6ac91a40bc3987196823d45065381729481fa4e8b72c9e9836568`.

For the launcher regression, run `bash scripts/verify-launcher-upgrade.sh emulator-5554` with the serial of a test emulator running a 1.0 or 1.1 release. The test installs over the existing APK, checks the UID, and verifies that KeepActivity resumes as the sole launcher. Inspect the drawer, Home and the on-device comparison separately.
