#include "device.h"
#include <CoreAudio/AudioServerPlugIn.h>
#include <mach/mach_time.h>
#include <pthread.h>
#include <stdint.h>
#include <math.h>
#include <stdatomic.h>
#include <string.h>

#ifdef PLAIN_MICROPHONE
#define DEVICE_NAME "PlainApp Microphone"
#define DEVICE_UID PLAIN_MIC_UID
enum { Input = 1, Period = 512 };
#else
#define DEVICE_NAME PLAIN_SPEAKER_NAME
#define DEVICE_UID PLAIN_SPEAKER_UID
enum { Input = 0, Period = 16384 };
#endif
enum { Device = 2, Stream, Volume, Mute };
static AudioServerPlugInHostRef audio_host;
static const AudioObjectID owned[] = { Stream, Volume, Mute };
static _Atomic Float32 volume = 1;
static _Atomic UInt32 muted;
static const AudioValueRange db_range = { -96, 0 };
static const UInt32 output_scope = kAudioObjectPropertyScopeOutput;
static const AudioClassID level = kAudioLevelControlClassID, boolean = kAudioBooleanControlClassID;

static Float32 scalar_to_db(Float32 scalar) {
    return scalar > 0 ? fmaxf(-96, 20 * log10f(scalar)) : -96;
}
static Float32 db_to_scalar(Float32 db) {
    return db <= -96 ? 0 : powf(10, fminf(db, 0) / 20);
}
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
static const UInt32 terminal = Input ? kAudioStreamTerminalTypeMicrophone : kAudioStreamTerminalTypeSpeaker;
static const AudioServerPlugInCustomPropertyInfo pcm_property = {
    PLAIN_MIC_PCM, kAudioServerPlugInCustomPropertyDataTypeCFPropertyList, kAudioServerPlugInCustomPropertyDataTypeNone
};
enum { Capacity = 8192 };
static int16_t samples[Capacity];
static _Atomic UInt32 consumed, produced;
static pthread_mutex_t sample_lock = PTHREAD_MUTEX_INITIALIZER;
static pthread_mutex_t reader_lock = PTHREAD_MUTEX_INITIALIZER;

