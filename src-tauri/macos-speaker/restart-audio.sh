#!/bin/bash
set -euo pipefail
[[ "${3:-/}" == / && "$EUID" == 0 ]] || exit 1
audio_pid() {
  /usr/bin/pgrep -P 1 -u _coreaudiod -x coreaudiod
}
pid="$(audio_pid)"
[[ "$pid" =~ ^[0-9]+$ && "$(/bin/ps -p "$pid" -o comm=)" == /usr/sbin/coreaudiod ]] || exit 1
/bin/kill -TERM "$pid"
for attempt in {1..10}; do
  /bin/sleep 1
  if next="$(audio_pid)" && [[ "$next" =~ ^[0-9]+$ && "$next" != "$pid" ]]; then
    exit 0
  fi
done
printf '%s\n' 'Audio device update failed.' >&2
exit 1
