#!/usr/bin/env bash
# Exercise a signed, in-place upgrade on a test emulator with 1.1.7 or 1.1.8 installed.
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
grep -Eq 'versionName=1\.1\.[78]$' <<< "$before"
original=$(query)
[[ "$original" == .UnderkeepAppLauncher || "$original" == .DungeonHeart ]]
device install --no-streaming -r public/downloads/Underkeep.apk
after=$(snapshot)
echo "$after"
grep -Fq 'versionName=1.1.9' <<< "$after"
id=$(grep 'userId=' <<< "$before")
[[ -n "$id" && "$id" == "$(grep 'userId=' <<< "$after")" ]]
device shell am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -p "$pkg"
for i in {1..40}; do
  active=$(query)
  if [[ "$active" == "$original" ]]; then
    echo "Only $pkg/$active resolves after first launch"
    exit 0
  fi
  sleep 3
done
echo "Unexpected launcher list after update: $active" >&2
exit 1
