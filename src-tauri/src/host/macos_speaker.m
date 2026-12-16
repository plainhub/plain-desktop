#import <CoreAudio/CoreAudio.h>
#import <CoreAudio/CATapDescription.h>
#import <CoreAudio/AudioHardwareTapping.h>
#import <Foundation/Foundation.h>
#import <stdatomic.h>
#import "../../macos-speaker/device.h"
#import "../../macos-speaker/pcm.h"

typedef void (*SpeakerSamples)(void *, const int16_t *, size_t, float);
typedef void (*SpeakerReady)(void *);
typedef void (*SpeakerClose)(void *, const char *);
typedef void (*SpeakerRelease)(void *);

static AudioObjectID output_for_uid(CFStringRef uid) {
    AudioObjectID result = kAudioObjectUnknown;
    UInt32 size = sizeof(result);
    AudioObjectPropertyAddress property = {
        kAudioHardwarePropertyTranslateUIDToDevice, kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain
    };
    return AudioObjectGetPropertyData(kAudioObjectSystemObject, &property, sizeof(uid), &uid,
        &size, &result) == noErr ? result : kAudioObjectUnknown;
}

static AudioObjectPropertyAddress default_address = {
    kAudioHardwarePropertyDefaultOutputDevice, kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain
};

static AudioObjectID plain_speaker_default_output(void) {
    AudioObjectID result = kAudioObjectUnknown;
    UInt32 size = sizeof(result);
    return AudioObjectGetPropertyData(kAudioObjectSystemObject, &default_address, 0, NULL,
        &size, &result) == noErr ? result : kAudioObjectUnknown;
}

static AudioObjectID plain_speaker_output(void) {
    return output_for_uid(CFSTR(PLAIN_SPEAKER_UID));
}

// CoreAudio may assign different numeric IDs after a service restart.
// Each Copy result transfers one retain to the Rust route guard.
CFStringRef plain_speaker_copy_uid(bool target) {
    AudioObjectID device = target ? plain_speaker_output() : plain_speaker_default_output();
    AudioObjectPropertyAddress addr = {
        kAudioDevicePropertyDeviceUID, kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain
    };
    CFStringRef uid = NULL;
    UInt32 size = sizeof(uid);
    return device && AudioObjectGetPropertyData(device, &addr, 0, NULL, &size, &uid) == noErr ? uid : NULL;
}

bool plain_speaker_set_output(CFStringRef uid) {
    AudioObjectID device = output_for_uid(uid);
    return device != kAudioObjectUnknown &&
        AudioObjectSetPropertyData(kAudioObjectSystemObject, &default_address, 0, NULL,
            sizeof(device), &device) == noErr;
}

// Bit 0: compatible macOS; bit 1: HAL device is registered; bit 2: it
// is the current default playback device (not the alert-sound device).
uint8_t plain_speaker_macos_state(void) {
    if (@available(macOS 14.2, *)) {
        AudioObjectID id = plain_speaker_output();
        return 1 | (id ? 2 : 0) | (id && id == plain_speaker_default_output() ? 4 : 0);
    }
    return 0;
}

static const AudioObjectPropertyAddress serviceRestarted = {
    kAudioHardwarePropertyServiceRestarted, kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain
};
static const AudioObjectPropertyAddress ioStopped = {
    kAudioDevicePropertyIOStoppedAbnormally, kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain
};

static AudioObjectPropertyAddress levels[] = {
    { kAudioDevicePropertyVolumeScalar, kAudioObjectPropertyScopeOutput, kAudioObjectPropertyElementMain },
    { kAudioDevicePropertyMute, kAudioObjectPropertyScopeOutput, kAudioObjectPropertyElementMain },
};

@interface PlainSpeakerCapture : NSObject {
    @public
    _Atomic bool selected;
    _Atomic float gain;
}
@property(nonatomic) void *context;
@property(nonatomic) SpeakerSamples samples;
@property(nonatomic) SpeakerRelease releaseContext;
@property(nonatomic) SpeakerClose closed;
@property(nonatomic, copy) AudioObjectPropertyListenerBlock faultListener;
@property(nonatomic) NSUInteger generation;
@property(nonatomic) AudioObjectID device;
@property(nonatomic) AudioObjectID tap;
@property(nonatomic) AudioObjectID aggregate;
@property(nonatomic) AudioDeviceIOProcID proc;
@property(nonatomic) BOOL running;
@property(nonatomic, strong) dispatch_queue_t changes;
@property(nonatomic, copy) AudioObjectPropertyListenerBlock outputListener;
- (void)stop;
- (void)refreshOutput;
- (void)consume:(const AudioBufferList *)buffers;
@end

@implementation PlainSpeakerCapture
- (void)dealloc { self.releaseContext(self.context); }

