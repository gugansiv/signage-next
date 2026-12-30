#!/usr/bin/env bash
# Fail before publication if this file cannot update the existing Chromebook app.
set -euo pipefail
cd "$(dirname "$0")"
: "${BT:?Set BT to Android SDK build-tools/35.0.0}"
apk=${1:-Signage.apk}
cert=c12517bd468ae930dfe331649597fd197970701210410beb50ad76c389fd9c2c
report=$("$BT/apksigner" verify --verbose --print-certs "$apk")
grep -Fxq 'Number of signers: 1' <<<"$report"
grep -Fxq "Signer #1 certificate SHA-256 digest: $cert" <<<"$report"
"$BT/zipalign" -c 4 "$apk"
info=$("$BT/aapt" dump badging "$apk")
version=$(sed -n 's/.*android:versionCode="\([0-9]*\)".*/\1/p' AndroidManifest.xml)
[[ "$version" -gt 2 ]]
grep -Fq "package: name='uk.co.bonappetitcafe.signage.chromebook' versionCode='$version'" <<<"$info"
grep -Fq "launchable-activity: name='uk.co.bonappetitcafe.signage.chromebook.Player'" <<<"$info"
grep -Fq "sdkVersion:'23'" <<<"$info"
for file in assets/android-player.html assets/android-player.js classes.dex; do
  unzip -tq "$apk" "$file"
done
echo 'Verified signature, package, launch activity, version, minimum SDK and offline assets.'
