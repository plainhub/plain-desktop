#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
: "${1:?Pass a build output directory}"
mkdir -p "$1"
out="$(cd "$1" && pwd)"
flags=(-Wall -Wextra -Wno-unused-parameter -Werror -framework CoreAudio -framework CoreFoundation)
xcrun clang "${flags[@]}" -bundle driver.c -o "$out/PlainAppSpeaker-test.bundle"
xcrun clang "${flags[@]}" driver-test.c -o "$out/plainapp-speaker-driver-test"
"$out/plainapp-speaker-driver-test" "$out/PlainAppSpeaker-test.bundle"
xcrun clang -Wall -Wextra -Werror pcm-test.c -o "$out/plainapp-speaker-pcm-test"
"$out/plainapp-speaker-pcm-test"
xcrun clang "${flags[@]}" -DPLAIN_MICROPHONE -bundle driver.c -o "$out/PlainAppMic-test.bundle"
xcrun clang "${flags[@]}" -DPLAIN_MICROPHONE driver-test.c -o "$out/plainapp-mic-driver-test"
"$out/plainapp-mic-driver-test" "$out/PlainAppMic-test.bundle"
xcrun clang "${flags[@]}" -O2 ../tests/unit/host/macos_microphone.c -o "$out/plainapp-mic-buffer-test"
"$out/plainapp-mic-buffer-test"

if [[ "${PLAINAPP_TEST_LIVE_SPEAKER:-0}" == 1 ]]; then
    xcrun clang -fobjc-arc -Wall -Werror -framework CoreAudio -framework Foundation \
        ../tests/unit/host/macos_speaker.m -o "$out/speaker-recovery-test"
    "$out/speaker-recovery-test"
fi