- (void)refreshOutput {
    Float32 level = 1;
    UInt32 muted = 0, length = sizeof(level);
    if (AudioObjectHasProperty(self.device, &levels[0]) &&
        (AudioObjectGetPropertyData(self.device, &levels[0], 0, NULL, &length, &level) != noErr ||
         AudioObjectGetPropertyData(self.device, &levels[1], 0, NULL, &length, &muted) != noErr)) {
        level = 0;
    }
    atomic_store(&gain, muted ? 0 : level);
    atomic_store(&selected, self.device == plain_speaker_default_output());
}

- (void)stop {
    atomic_store_explicit(&selected, false, memory_order_release);
    self.generation++;
    if (self.faultListener) {
        AudioObjectRemovePropertyListenerBlock(kAudioObjectSystemObject, &serviceRestarted, dispatch_get_main_queue(), self.faultListener);
        AudioObjectRemovePropertyListenerBlock(self.aggregate, &ioStopped, dispatch_get_main_queue(), self.faultListener);
        self.faultListener = nil;
    }
    if (self.outputListener) {
        AudioObjectRemovePropertyListenerBlock(kAudioObjectSystemObject, &default_address, self.changes, self.outputListener);
        for (size_t i = 0; i < sizeof(levels) / sizeof(*levels); i++) {
            if (AudioObjectHasProperty(self.device, &levels[i]))
                AudioObjectRemovePropertyListenerBlock(self.device, &levels[i], self.changes, self.outputListener);
        }
        self.outputListener = nil;
    }
    if (self.running) {
        AudioDeviceStop(self.aggregate, self.proc);
        self.running = NO;
    }
    if (self.proc) {
        AudioDeviceDestroyIOProcID(self.aggregate, self.proc);
        self.proc = NULL;
    }
    if (self.aggregate) {
        AudioHardwareDestroyAggregateDevice(self.aggregate);
        self.aggregate = kAudioObjectUnknown;
    }
    if (@available(macOS 14.2, *)) {
        if (self.tap) {
            AudioHardwareDestroyProcessTap(self.tap);
            self.tap = kAudioObjectUnknown;
        }
    }
}

- (void)consume:(const AudioBufferList *)buffers {
    if (!atomic_load_explicit(&selected, memory_order_acquire) || !buffers ||
        buffers->mNumberBuffers < 1 || buffers->mNumberBuffers > 2 || !buffers->mBuffers[0].mData) return;
    const AudioBuffer *buffer = &buffers->mBuffers[0];
    const UInt32 channels = buffer->mNumberChannels;
    const float *right = NULL;
    if (channels != 1 && channels != 2) return;
    size_t count = buffer->mDataByteSize / (sizeof(float) * channels);
    if (buffers->mNumberBuffers == 2) {
        const AudioBuffer *second = &buffers->mBuffers[1];
        if (channels != 1 || second->mNumberChannels != 1 || !second->mData) return;
        right = second->mData;
        count = MIN(count, second->mDataByteSize / sizeof(float));
    }
    const float *source = buffer->mData;
    if (!right) right = source + (channels == SpeakerChannels ? 1 : 0);
    int16_t pcm[SpeakerPacketFrames * SpeakerChannels];
    for (size_t offset = 0; offset < count;) {
        size_t frames = MIN(count - offset, SpeakerPacketFrames);
        speaker_pcm16(pcm, source + offset * channels, right + offset * channels, channels, frames);
        self.samples(self.context, pcm, frames, atomic_load(&gain));
        offset += frames;
    }
}
@end

static OSStatus audio_input(AudioObjectID device, const AudioTimeStamp *now,
    const AudioBufferList *input, const AudioTimeStamp *inTime,
    AudioBufferList *output, const AudioTimeStamp *outTime, void *context) {
    [(__bridge PlainSpeakerCapture *)context consume:input];
    return noErr;
}

