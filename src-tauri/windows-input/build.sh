#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
: "${1:?Pass a build output directory}"
mkdir -p "$1"
out=$(cd "$1" && pwd)
flags=(-target x86_64-windows-gnu -std=c++17 -fms-extensions -fno-exceptions -fno-rtti -nostdinc++ -O2 -g0 -Wall -Wextra -Werror)
for unit in devices.cpp ../tests/unit/windows-input/source.cpp; do
    zig cc "${flags[@]}" -c "$unit" -o "$out/$(basename "$unit" .cpp).obj"
done
link=(zig cc -target x86_64-windows-gnu -s -lole32 -ladvapi32)
"${link[@]}" -shared "$out/devices.obj" devices.def -o "$out/PlainAppInput.dll"
"${link[@]}" "$out/source.obj" -o "$out/test-source.exe"
