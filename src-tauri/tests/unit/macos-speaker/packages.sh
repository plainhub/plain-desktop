#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
bash macos-speaker/build-package.sh "$work"
for package in "$work"/*.pkg; do
  dir="${package%.pkg}"
  /usr/sbin/pkgutil --expand-full "$package" "$dir"
  script="$dir/Scripts/postinstall"
  test -x "$script" || { echo "Missing postinstall in ${package##*/}" >&2; exit 1; }
  /bin/bash -n "$script"
  test "$(grep -c '^/bin/kill -TERM "\$pid"$' "$script")" = 1
  case "${package##*/}" in
    Uninstall-*)
      grep -q '/usr/sbin/pkgutil --forget' "$script"
      test "$(grep -n '/bin/rm -rf' "$script" | cut -d: -f1)" -lt "$(grep -n '^/bin/kill ' "$script" | cut -d: -f1)"
      ;;
    *) ! grep -q '/bin/rm' "$script" || exit 1 ;;
  esac
done

# Run the packaged service change with isolated process and signal fixtures.
sed -e 's/"$EUID"/"0"/' \
    -e 's|/usr/bin/pgrep .*|if [[ -f signal ]]; then echo "$NEW_PID"; else echo 42; fi|' \
    -e 's|/bin/ps -p "$pid" -o comm=|echo "$PROCESS"|' \
    -e 's|/bin/kill -TERM "$pid"|echo "$pid" >> signal|' \
    -e 's|/bin/sleep 1|:|' "$work/PlainApp-Microphone/Scripts/postinstall" > "$work/simulate"
cd "$work"
! grep -Eq '/bin/kill|/bin/rm|/usr/sbin/pkgutil' simulate || exit 1
export PROCESS=/usr/sbin/coreaudiod NEW_PID=43
if bash simulate p l /Volumes/test; then exit 1; fi
if PROCESS=/other bash simulate p l /; then exit 1; fi
test ! -e signal
bash simulate p l /
test "$(cat signal)" = 42
mv signal success
if NEW_PID=42 bash simulate p l / 2>failure; then exit 1; fi
test "$(cat signal)" = 42
grep -q 'Audio device update failed' failure
