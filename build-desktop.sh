#!/bin/bash
set -euo pipefail

SCRIPT_ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_ROOT"

build() {
  VITE_APP_MODE=tauri yarn tauri build "$@" -- --locked
}

require_setting() {
  if [[ -z "${!1:-}" ]]; then
    echo "$1: $2" >&2
    exit 1
  fi
}

native=false
if [[ "${1:-}" == --native ]]; then
  native=true
  shift
fi

if [ "$(uname)" = "Darwin" ]; then
  camera_out="$(mktemp -d)"
  trap 'status=$?; rm -rf "$camera_out"; exit "$status"' EXIT

  # CI supplies the notarized HAL packages. Local builds compile both drivers
  # from this checkout. Only signing inputs may come from an installed app.
  if [ "${GITHUB_ACTIONS:-}" != true ]; then
    source scripts/macos-signing.sh
    export PLAINAPP_HAL_APP_IDENTITY="$APPLE_SIGNING_IDENTITY"
    bash src-tauri/macos-speaker/build-package.sh "$camera_out/audio"
    export PLAINAPP_HAL_PACKAGE="$camera_out/audio/PlainApp-Speaker.pkg"
  fi
  require_setting PLAINAPP_HAL_PACKAGE "Missing signed audio packages"
  require_setting PLAINAPP_CAMERA_PROFILE "Missing camera extension profile"
  require_setting PLAINAPP_CAMERA_APP_PROFILE "Missing host system extension profile"
  require_setting APPLE_SIGNING_IDENTITY "Missing Developer ID Application identity"
  config='{"bundle":{"macOS":{"entitlements":"./entitlements.plist.identity"}}}'
  packages="$(dirname "$PLAINAPP_HAL_PACKAGE")"
  test "$(basename "$PLAINAPP_HAL_PACKAGE")" = PlainApp-Speaker.pkg
  for package in "$packages"/{,Uninstall-}PlainApp-{Speaker,Microphone}.pkg; do
    /usr/sbin/pkgutil --check-signature "$package" | grep -q 'Developer ID Installer:'
    if [ "${GITHUB_ACTIONS:-}" = true ] || [ -n "${PLAINAPP_HAL_NOTARY_PROFILE:-}" ]; then
      xcrun stapler validate "$package"
    fi
  done
  config="$(node -e '
    const x = JSON.parse(process.argv[1])
    const path = require("node:path")
    x.bundle.resources = Object.fromEntries(process.argv.slice(2).map(p => [path.resolve(p), path.basename(p)]))
    process.stdout.write(JSON.stringify(x))
  ' "$config" "$packages"/{,Uninstall-}PlainApp-{Speaker,Microphone}.pkg)"
  bash src-tauri/macos-camera/build.sh "$camera_out"
  security cms -D -i "$PLAINAPP_CAMERA_APP_PROFILE" > "$camera_out/host.plist"
  team=$(/usr/libexec/PlistBuddy -c 'Print :TeamIdentifier:0' "$camera_out/profile.plist")
  app_id="$team.com.ismartcoding.plain.desktop"
  test "$(/usr/libexec/PlistBuddy -c 'Print :Entitlements:com.apple.application-identifier' "$camera_out/host.plist")" = "$app_id"
  test "$(/usr/libexec/PlistBuddy -c 'Print :Entitlements:com.apple.developer.system-extension.install' "$camera_out/host.plist")" = true
  entitlements="$camera_out/host.entitlements"
  cp src-tauri/entitlements.plist.identity "$entitlements"
  /usr/libexec/PlistBuddy -c "Add :com.apple.application-identifier string $app_id" -c "Add :com.apple.developer.team-identifier string $team" -c 'Add :com.apple.developer.system-extension.install bool true' "$entitlements"
  config="$(node -e '
    const x = JSON.parse(process.argv[1])
    const name = "com.ismartcoding.plain.desktop.camera.systemextension"
    x.bundle.macOS.entitlements = process.argv[2]
    x.bundle.macOS.files = {
      ["Library/SystemExtensions/" + name]: process.argv[3] + "/" + name,
      "embedded.provisionprofile": require("node:path").resolve(process.env.PLAINAPP_CAMERA_APP_PROFILE)
    }
    process.stdout.write(JSON.stringify(x))
  ' "$config" "$entitlements" "$camera_out")"
  if "$native"; then
    build "$@" --config "$config"
    exit
  fi
  for target in aarch64-apple-darwin x86_64-apple-darwin; do
    build --target "$target" "$@" --config "$config"
  done
else
  case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*)
      # build.sh resolves its output relative to src-tauri/windows-input.
      node src-tauri/windows-audio/bundle.mjs
      bash src-tauri/windows-input/build.sh ../target/windows-input
      ;;
    Linux)
      # All three virtual devices are native Rust PipeWire nodes.
      pkg-config --print-errors --exists libpipewire-0.3 libspa-0.2
      ;;
    *) echo "Unsupported desktop platform: $(uname -s)" >&2; exit 1 ;;
  esac
  build "$@"
fi
