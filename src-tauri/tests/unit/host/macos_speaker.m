// Local integration test with PlainApp Speaker selected. Only counts frames.
// Inject CoreAudio notifications without restarting the system audio service.
#import "../../../src/host/macos_speaker.m"
#include <assert.h>

static atomic_uint frames;
static int opened, released;

static void samples(void *context, const int16_t *data, size_t count, float gain) {
    atomic_fetch_add(&frames, count);
}
static void ready(void *context) { opened++; }
static void releaseContext(void *context) { released++; }
static void failed(void *context, const char *error) {
    fprintf(stderr, "%s\n", error);
    abort();
}

static void runFor(double seconds) {
    [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:seconds]];
}

int main(void) {
    @autoreleasepool {
        if (plain_speaker_macos_state() != 7) {
            fprintf(stderr, "Select PlainApp Speaker before running this integration test.\n");
            return 1;
        }
        void *handle = plain_speaker_capture_start(NULL, samples, ready, failed, releaseContext);
        PlainSpeakerCapture *capture = (__bridge PlainSpeakerCapture *)handle;
        runFor(0.6);
        assert(capture.running && atomic_load(&frames) > 0);

        AudioObjectPropertyListenerBlock original = capture.faultListener;
        original(1, &ioStopped);
        original(1, &serviceRestarted);
        assert(!capture.running);
        atomic_store(&frames, 0);
        runFor(1.8);
        assert(capture.running && atomic_load(&frames) > 0);
        original(1, &ioStopped);
        assert(capture.running);

        capture.faultListener(1, &serviceRestarted);
        atomic_store(&frames, 0);
        runFor(1.8);
        assert(capture.running && atomic_load(&frames) > 0);
        assert(opened == 1 && released == 0);

        capture.faultListener(1, &ioStopped);
        plain_speaker_capture_stop(handle);
        runFor(1.5);
        assert(!capture.running);
        capture = nil;
        runFor(0.2);
        assert(released == 1);
        puts("PASS: speaker recovery, duplicate notifications and disconnect during recovery");
    }
}
