#!/usr/bin/env bash
# Wraps the default macOS linker during development builds. After the PlainApp
# dev binary links, re-signs it with the local Apple Development certificate
# and a stable identifier so the TCC screen-recording grant survives rebuilds
# (an ad-hoc identity changes cdhash on every relink; a certificate identity
# does not). Machines without the certificate — CI, other developers — keep
# the stock ad-hoc behavior.
set -u

if [ "${PLAINAPP_DEV_SIGNING:-0}" != 1 ] || [ "${CARGO_BIN_NAME:-}" != plainapp-desktop ]; then
  exec cc "$@"
fi

out=""
prev=""
for arg in "$@"; do
  if [ "$prev" = "-o" ]; then
    out="$arg"
  fi
  prev="$arg"
done

# Reserve signature space so codesign can replace the ad-hoc signature without relinking.
cc "$@" -Wl,-headerpad,0x8000
status=$?
[ $status -ne 0 ] && exit $status

identity=$(security find-identity -v -p codesigning 2>/dev/null \
  | awk 'match($0, /".*"/) { print substr($0, RSTART + 1, RLENGTH - 2); exit }')
if [ -z "$identity" ]; then
  exit 0
fi
signing_output=$(codesign --force --sign "$identity" \
    --identifier com.ismartcoding.plain.desktop.dev "$out" 2>&1)
status=$?
if [ "$status" -ne 0 ]; then
  printf '%s\n' "$signing_output" >&2
  exit "$status"
fi
if [ -n "$signing_output" ] && [ "$signing_output" != "$out: replacing existing signature" ]; then
  printf '%s\n' "$signing_output" >&2
fi
exit 0
