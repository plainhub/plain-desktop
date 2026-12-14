#!/bin/bash
# Build the independent HAL installer without writing to /Library or restarting audio.
set -euo pipefail
cd "$(dirname "$0")"
: "${1:?Pass a build output directory}"
mkdir -p "$1"
out="$(cd "$1" && pwd)"
staging="$(mktemp -d "$out/.hal.XXXXXX")"
trap 'rm -rf -- "$staging"' EXIT
scripts="$staging/scripts"
mkdir "$scripts"
install -m 755 restart-audio.sh "$scripts/postinstall"
bundle="$staging/payload/PlainAppSpeaker.driver"
mkdir -p "$bundle/Contents/MacOS"
cp Info.plist "$bundle/Contents/Info.plist"
xcrun clang -std=c11 -Wall -Wextra -Wno-unused-parameter -Werror -O2 \
  -arch arm64 -arch x86_64 -mmacosx-version-min=14.2 -fvisibility=hidden \
  -bundle -framework CoreAudio -framework CoreFoundation driver.c \
  -o "$bundle/Contents/MacOS/PlainAppSpeaker"
codesign --force --options runtime --sign "${PLAINAPP_HAL_APP_IDENTITY:--}" "$bundle"
codesign --verify --strict "$bundle"
version="$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' Info.plist)"
args=()
if [[ -n "${PLAINAPP_HAL_INSTALLER_IDENTITY:-}" ]]; then
  args=(--sign "$PLAINAPP_HAL_INSTALLER_IDENTITY")
fi
/usr/bin/pkgbuild ${args[@]+"${args[@]}"} --scripts "$scripts" --component "$bundle" \
  --identifier com.ismartcoding.plain.speaker.pkg --version "$version" \
  --install-location /Library/Audio/Plug-Ins/HAL "$out/PlainApp-Speaker.pkg"
mic="$staging/payload/PlainAppMicrophone.driver"
mkdir -p "$mic/Contents/MacOS"
sed -e 's/com.ismartcoding.plain.speaker/com.ismartcoding.plain.microphone/g' \
    -e 's/PlainApp Speaker/PlainApp Microphone/g' -e 's/PlainAppSpeaker/PlainAppMicrophone/g' \
    -e 's/D776ECF5-6A9A-4357-A6FF-61BA29504E7D/60A12870-02A4-4AEF-9B80-E5B896420BDC/g' Info.plist > "$mic/Contents/Info.plist"
xcrun clang -std=c11 -Wall -Wextra -Wno-unused-parameter -Werror -O2 -DPLAIN_MICROPHONE \
  -arch arm64 -arch x86_64 -mmacosx-version-min=14.2 -fvisibility=hidden \
  -bundle -framework CoreAudio -framework CoreFoundation driver.c -o "$mic/Contents/MacOS/PlainAppMicrophone"
codesign --force --options runtime --sign "${PLAINAPP_HAL_APP_IDENTITY:--}" "$mic"
codesign --verify --strict "$mic"
/usr/bin/pkgbuild ${args[@]+"${args[@]}"} --scripts "$scripts" --component "$mic" \
  --identifier com.ismartcoding.plain.microphone.pkg --version "$version" \
  --install-location /Library/Audio/Plug-Ins/HAL "$out/PlainApp-Microphone.pkg"

for driver in Speaker Microphone; do
  id="$(printf '%s' "$driver" | tr '[:upper:]' '[:lower:]')"
  sed -e "s/Speaker/$driver/g" -e "s/plain.speaker/plain.$id/g" uninstall.sh > "$scripts/postinstall"
  cat restart-audio.sh >> "$scripts/postinstall"
  /usr/bin/pkgbuild ${args[@]+"${args[@]}"} --nopayload --scripts "$scripts" \
    --identifier "com.ismartcoding.plain.$id.uninstall.pkg" --version "$version" \
    "$out/Uninstall-PlainApp-$driver.pkg"
done

if [[ -n "${PLAINAPP_HAL_NOTARY_PROFILE:-}" ]]; then
  for package in "$out"/{,Uninstall-}PlainApp-{Speaker,Microphone}.pkg; do
    xcrun notarytool submit "$package" --keychain-profile "$PLAINAPP_HAL_NOTARY_PROFILE" --wait
    xcrun stapler staple "$package"
    xcrun stapler validate "$package"
  done
fi
