#!/bin/bash
set -euo pipefail

SCRIPT_ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_ROOT"

build() {
  VITE_APP_MODE=tauri yarn tauri build "$@" -- --locked
}

if [ "$(uname)" = "Darwin" ]; then
  config='{"bundle":{"macOS":{"entitlements":"./entitlements.plist.identity"}}}'
  if [ -n "${PLAINAPP_HAL_PACKAGE:-}" ]; then
    # Only distribute the audio installer after signing and notarization.
    /usr/sbin/pkgutil --check-signature "$PLAINAPP_HAL_PACKAGE" | grep -q 'Developer ID Installer:'
    xcrun stapler validate "$PLAINAPP_HAL_PACKAGE"
    config="$(node -e 'const x=JSON.parse(process.argv[1]); x.bundle.resources={[require("node:path").resolve(process.env.PLAINAPP_HAL_PACKAGE)]:"PlainApp-Speaker.pkg"};process.stdout.write(JSON.stringify(x))' "$config")"
  fi
  for target in aarch64-apple-darwin x86_64-apple-darwin; do
    build --target "$target" --config "$config"
  done
else
  build
fi
