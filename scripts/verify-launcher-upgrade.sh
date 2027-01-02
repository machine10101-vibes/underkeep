#!/usr/bin/env bash
# Exercise a signed, in-place upgrade on a test emulator with an older Underkeep release installed.
# Never uninstall or clear data. Pass the emulator serial as the first argument.
set -euo pipefail
cd "$(dirname "$0")/.."
serial=${1:?Pass the test emulator serial}
device() { adb -s "$serial" "$@"; }
[[ "$(device shell getprop ro.kernel.qemu | tr -d '\r')" == 1 ]] || {
  echo 'This test installs a real APK. Use a test emulator.' >&2
  exit 1
}
pkg=online.underkeep.game
query() {
  device shell cmd package query-activities --brief -a android.intent.action.MAIN \
    -c android.intent.category.LAUNCHER -p "$pkg" | tr -d '\r' | sed -n "s|^ *$pkg/||p"
}
snapshot() {
  device shell dumpsys package "$pkg" | tr -d '\r' | grep -E 'userId=|versionName='
}
before=$(snapshot)
echo "$before"
grep -Eq 'versionName=1\.(0\.0|1\.[0-9]|2\.[01])$' <<< "$before"
original=$(query)
case "$original" in
  .KeepActivity|.UnderkeepLauncher|.UnderkeepAppLauncher|.DungeonHeart) ;;
  *) echo "Unexpected launcher before update: $original" >&2; exit 1;;
esac
device install --no-streaming -r public/downloads/Underkeep.apk
after=$(snapshot)
echo "$after"
grep -Fq 'versionName=1.2.2' <<< "$after"
id=$(grep 'userId=' <<< "$before")
[[ -n "$id" && "$id" == "$(grep 'userId=' <<< "$after")" ]]
entry=$(query)
[[ $entry == .KeepActivity ]]
# Launch the resolved component, as a drawer does. An implicit start via -p
# requires CATEGORY_DEFAULT, which a MAIN/LAUNCHER filter does not need.
device shell am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n "$pkg/$entry"
for i in {1..45}; do
  if device shell dumpsys activity activities | grep -F 'mResumedActivity' | grep -F "$pkg/.KeepActivity"; then
    [[ $(query) == .KeepActivity ]]
    echo "The original KeepActivity is resumed and is the only launcher."
    exit 0
  fi
  sleep 2
done
echo 'The launcher did not resume KeepActivity.' >&2
exit 1
