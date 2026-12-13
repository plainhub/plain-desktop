#ifndef PLAINAPP_SPEAKER_PCM_H
#define PLAINAPP_SPEAKER_PCM_H
#include <math.h>
#include <stddef.h>
#include <stdint.h>

enum { SpeakerChannels = 2, SpeakerPacketFrames = 960 };

static inline int16_t speaker_quantize(float sample) {
    return isfinite(sample) ? (int16_t)lrintf(fmaxf(-1.0f, fminf(1.0f, sample)) * 32767.0f) : 0;
}

// Both planar and interleaved taps become L,R,L,R. For a mono tap the
// caller passes the same pointer twice; stereo channels are never mixed.
static inline void speaker_pcm16(int16_t *output, const float *left, const float *right,
                                 size_t stride, size_t frames) {
    for (size_t frame = 0; frame < frames; frame++) {
        output[SpeakerChannels * frame] = speaker_quantize(left[stride * frame]);
        output[SpeakerChannels * frame + 1] = speaker_quantize(right[stride * frame]);
    }
}
#endif
