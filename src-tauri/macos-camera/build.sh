#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
: "${1:?Pass an output directory}"
mkdir -p "$1"
out="$(cd "$1" && pwd)"
flags=(-mmacosx-version-min=14.2 -fobjc-arc -Wall -Werror -framework Foundation -framework CoreMediaIO -framework CoreVideo -framework CoreMedia)
xcrun clang "${flags[@]}" -framework SystemExtensions -framework CoreAudio -framework Accelerate -framework VideoToolbox ../tests/unit/host/macos_input.m -o "$out/camera-test"
"$out/camera-test"
id=com.ismartcoding.plain.desktop.camera
team=
if [[ -n "${PLAINAPP_CAMERA_PROFILE:-}" ]]; then
  security cms -D -i "$PLAINAPP_CAMERA_PROFILE" > "$out/profile.plist"
  team=$(/usr/libexec/PlistBuddy -c 'Print :TeamIdentifier:0' "$out/profile.plist")
  test "$(/usr/libexec/PlistBuddy -c 'Print :Entitlements:com.apple.application-identifier' "$out/profile.plist")" = "$team.$id"
  [[ "$team" =~ ^[A-Z0-9]{10}$ ]]
fi
flags+=(-framework Security "-DPLAIN_CAMERA_TEAM=\"$team\"")
xcrun clang "${flags[@]}" ../tests/unit/host/macos_camera.m -o "$out/writer-test"
"$out/writer-test"
xcrun clang "${flags[@]}" -arch arm64 -arch x86_64 -O2 main.m -o "$out/PlainAppCamera"
if [[ -z "${PLAINAPP_CAMERA_PROFILE:-}" ]]; then
  echo 'Built the camera executable only. A Mac camera extension profile is required for signing.'
  exit 0
fi
: "${APPLE_SIGNING_IDENTITY:?Set the Developer ID Application identity}"
extension="$out/$id.systemextension"
mkdir -p "$extension/Contents/MacOS"
cp "$PLAINAPP_CAMERA_PROFILE" "$extension/Contents/embedded.provisionprofile"
cp "$out/PlainAppCamera" "$extension/Contents/MacOS/"
sed "s/TEAM_ID/$team/g" Info.plist > "$extension/Contents/Info.plist"
sed "s/TEAM_ID/$team/g" camera.entitlements > "$out/camera.entitlements"
codesign --force --options runtime --sign "$APPLE_SIGNING_IDENTITY" --entitlements "$out/camera.entitlements" "$extension"
codesign --verify --strict "$extension"
