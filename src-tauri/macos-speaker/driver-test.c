#include "device.h"
#include <CoreAudio/AudioServerPlugIn.h>
#include <assert.h>
#include <dlfcn.h>
#include <stdio.h>
#include <unistd.h>

typedef void *(*Factory)(CFAllocatorRef, CFUUIDRef);
static AudioObjectPropertyAddress address(UInt32 selector, UInt32 scope) {
    return (AudioObjectPropertyAddress){ selector, scope, kAudioObjectPropertyElementMain };
}
int main(int argc, char **argv) {
    assert(argc == 2);
    void *library = dlopen(argv[1], RTLD_NOW | RTLD_LOCAL);
    if (!library) fprintf(stderr, "%s\n", dlerror());
    assert(library);
    Factory make = (Factory)dlsym(library, "PlainSpeakerFactory");
    assert(make && !make(NULL, IUnknownUUID));
    AudioServerPlugInDriverRef d = make(NULL, kAudioServerPlugInTypeUUID);
    assert(d);
    AudioServerPlugInHostInterface host = {0};
    assert(!(*d)->Initialize(d, &host));
    AudioObjectPropertyAddress prop = address(kAudioPlugInPropertyDeviceList, kAudioObjectPropertyScopeGlobal);
    AudioObjectID device = 0;
    UInt32 written = 0;
    assert(!(*d)->GetPropertyData(d, kAudioObjectPlugInObject, 0, &prop, 0, NULL, sizeof(device), &written, &device));
    assert(written == sizeof(device) && device);
    AudioObjectID stream = 0;
    prop = address(kAudioDevicePropertyStreams, kAudioObjectPropertyScopeInput);
    assert(!(*d)->GetPropertyData(d, device, 0, &prop, 0, NULL, sizeof(stream), &written, &stream));
#ifdef PLAIN_MICROPHONE
    assert(written == sizeof(stream) && stream);
    assert(!(*d)->StartIO(d, device, 1));
    prop = address(PLAIN_MIC_PCM, kAudioObjectPropertyScopeGlobal);
    UInt8 pcm[] = {0, 64, 0, 128};
    CFDataRef data = CFDataCreate(NULL, pcm, sizeof(pcm));
    assert(!(*d)->SetPropertyData(d, device, 0, &prop, 0, NULL, sizeof(data), &data));
    CFRelease(data);
    Float32 audio[6];
    assert(!(*d)->DoIOOperation(d, device, stream, 1, kAudioServerPlugInIOOperationReadInput, 3, &(AudioServerPlugInIOCycleInfo){0}, audio, NULL));
    assert(audio[0] == 0.5 && audio[1] == 0.5 && audio[2] == -1 && audio[3] == -1 && audio[4] == 0 && audio[5] == 0);
    assert(!(*d)->StopIO(d, device, 1));
    puts("PASS: HAL microphone PCM, stereo conversion and silence");
#else
    assert(written == 0);
    prop.mScope = kAudioObjectPropertyScopeOutput;
    assert(!(*d)->GetPropertyData(d, device, 0, &prop, 0, NULL, sizeof(stream), &written, &stream));
    assert(written == sizeof(stream) && stream);
    prop = address(kAudioStreamPropertyPhysicalFormat, kAudioObjectPropertyScopeGlobal);
    AudioStreamBasicDescription format;
    assert(!(*d)->GetPropertyData(d, stream, 0, &prop, 0, NULL, sizeof(format), &written, &format));
    assert(format.mSampleRate == PLAIN_SPEAKER_RATE && format.mChannelsPerFrame == 2);
    prop = address(kAudioDevicePropertyZeroTimeStampPeriod, kAudioObjectPropertyScopeGlobal);
    UInt32 period = 0;
    assert(!(*d)->GetPropertyData(d, device, 0, &prop, 0, NULL, sizeof(period), &written, &period));
    assert(period >= 10923);
    assert(!(*d)->StartIO(d, device, 1));
    Float64 sample, later;
    UInt64 host_time, seed, second_seed;
    assert(!(*d)->GetZeroTimeStamp(d, device, 1, &sample, &host_time, &seed));
    usleep((useconds_t)(period * 1000000.0 / PLAIN_SPEAKER_RATE) + 30000);
    assert(!(*d)->GetZeroTimeStamp(d, device, 1, &later, &host_time, &second_seed));
    assert(later > sample && seed == second_seed);
    Boolean performs, in_place;
    assert(!(*d)->WillDoIOOperation(d, device, 1, kAudioServerPlugInIOOperationWriteMix, &performs, &in_place));
    assert(performs && in_place);
    assert(!(*d)->WillDoIOOperation(d, device, 1, kAudioServerPlugInIOOperationReadInput, &performs, &in_place));
    assert(!performs);
    assert(!(*d)->StopIO(d, device, 1));
    assert(!(*d)->StartIO(d, device, 2));
    assert(!(*d)->GetZeroTimeStamp(d, device, 2, &sample, &host_time, &second_seed));
    assert(seed != second_seed);
    assert(!(*d)->StopIO(d, device, 2));
    puts("PASS: HAL factory, output-only stream, format, clock and reopen");
#endif
    return 0;
}
