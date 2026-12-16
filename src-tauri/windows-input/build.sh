#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
: "${1:?Pass a build output directory}"
mkdir -p "$1"
out=$(cd "$1" && pwd)
compiler=(zig)
if ! command -v zig >/dev/null; then
    compiler=(python -m ziglang)
fi
flags=(-target x86_64-windows-gnu -std=c++17 -fms-extensions -fno-exceptions -fno-rtti -nostdinc++ -O2 -g0 -Wall -Wextra -Werror)
for unit in camera-source.cpp devices.cpp ../tests/unit/windows-input/{source,frames,camera}.cpp; do
    "${compiler[@]}" cc "${flags[@]}" -c "$unit" -o "$out/$(basename "$unit" .cpp).obj"
done
link=("${compiler[@]}" cc -target x86_64-windows-gnu -s -lole32 -ladvapi32)
"${link[@]}" -shared "$out/devices.obj" devices.def -o "$out/PlainAppInput.dll"
"${link[@]}" -shared "$out/camera-source.obj" camera-source.def -lmfplat -lmfuuid -lmf -o "$out/PlainAppCamera.dll"
for test in source frames; do
    "${link[@]}" "$out/$test.obj" -o "$out/test-$test.exe"
done

"${link[@]}" "$out/camera.obj" -lmfplat -lmfuuid -lmf -o "$out/test-camera.exe"

case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*)
        "$out/test-frames.exe"
        "$out/test-source.exe"
        "$out/test-camera.exe"
        ;;
esac