API_AVAILABLE(macos(14.2))
static const char *start(PlainSpeakerCapture *capture) {
    capture.device = plain_speaker_output();
    if (!capture.device) return "PlainApp Speaker is not installed";

    // Never create a global tap: only audio routed to our one output stream
    // may leave the Mac, including when other applications use their own output.
    CATapDescription *description = [[CATapDescription alloc]
        initExcludingProcesses:@[] andDeviceUID:@PLAIN_SPEAKER_UID withStream:0];
    if (![description.deviceUID isEqualToString:@PLAIN_SPEAKER_UID]) return "Could not select the PlainApp Speaker output";
    description.privateTap = YES;
    description.muteBehavior = CATapUnmuted;
    AudioObjectID tap = kAudioObjectUnknown;
    if (AudioHardwareCreateProcessTap(description, &tap) != noErr || !tap) return "Could not access Mac audio";
    capture.tap = tap;
    AudioObjectPropertyAddress formatAddress = { kAudioTapPropertyFormat, kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain };
    AudioStreamBasicDescription format = { 0 };
    UInt32 length = sizeof(format);
    if (AudioObjectGetPropertyData(tap, &formatAddress, 0, NULL, &length, &format) != noErr ||
        format.mFormatID != kAudioFormatLinearPCM || !(format.mFormatFlags & kAudioFormatFlagIsFloat) ||
        format.mChannelsPerFrame < 1 || format.mChannelsPerFrame > 2 ||
        format.mBytesPerFrame != sizeof(float) *
            ((format.mFormatFlags & kAudioFormatFlagIsNonInterleaved) ? 1 : format.mChannelsPerFrame) ||
        format.mBitsPerChannel != 32 || format.mSampleRate != PLAIN_SPEAKER_RATE) return "Unsupported speaker audio format";

    const NSDictionary *settings = @{
        @kAudioAggregateDeviceNameKey: @"PlainApp Speaker capture",
        @kAudioAggregateDeviceUIDKey: NSUUID.UUID.UUIDString,
        @kAudioAggregateDeviceIsPrivateKey: @YES,
        @kAudioAggregateDeviceTapListKey: @[@{ @kAudioSubTapUIDKey: description.UUID.UUIDString }]
    };
    AudioObjectID aggregate = kAudioObjectUnknown;
    if (AudioHardwareCreateAggregateDevice((__bridge CFDictionaryRef)settings, &aggregate) != noErr || !aggregate)
        return "Could not prepare the speaker audio stream";
    capture.aggregate = aggregate;

    __weak PlainSpeakerCapture *weakCapture = capture;
    AudioObjectPropertyListenerBlock listener = ^(UInt32 count, const AudioObjectPropertyAddress *addresses) {
        PlainSpeakerCapture *current = weakCapture;
        [current refreshOutput];
    };
    if (AudioObjectAddPropertyListenerBlock(kAudioObjectSystemObject, &default_address, capture.changes, listener) != noErr)
        return "Could not observe the Mac sound output";
    capture.outputListener = listener;
    for (size_t i = 0; i < sizeof(levels) / sizeof(*levels); i++) {
        if (AudioObjectHasProperty(capture.device, &levels[i]) &&
            AudioObjectAddPropertyListenerBlock(capture.device, &levels[i], capture.changes, listener) != noErr)
            return "Could not observe speaker volume";
    }
    [capture refreshOutput];

    // Faults, start and stop are serialized on the main queue. Keep the phone
    // stream and its context alive while replacing only the local capture.
    NSUInteger generation = capture.generation;
    capture.faultListener = ^(UInt32 count, const AudioObjectPropertyAddress *addresses) {
        PlainSpeakerCapture *current = weakCapture;
        if (!current || current.generation != generation) return;
        [current stop];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC), dispatch_get_main_queue(), ^{
            PlainSpeakerCapture *session = weakCapture;
            if (!session || session.generation != generation + 1) return;
            const char *error = start(session);
            if (error) {
                [session stop];
                session.closed(session.context, error);
            }
        });
    };
    if (AudioObjectAddPropertyListenerBlock(kAudioObjectSystemObject, &serviceRestarted, dispatch_get_main_queue(), capture.faultListener) != noErr ||
        AudioObjectAddPropertyListenerBlock(aggregate, &ioStopped, dispatch_get_main_queue(), capture.faultListener) != noErr)
        return "Could not observe speaker audio service";

    AudioDeviceIOProcID proc = NULL;
    if (AudioDeviceCreateIOProcID(aggregate, audio_input, (__bridge void *)capture, &proc) != noErr)
        return "Could not open the speaker audio stream";
    capture.proc = proc;
    if (AudioDeviceStart(aggregate, proc) != noErr) return "Could not start audio. Check Mac audio capture permission.";
    capture.running = YES;
    return NULL;
}

void *plain_speaker_capture_start(void *context, SpeakerSamples samples, SpeakerReady ready, SpeakerClose closed, SpeakerRelease release) {
    PlainSpeakerCapture *capture = [PlainSpeakerCapture new];
    capture.context = context;
    capture.samples = samples;
    capture.closed = closed;
    capture.changes = dispatch_queue_create("app.plain.speaker.output", DISPATCH_QUEUE_SERIAL);
    capture.releaseContext = release;
    const char *error = "Sharing system audio requires macOS 14.2 or later";
    if (@available(macOS 14.2, *)) error = start(capture);
    if (error) {
        [capture stop];
        closed(context, error);
        // Return the stopped capture so Rust receives the specific error and
        // owns exactly one release path.
    } else {
        ready(context);
    }
    return (__bridge_retained void *)capture;
}

void plain_speaker_capture_stop(void *handle) {
    PlainSpeakerCapture *capture = (__bridge_transfer PlainSpeakerCapture *)handle;
    [capture stop];
}