static void write_samples(const UInt8 *pcm, UInt32 count) {
    pthread_mutex_lock(&sample_lock);
    UInt32 end = atomic_load(&produced);
    if (!count || !atomic_load(&running)) {
        pthread_mutex_lock(&reader_lock);
        atomic_store(&consumed, end);
        pthread_mutex_unlock(&reader_lock);
    } else {
        // Only overflow needs to advance the reader before reusing its storage.
        if (end - atomic_load(&consumed) + count > Capacity) {
            pthread_mutex_lock(&reader_lock);
            if (end - atomic_load(&consumed) + count > Capacity)
                atomic_store(&consumed, end + count - Capacity);
            pthread_mutex_unlock(&reader_lock);
        }
        UInt32 offset = end % Capacity;
        UInt32 first = count < Capacity - offset ? count : Capacity - offset;
        memcpy(samples + offset, pcm, first * sizeof(int16_t));
        memcpy(samples, pcm + first * sizeof(int16_t), (count - first) * sizeof(int16_t));
        atomic_store(&produced, end + count);
    }
    pthread_mutex_unlock(&sample_lock);
}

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
    audio_host = host;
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
    if (!addr || id < kAudioObjectPlugInObject || id > (Input ? Stream : Mute)) return UNKNOWN;
    static const AudioClassID object = kAudioObjectClassID;
    static const AudioClassID classes[] = { 0, kAudioPlugInClassID, kAudioDeviceClassID, kAudioStreamClassID, kAudioVolumeControlClassID, kAudioMuteControlClassID };
    static const AudioObjectID owners[] = { 0, 0, kAudioObjectPlugInObject, Device, Device, Device };
    Boolean output = addr->mScope == kAudioObjectPropertyScopeOutput;
    Boolean input = addr->mScope == kAudioObjectPropertyScopeInput;
    Boolean opposite = Input ? output : input;
    Boolean supported = Input ? input : output;
    switch (addr->mSelector) {
        case kAudioObjectPropertyBaseClass: return id == Volume ? DATA(level) : id == Mute ? DATA(boolean) : DATA(object);
        case kAudioObjectPropertyClass: return DATA(classes[id]);
        case kAudioObjectPropertyOwner: return DATA(owners[id]);
        case kAudioObjectPropertyName: return TEXT(DEVICE_NAME);
        case kAudioObjectPropertyManufacturer: return TEXT("PlainApp");
        case kAudioObjectPropertyOwnedObjects:
            if (id == Device && !Input && !opposite) return DATA(owned);
            return id == kAudioObjectPlugInObject ? DATA(device) : id == Device && !opposite ? DATA(stream) : EMPTY;
    }
    if (id == Volume || id == Mute) {
        if (addr->mSelector == kAudioControlPropertyScope) return DATA(output_scope);
        if (addr->mSelector == kAudioControlPropertyElement) return DATA(no);
        if (id == Mute) return addr->mSelector == kAudioBooleanControlPropertyValue ? DATA(no) : UNKNOWN;
        switch (addr->mSelector) {
            case kAudioLevelControlPropertyDecibelRange: return DATA(db_range);
            case kAudioLevelControlPropertyScalarValue:
            case kAudioLevelControlPropertyDecibelValue:
            case kAudioLevelControlPropertyConvertScalarToDecibels:
            case kAudioLevelControlPropertyConvertDecibelsToScalar: return DATA(no);
            default: return UNKNOWN;
        }
    }
    if (id == kAudioObjectPlugInObject) {
        switch (addr->mSelector) {
            case kAudioPlugInPropertyResourceBundle: return TEXT("");
            case kAudioPlugInPropertyBundleID: return TEXT(DEVICE_UID);
            case kAudioPlugInPropertyDeviceList: return DATA(device);
            case kAudioPlugInPropertyBoxList: return EMPTY;
            case kAudioPlugInPropertyTranslateUIDToDevice: return DATA(device);
            default: return UNKNOWN;
        }
    }
    if (id == Device) {
        switch (addr->mSelector) {
            case kAudioObjectPropertyCustomPropertyInfoList: return Input ? DATA(pcm_property) : EMPTY;
            case PLAIN_MIC_PCM: return Input ? TEXT("") : UNKNOWN;
            case kAudioDevicePropertyDeviceUID:
            case kAudioDevicePropertyModelUID: return TEXT(DEVICE_UID);
            case kAudioDevicePropertyTransportType: return DATA(transport);
            case kAudioDevicePropertyRelatedDevices: return DATA(device);
            case kAudioDevicePropertyClockDomain:
            case kAudioDevicePropertyIsHidden: return DATA(no);
            case kAudioDevicePropertyDeviceIsAlive: return DATA(yes);
            case kAudioDevicePropertyDeviceIsRunning: return DATA(no); // Filled by get.
            case kAudioDevicePropertyDeviceCanBeDefaultDevice:
            case kAudioDevicePropertyDeviceCanBeDefaultSystemDevice: return supported ? DATA(yes) : DATA(no);
            case kAudioDevicePropertyLatency:
            case kAudioDevicePropertySafetyOffset: return DATA(no);
            case kAudioDevicePropertyStreams: return opposite ? EMPTY : DATA(stream);
            case kAudioObjectPropertyControlList: return Input || opposite ? EMPTY : (Property){ owned + 1, sizeof(owned) - sizeof(*owned), NULL };
            case kAudioDevicePropertyNominalSampleRate: return DATA(rate);
            case kAudioDevicePropertyAvailableNominalSampleRates: return DATA(rates);
            case kAudioDevicePropertyPreferredChannelsForStereo: return supported ? DATA(stereo) : UNKNOWN;
            case kAudioDevicePropertyPreferredChannelLayout: return supported ? DATA(layout) : UNKNOWN;
            case kAudioDevicePropertyClockAlgorithm: return DATA(clock_algorithm);
            case kAudioDevicePropertyClockIsStable: return DATA(yes);
            case kAudioDevicePropertyZeroTimeStampPeriod: return DATA(period);
            default: return UNKNOWN;
        }
    }
    switch (addr->mSelector) {
        case kAudioStreamPropertyIsActive:
        case kAudioStreamPropertyStartingChannel: return DATA(yes);
        case kAudioStreamPropertyDirection: return Input ? DATA(yes) : DATA(no);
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
    *value = (Input && addr->mSelector == PLAIN_MIC_PCM) ||
        (id == Mute && addr->mSelector == kAudioBooleanControlPropertyValue) ||
        (id == Volume && (addr->mSelector == kAudioLevelControlPropertyScalarValue ||
                          addr->mSelector == kAudioLevelControlPropertyDecibelValue));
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
    if (addr->mSelector == kAudioObjectPropertyOwnedObjects || addr->mSelector == kAudioObjectPropertyControlList) {
        p.size = p.size < capacity ? p.size : capacity - capacity % sizeof(AudioObjectID);
    }
    if (capacity < p.size) {
        switch (addr->mSelector) {
            case kAudioObjectPropertyOwnedObjects:
            case kAudioPlugInPropertyDeviceList:
            case kAudioDevicePropertyStreams:
            case kAudioDevicePropertyRelatedDevices: *used = 0; return 0;
            default: return kAudioHardwareBadPropertySizeError;
        }
    }
    if (id == Mute && addr->mSelector == kAudioBooleanControlPropertyValue) {
        *(UInt32 *)out = atomic_load(&muted);
    } else if (id == Volume && addr->mSelector == kAudioLevelControlPropertyScalarValue) {
        *(Float32 *)out = atomic_load(&volume);
    } else if (id == Volume && addr->mSelector == kAudioLevelControlPropertyDecibelValue) {
        *(Float32 *)out = scalar_to_db(atomic_load(&volume));
    } else if (id == Volume && addr->mSelector == kAudioLevelControlPropertyConvertScalarToDecibels) {
        *(Float32 *)out = scalar_to_db(*(Float32 *)out);
    } else if (id == Volume && addr->mSelector == kAudioLevelControlPropertyConvertDecibelsToScalar) {
        *(Float32 *)out = db_to_scalar(*(Float32 *)out);
    } else if (p.text) {
        CFStringRef value = CFRetain(p.text);
        memcpy(out, &value, sizeof(value));
    } else if (addr->mSelector == kAudioPlugInPropertyTranslateUIDToDevice) {
        if (qsize != sizeof(CFStringRef) || !qualifier) return kAudioHardwareBadPropertySizeError;
        CFStringRef uid;
        memcpy(&uid, qualifier, sizeof(uid));
        AudioObjectID value = uid && CFEqual(uid, CFSTR(DEVICE_UID)) ? Device : kAudioObjectUnknown;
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
    if (id == Volume || id == Mute) {
        Boolean writable = false;
        OSStatus status = settable(self, id, pid, addr, &writable);
        if (status) return status;
        if (!writable) return kAudioHardwareIllegalOperationError;
        if (!value || size != sizeof(UInt32)) return kAudioHardwareBadPropertySizeError;
        AudioObjectPropertyAddress changed[2] = { *addr, *addr };
        if (id == Volume) {
            Float32 v = *(const Float32 *)value;
            if (!isfinite(v)) return kAudioHardwareIllegalOperationError;
            if (addr->mSelector == kAudioLevelControlPropertyDecibelValue) v = db_to_scalar(v);
            v = fmaxf(0, fminf(v, 1));
            if (atomic_exchange(&volume, v) == v) return 0;
            changed[0].mSelector = kAudioLevelControlPropertyScalarValue;
            changed[1].mSelector = kAudioLevelControlPropertyDecibelValue;
        } else {
            UInt32 v = *(const UInt32 *)value != 0;
            if (atomic_exchange(&muted, v) == v) return 0;
        }
        if (audio_host->PropertiesChanged) return audio_host->PropertiesChanged(audio_host, id, id == Volume ? 2 : 1, changed);
        return 0;
    }
    if (Input && self == &driver && id == Device && addr && addr->mSelector == PLAIN_MIC_PCM) {
        if (!value || size != sizeof(CFDataRef)) return kAudioHardwareBadPropertySizeError;
        CFDataRef data;
        memcpy(&data, value, sizeof(data));
        if (!data || CFGetTypeID(data) != CFDataGetTypeID()) return kAudioHardwareIllegalOperationError;
        CFIndex bytes = CFDataGetLength(data);
        if (bytes > 4096 || bytes % 2) return kAudioHardwareBadPropertySizeError;
        write_samples(CFDataGetBytePtr(data), (UInt32)bytes / sizeof(int16_t));
        return 0;
    }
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
    if (atomic_load(&running) && atomic_fetch_sub(&running, 1) == 1 && Input)
        write_samples(NULL, 0);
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
    *perform = op == (Input ? kAudioServerPlugInIOOperationReadInput : kAudioServerPlugInIOOperationWriteMix);
    *in_place = true;
    return 0;
}
static OSStatus cycle(AudioServerPlugInDriverRef self, AudioObjectID id, UInt32 client, UInt32 op,
                      UInt32 frames, const AudioServerPlugInIOCycleInfo *info) {
    return self == &driver && id == Device ? 0 : kAudioHardwareBadObjectError;
}
static OSStatus process_audio(AudioServerPlugInDriverRef self, AudioObjectID id, AudioObjectID stream_id,
                             UInt32 client, UInt32 op, UInt32 frames, const AudioServerPlugInIOCycleInfo *info,
                             void *main_buffer, void *secondary_buffer) {
    if (stream_id != Stream) return kAudioHardwareBadObjectError;
    if (Input && op == kAudioServerPlugInIOOperationReadInput) {
        if (!main_buffer) return kAudioHardwareIllegalOperationError;
        Float32 *out = main_buffer;
        UInt32 count = 0;
        if (!pthread_mutex_trylock(&reader_lock)) {
            UInt32 start = atomic_load(&consumed);
            UInt32 available = atomic_load(&produced) - start;
            count = frames < available ? frames : available;
            for (UInt32 i = 0; i < count; ++i)
                out[2*i] = out[2*i+1] = samples[(start + i) % Capacity] / 32768.0f;
            atomic_store(&consumed, start + count);
            pthread_mutex_unlock(&reader_lock);
        }
        if (count < frames) memset(out + 2*count, 0, (frames - count) * 2 * sizeof(Float32));
    }
    return cycle(self, id, client, op, frames, info);
}

static AudioServerPlugInDriverInterface interface = {
    NULL, query, retain, release, initialize, create, destroy, client_change, client_change,
    configuration, configuration, has, settable, size, get, set, start, stop, timestamp,
    will, cycle, process_audio, cycle
};

__attribute__((visibility("default")))
void *PlainSpeakerFactory(CFAllocatorRef allocator, CFUUIDRef type) {
    return type && CFEqual(type, kAudioServerPlugInTypeUUID) ? &driver : NULL;
}
