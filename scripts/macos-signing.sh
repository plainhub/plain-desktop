# Sourced by build-desktop.sh for local Developer ID builds.
# Use profiles, never executable code, from a signed installation.
if [[ -z "${PLAINAPP_CAMERA_APP_PROFILE:-}" || -z "${PLAINAPP_CAMERA_PROFILE:-}" ]]; then
  installed=/Applications/PlainApp.app
  codesign --verify --deep --strict -R='anchor apple generic and identifier "com.ismartcoding.plain.desktop"' "$installed"
  : "${PLAINAPP_CAMERA_APP_PROFILE:=$installed/Contents/embedded.provisionprofile}"
  : "${PLAINAPP_CAMERA_PROFILE:=$installed/Contents/Library/SystemExtensions/com.ismartcoding.plain.desktop.camera.systemextension/Contents/embedded.provisionprofile}"
fi
export PLAINAPP_CAMERA_PROFILE PLAINAPP_CAMERA_APP_PROFILE
security cms -D -i "$PLAINAPP_CAMERA_APP_PROFILE" > "$camera_out/host-signing.plist"
team=$(/usr/libexec/PlistBuddy -c 'Print :TeamIdentifier:0' "$camera_out/host-signing.plist")
[[ "$team" =~ ^[A-Z0-9]{10}$ ]]
identity() {
  security find-identity -v | awk -F'"' -v kind="Developer ID $1: " -v team="($team)" '
    index($2, kind) == 1 && index($2, team) { print $2; exit }'
}
: "${APPLE_SIGNING_IDENTITY:=$(identity Application)}"
: "${PLAINAPP_HAL_INSTALLER_IDENTITY:=$(identity Installer)}"
require_setting APPLE_SIGNING_IDENTITY "Missing Developer ID Application for the host team"
require_setting PLAINAPP_HAL_INSTALLER_IDENTITY "Missing Developer ID Installer for the host team"
export APPLE_SIGNING_IDENTITY PLAINAPP_HAL_INSTALLER_IDENTITY
