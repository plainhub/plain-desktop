// Output-only Core Audio device. The app reads a private, device-scoped process
// tap; the driver never opens a network connection or exposes a loopback input.
#include "device.h"
#include <CoreAudio/AudioServerPlugIn.h>
#include <mach/mach_time.h>
#include <pthread.h>
#include <stdint.h>
#include <stdatomic.h>
#include <string.h>

enum { Device = 2, Stream = 3, Period = 16384 };
static AudioServerPlugInDriverInterface interface;
static AudioServerPlugInDriverInterface *driver = &interface;
static _Atomic UInt32 refs = 1;
static _Atomic UInt32 running;
static pthread_mutex_t clock_lock = PTHREAD_MUTEX_INITIALIZER;
static _Atomic UInt64 origin;
static UInt64 ticks_per_period_num, ticks_per_period_den;
static _Atomic UInt64 seed = 2;
static const AudioObjectID device = Device, stream = Stream;
static const UInt32 yes = 1, no = 0, period = Period;
static const UInt32 transport = kAudioDeviceTransportTypeVirtual;
static const UInt32 clock_algorithm = kAudioDeviceClockAlgorithmRaw;
static const AudioChannelLayout layout = { .mChannelLayoutTag = kAudioChannelLayoutTag_Stereo };
static const UInt32 terminal = kAudioStreamTerminalTypeSpeaker;
static const UInt32 stereo[] = { 1, 2 };
static const Float64 rate = PLAIN_SPEAKER_RATE;
static const AudioValueRange rates = { PLAIN_SPEAKER_RATE, PLAIN_SPEAKER_RATE };
#define STREAM_FORMAT { PLAIN_SPEAKER_RATE, kAudioFormatLinearPCM, \
    kAudioFormatFlagsNativeFloatPacked, 8, 1, 8, 2, 32, 0 }
static const AudioStreamBasicDescription format = STREAM_FORMAT;
static const AudioStreamRangedDescription formats = { STREAM_FORMAT, { PLAIN_SPEAKER_RATE, PLAIN_SPEAKER_RATE } };

static HRESULT query(void *self, REFIID iid, LPVOID *out) {
    if (self != &driver || !out) return E_POINTER;
    *out = NULL;
    CFUUIDRef id = CFUUIDCreateFromUUIDBytes(NULL, iid);
    if (!id) return E_NOINTERFACE;
    Boolean match = CFEqual(id, IUnknownUUID) || CFEqual(id, kAudioServerPlugInDriverInterfaceUUID);
    CFRelease(id);
    if (!match) return E_NOINTERFACE;
    atomic_fetch_add_explicit(&refs, 1, memory_order_relaxed);
    *out = &driver;
    return S_OK;
}
static ULONG retain(void *self) { return atomic_fetch_add_explicit(&refs, 1, memory_order_relaxed) + 1; }
static ULONG release(void *self) { return atomic_fetch_sub_explicit(&refs, 1, memory_order_relaxed) - 1; }
static OSStatus initialize(AudioServerPlugInDriverRef self, AudioServerPlugInHostRef host) {
    mach_timebase_info_data_t info;
    if (self != &driver || !host || mach_timebase_info(&info) != KERN_SUCCESS || !info.numer || !info.denom)
        return kAudioHardwareUnspecifiedError;
    ticks_per_period_num = (UInt64)Period * info.denom * NSEC_PER_SEC;
    ticks_per_period_den = (UInt64)info.numer * PLAIN_SPEAKER_RATE;
    return 0;
}
static OSStatus create(AudioServerPlugInDriverRef self, CFDictionaryRef desc, const AudioServerPlugInClientInfo *client, AudioObjectID *id) { return kAudioHardwareUnsupportedOperationError; }
static OSStatus destroy(AudioServerPlugInDriverRef self, AudioObjectID id) { return kAudioHardwareUnsupportedOperationError; }
static OSStatus client_change(AudioServerPlugInDriverRef self, AudioObjectID id, const AudioServerPlugInClientInfo *client) {
    return self == &driver && id == Device ? 0 : kAudioHardwareBadObjectError;
}
static OSStatus configuration(AudioServerPlugInDriverRef self, AudioObjectID id, UInt64 action, void *info) { return kAudioHardwareUnsupportedOperationError; }

