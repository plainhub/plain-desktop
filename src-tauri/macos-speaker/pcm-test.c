#include "pcm.h"
#include <assert.h>

int main(void) {
    const float left[] = {1.0f, 0.0f, INFINITY};
    const float right[] = {0.0f, -1.0f, 2.0f};
    const float interleaved[] = {1.0f, 0.0f, 0.0f, -1.0f, INFINITY, 2.0f};
    const int16_t expected[] = {32767, 0, 0, -32767, 0, 32767};
    int16_t out[6];

    speaker_pcm16(out, left, right, 1, 3);
    for (size_t i = 0; i < 6; i++) assert(out[i] == expected[i]);

    speaker_pcm16(out, interleaved, interleaved + 1, 2, 3);
    for (size_t i = 0; i < 6; i++) assert(out[i] == expected[i]);

    speaker_pcm16(out, left, left, 1, 3);
    assert(out[0] == 32767 && out[1] == 32767);
    for (size_t i = 2; i < 6; i++) assert(out[i] == 0);
    return 0;
}
