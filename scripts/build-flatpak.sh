#!/usr/bin/env bash
set -euo pipefail

# Package the existing Linux release binary; do not rebuild or install host rules.
if [ "$#" -ne 2 ]; then
  echo "Usage: $0 PlainApp-linux.deb PlainApp-linux.flatpak" >&2
  exit 1
fi

deb="$(realpath "$1")"
output="$(cd "$(dirname "$2")" && pwd)/$(basename "$2")"
id=app.plainapp.plainapp
root="$(cd "$(dirname "$0")/.." && pwd)"
runtime=org.gnome.Platform/x86_64/51
test "$(dpkg-deb -f "$deb" Package)" = plain-app
test "$(dpkg-deb -f "$deb" Architecture)" = amd64

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
dpkg-deb -x "$deb" "$work/deb"
usr="$work/deb/usr"
build="$work/build"
files="$build/files"
install -Dm755 "$usr/bin/plainapp-desktop" "$files/bin/plainapp-desktop"
for icon in "$usr"/share/icons/hicolor/*/apps/plainapp-desktop.png; do
  size="$(basename "$(dirname "$(dirname "$icon")")")"
  install -Dm644 "$icon" "$files/share/icons/hicolor/$size/apps/$id.png"
done
install -Dm644 "$root/src-tauri/linux/$id.metainfo.xml" "$files/share/metainfo/$id.metainfo.xml"
mkdir -p "$files/share/applications"
sed "s/^Icon=plainapp-desktop$/Icon=$id/" "$usr/share/applications/PlainApp.desktop" > "$files/share/applications/$id.desktop"

cat > "$build/metadata" <<EOF
[Application]
name=$id
runtime=$runtime
sdk=org.gnome.Sdk/x86_64/51
command=plainapp-desktop
EOF

flatpak build-finish "$build" --command=plainapp-desktop --require-version=1.16.0 \
  --share=network --share=ipc --socket=wayland --socket=fallback-x11 \
  --socket=pulseaudio --device=dri --device=usb \
  --filesystem=home --filesystem=/media --filesystem=/run/media --filesystem=/mnt \
  --filesystem=xdg-run/pipewire-0 --filesystem=xdg-run/tray-icon:create \
  --talk-name=org.kde.StatusNotifierWatcher --talk-name=org.freedesktop.Notifications \
  --system-talk-name=org.bluez

flatpak build-export --arch=x86_64 "$work/repo" "$build" stable
flatpak build-bundle --arch=x86_64 \
  --runtime-repo=https://dl.flathub.org/repo/flathub.flatpakrepo \
  "$work/repo" "$output" "$id" stable
