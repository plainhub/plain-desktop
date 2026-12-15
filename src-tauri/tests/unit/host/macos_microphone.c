#define PLAIN_MICROPHONE
#include "../../../macos-speaker/driver.c"
#include <assert.h>
#include <stdio.h>

static void send_pcm(int16_t *pcm, UInt32 count) {
    AudioObjectPropertyAddress addr = { PLAIN_MIC_PCM, kAudioObjectPropertyScopeGlobal, 0 };
    CFDataRef data = CFDataCreate(NULL, (const UInt8 *)pcm, count * sizeof(int16_t));
    assert(!set(&driver, Device, 0, &addr, 0, NULL, sizeof(data), &data));
    CFRelease(data);
}

static void expect_pcm(UInt32 frames, UInt32 first, UInt32 valid) {
    Float32 audio[1024];
    assert(frames <= 512);
    assert(!process_audio(&driver, Device, Stream, 0, kAudioServerPlugInIOOperationReadInput,
                          frames, &(AudioServerPlugInIOCycleInfo){0}, audio, NULL));
    for (UInt32 i = 0; i < frames; i++) {
        Float32 value = i < valid ? (int16_t)(first + i) / 32768.0f : 0;
        assert(audio[2*i] == value && audio[2*i+1] == value);
    }
}

int main(void) {
    assert(!start(&driver, Device, 1));
    int16_t pcm[960];
    for (int i = 0; i < 960; ++i) pcm[i] = i + 1;
    send_pcm(pcm, 960);
    pthread_mutex_lock(&sample_lock);
    expect_pcm(512, 1, 512);
    pthread_mutex_unlock(&sample_lock);
    expect_pcm(512, 513, 448);
    atomic_store(&produced, UINT32_MAX - 100);
    atomic_store(&consumed, UINT32_MAX - 100);
    send_pcm(pcm, 960);
    expect_pcm(512, 1, 512);
    expect_pcm(448, 513, 448);
    for (int n = 0; n < 10; ++n) {
        for (int i = 0; i < 960; ++i) pcm[i] = n * 960 + i;
        send_pcm(pcm, 960);
    }
    for (int n = 0; n < Capacity; n += 512) expect_pcm(512, 9600 - Capacity + n, 512);
    send_pcm(pcm, 960);
    send_pcm(NULL, 0);
    expect_pcm(512, 0, 0);
    send_pcm(pcm, 960);
    assert(!stop(&driver, Device, 1));
    assert(!start(&driver, Device, 1));
    expect_pcm(512, 0, 0);
    assert(!stop(&driver, Device, 1));
    puts("PASS: microphone writer contention, overflow, partial read, disconnect and restart");
}