typedef struct { const void *bytes; UInt32 size; CFStringRef text; } Property;
#define DATA(x) (Property){ &(x), sizeof(x), NULL }
#define TEXT(x) (Property){ NULL, sizeof(CFStringRef), CFSTR(x) }
#define EMPTY (Property){ "", 0, NULL }
#define UNKNOWN (Property){ NULL, 0, NULL }

static Property property(AudioObjectID id, const AudioObjectPropertyAddress *addr) {
    if (!addr || id < kAudioObjectPlugInObject || id > Stream) return UNKNOWN;
    static const AudioClassID object = kAudioObjectClassID;
    static const AudioClassID classes[] = { 0, kAudioPlugInClassID, kAudioDeviceClassID, kAudioStreamClassID };
    static const AudioObjectID owners[] = { 0, 0, kAudioObjectPlugInObject, Device };
    Boolean output = addr->mScope == kAudioObjectPropertyScopeOutput;
    Boolean input = addr->mScope == kAudioObjectPropertyScopeInput;
    switch (addr->mSelector) {
        case kAudioObjectPropertyBaseClass: return DATA(object);
        case kAudioObjectPropertyClass: return DATA(classes[id]);
        case kAudioObjectPropertyOwner: return DATA(owners[id]);
        case kAudioObjectPropertyName: return TEXT(PLAIN_SPEAKER_NAME);
        case kAudioObjectPropertyManufacturer: return TEXT("PlainApp");
        case kAudioObjectPropertyOwnedObjects:
            return id == kAudioObjectPlugInObject ? DATA(device) : id == Device && !input ? DATA(stream) : EMPTY;
    }
    if (id == kAudioObjectPlugInObject) {
        switch (addr->mSelector) {
            case kAudioPlugInPropertyResourceBundle: return TEXT("");
            case kAudioPlugInPropertyBundleID: return TEXT(PLAIN_SPEAKER_UID);
            case kAudioPlugInPropertyDeviceList: return DATA(device);
            case kAudioPlugInPropertyBoxList: return EMPTY;
            case kAudioPlugInPropertyTranslateUIDToDevice: return DATA(device);
            default: return UNKNOWN;
        }
    }
    if (id == Device) {
        switch (addr->mSelector) {
            case kAudioDevicePropertyDeviceUID:
            case kAudioDevicePropertyModelUID: return TEXT(PLAIN_SPEAKER_UID);
            case kAudioDevicePropertyTransportType: return DATA(transport);
            case kAudioDevicePropertyRelatedDevices: return DATA(device);
            case kAudioDevicePropertyClockDomain:
            case kAudioDevicePropertyIsHidden: return DATA(no);
            case kAudioDevicePropertyDeviceIsAlive: return DATA(yes);
            case kAudioDevicePropertyDeviceIsRunning: return DATA(no); // Filled by get.
            case kAudioDevicePropertyDeviceCanBeDefaultDevice:
            case kAudioDevicePropertyDeviceCanBeDefaultSystemDevice: return output ? DATA(yes) : DATA(no);
            case kAudioDevicePropertyLatency:
            case kAudioDevicePropertySafetyOffset: return DATA(no);
            case kAudioDevicePropertyStreams: return input ? EMPTY : DATA(stream);
            case kAudioObjectPropertyControlList: return EMPTY;
            case kAudioDevicePropertyNominalSampleRate: return DATA(rate);
            case kAudioDevicePropertyAvailableNominalSampleRates: return DATA(rates);
            case kAudioDevicePropertyPreferredChannelsForStereo: return output ? DATA(stereo) : UNKNOWN;
            case kAudioDevicePropertyPreferredChannelLayout: return output ? DATA(layout) : UNKNOWN;
            case kAudioDevicePropertyClockAlgorithm: return DATA(clock_algorithm);
            case kAudioDevicePropertyClockIsStable: return DATA(yes);
            case kAudioDevicePropertyZeroTimeStampPeriod: return DATA(period);
            default: return UNKNOWN;
        }
    }
    switch (addr->mSelector) {
        case kAudioStreamPropertyIsActive:
        case kAudioStreamPropertyStartingChannel: return DATA(yes);
        case kAudioStreamPropertyDirection:
        case kAudioStreamPropertyLatency: return DATA(no);
        case kAudioStreamPropertyTerminalType: return DATA(terminal);
        case kAudioStreamPropertyVirtualFormat:
        case kAudioStreamPropertyPhysicalFormat: return DATA(format);
        case kAudioStreamPropertyAvailableVirtualFormats:
        case kAudioStreamPropertyAvailablePhysicalFormats: return DATA(formats);
        default: return UNKNOWN;
    }
}
static Boolean has(AudioServerPlugInDriverRef self, AudioObjectID id, pid_t pid, const AudioObjectPropertyAddress *addr) {
    Property p = property(id, addr);
    return self == &driver && (p.bytes || p.text);
}
static OSStatus settable(AudioServerPlugInDriverRef self, AudioObjectID id, pid_t pid, const AudioObjectPropertyAddress *addr, Boolean *value) {
    if (!value) return kAudioHardwareIllegalOperationError;
    if (!has(self, id, pid, addr)) return kAudioHardwareUnknownPropertyError;
    *value = false;
    return 0;
}
static OSStatus size(AudioServerPlugInDriverRef self, AudioObjectID id, pid_t pid, const AudioObjectPropertyAddress *addr,
                     UInt32 qsize, const void *qualifier, UInt32 *out) {
    if (!out) return kAudioHardwareIllegalOperationError;
    if (!has(self, id, pid, addr)) return kAudioHardwareUnknownPropertyError;
    *out = property(id, addr).size;
    return 0;
}
static OSStatus get(AudioServerPlugInDriverRef self, AudioObjectID id, pid_t pid, const AudioObjectPropertyAddress *addr,
                    UInt32 qsize, const void *qualifier, UInt32 capacity, UInt32 *used, void *out) {
    if (!used || !out) return kAudioHardwareIllegalOperationError;
    Property p = property(id, addr);
    if (self != &driver || (!p.bytes && !p.text)) return kAudioHardwareUnknownPropertyError;
    if (capacity < p.size) {
        switch (addr->mSelector) {
            case kAudioObjectPropertyOwnedObjects:
            case kAudioPlugInPropertyDeviceList:
            case kAudioDevicePropertyStreams:
            case kAudioDevicePropertyRelatedDevices: *used = 0; return 0;
            default: return kAudioHardwareBadPropertySizeError;
        }
    }
    if (p.text) {
        CFStringRef value = CFRetain(p.text);
        memcpy(out, &value, sizeof(value));
    } else if (addr->mSelector == kAudioPlugInPropertyTranslateUIDToDevice) {
        if (qsize != sizeof(CFStringRef) || !qualifier) return kAudioHardwareBadPropertySizeError;
        CFStringRef uid;
        memcpy(&uid, qualifier, sizeof(uid));
        AudioObjectID value = uid && CFEqual(uid, CFSTR(PLAIN_SPEAKER_UID)) ? Device : kAudioObjectUnknown;
        memcpy(out, &value, sizeof(value));
    } else if (addr->mSelector == kAudioDevicePropertyDeviceIsRunning) {
        UInt32 value = atomic_load_explicit(&running, memory_order_relaxed) > 0;
        memcpy(out, &value, sizeof(value));
    } else {
        memcpy(out, p.bytes, p.size);
    }
    *used = p.size;
    return 0;
}
static OSStatus set(AudioServerPlugInDriverRef self, AudioObjectID id, pid_t pid, const AudioObjectPropertyAddress *addr,
                    UInt32 qsize, const void *qualifier, UInt32 size, const void *value) {
    return has(self, id, pid, addr) ? kAudioHardwareIllegalOperationError : kAudioHardwareUnknownPropertyError;
}
static OSStatus start(AudioServerPlugInDriverRef self, AudioObjectID id, UInt32 client) {
    if (self != &driver || id != Device) return kAudioHardwareBadObjectError;
    pthread_mutex_lock(&clock_lock);
    if (atomic_fetch_add_explicit(&running, 1, memory_order_relaxed) == 0) {
        atomic_fetch_add_explicit(&seed, 1, memory_order_seq_cst);
        atomic_store_explicit(&origin, mach_absolute_time(), memory_order_seq_cst);
        atomic_fetch_add_explicit(&seed, 1, memory_order_seq_cst);
    }
    pthread_mutex_unlock(&clock_lock);
    return 0;
}
static OSStatus stop(AudioServerPlugInDriverRef self, AudioObjectID id, UInt32 client) {
    if (self != &driver || id != Device) return kAudioHardwareBadObjectError;
    pthread_mutex_lock(&clock_lock);
    if (atomic_load_explicit(&running, memory_order_relaxed)) atomic_fetch_sub_explicit(&running, 1, memory_order_relaxed);
    pthread_mutex_unlock(&clock_lock);
    return 0;
}
static OSStatus timestamp(AudioServerPlugInDriverRef self, AudioObjectID id, UInt32 client, Float64 *sample, UInt64 *host, UInt64 *out_seed) {
    if (self != &driver || id != Device) return kAudioHardwareBadObjectError;
    if (!sample || !host || !out_seed || !ticks_per_period_num) return kAudioHardwareIllegalOperationError;
    const UInt64 generation = atomic_load_explicit(&seed, memory_order_seq_cst);
    const UInt64 anchor = atomic_load_explicit(&origin, memory_order_seq_cst);
    if ((generation & 1) || generation != atomic_load_explicit(&seed, memory_order_seq_cst))
        return kAudioHardwareNotRunningError;
    UInt64 base = anchor;
    UInt64 now = mach_absolute_time();
    if (!base || base > now) base = now;
    UInt64 periods = (UInt64)((__uint128_t)(now - base) * ticks_per_period_den / ticks_per_period_num);
    *sample = (Float64)periods * Period;
    *host = base + (UInt64)((__uint128_t)periods * ticks_per_period_num / ticks_per_period_den);
    *out_seed = generation;
    return 0;
}
static OSStatus will(AudioServerPlugInDriverRef self, AudioObjectID id, UInt32 client, UInt32 op, Boolean *perform, Boolean *in_place) {
    if (self != &driver || id != Device) return kAudioHardwareBadObjectError;
    if (!perform || !in_place) return kAudioHardwareIllegalOperationError;
    *perform = op == kAudioServerPlugInIOOperationWriteMix;
    *in_place = true;
    return 0;
}
static OSStatus cycle(AudioServerPlugInDriverRef self, AudioObjectID id, UInt32 client, UInt32 op,
                      UInt32 frames, const AudioServerPlugInIOCycleInfo *info) {
    return self == &driver && id == Device ? 0 : kAudioHardwareBadObjectError;
}
static OSStatus write_output(AudioServerPlugInDriverRef self, AudioObjectID id, AudioObjectID stream_id,
                             UInt32 client, UInt32 op, UInt32 frames, const AudioServerPlugInIOCycleInfo *info,
                             void *main_buffer, void *secondary_buffer) {
    if (stream_id != Stream) return kAudioHardwareBadObjectError;
    return cycle(self, id, client, op, frames, info);
}

static AudioServerPlugInDriverInterface interface = {
    NULL, query, retain, release, initialize, create, destroy, client_change, client_change,
    configuration, configuration, has, settable, size, get, set, start, stop, timestamp,
    will, cycle, write_output, cycle
};

__attribute__((visibility("default")))
void *PlainSpeakerFactory(CFAllocatorRef allocator, CFUUIDRef type) {
    return type && CFEqual(type, kAudioServerPlugInTypeUUID) ? &driver : NULL;
}
