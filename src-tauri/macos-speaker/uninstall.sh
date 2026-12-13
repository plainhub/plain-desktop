#!/bin/bash
# Run as administrator, with PlainApp closed and the Mac using another output.
# Restarting the Mac is left to the operator.
set -euo pipefail
bundle=/Library/Audio/Plug-Ins/HAL/PlainAppSpeaker.driver
receipt=com.ismartcoding.plain.speaker.pkg
# Installer passes the target volume as its third argument.
if [[ "${3:-/}" != / ]]; then
  printf '%s\n' 'Choose the current startup disk to uninstall PlainApp Speaker.' >&2
  exit 1
fi
if [[ "$(id -u)" != 0 ]]; then
  printf '%s\n' 'Run this uninstaller as an administrator.' >&2
  exit 1
fi
if [[ -L "$bundle" ]]; then
  printf '%s\n' 'Refusing to remove a symbolic link.' >&2
  exit 1
fi
if [[ -e "$bundle" ]]; then
  [[ -d "$bundle" && -f "$bundle/Contents/Info.plist" ]] || exit 1
  id="$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$bundle/Contents/Info.plist")"
  [[ "$id" = com.ismartcoding.plain.speaker ]] || exit 1
  /bin/rm -rf -- "$bundle"
fi
if /usr/sbin/pkgutil --pkg-info "$receipt" >/dev/null 2>&1; then
  /usr/sbin/pkgutil --forget "$receipt"
fi
printf '%s\n' 'PlainApp Speaker removed. Restart the Mac to finish.'
