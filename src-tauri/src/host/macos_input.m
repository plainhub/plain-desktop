#import <Foundation/Foundation.h>
#import <objc/runtime.h>
#import <SystemExtensions/SystemExtensions.h>
#import <CoreAudio/CoreAudio.h>
#import <CoreMediaIO/CMIOHardware.h>
#import <CoreMedia/CoreMedia.h>
#import <CoreVideo/CoreVideo.h>
#import "../../macos-speaker/device.h"
#import "../../macos-camera/camera.h"

typedef enum : uint32_t {
    CameraEnable, CameraApproval, CameraReady, CameraLocation, CameraSignature, CameraFailed, CameraNotDetected
} CameraState;

static CMIODeviceID camera(void);

@interface CameraActivation : NSObject <OSSystemExtensionRequestDelegate>
@property (copy) void (^report)(CameraState);
@property BOOL activating;
@property(copy) NSString *bundledVersion;
@end

@implementation CameraActivation
- (BOOL)cameraDetected {
    return camera() != 0;
}
- (void)finish:(CameraState)state {
    if (state == CameraReady && !self.cameraDetected) state = CameraNotDetected;
    if (self.report) self.report(state);
    self.report = nil;
}
- (OSSystemExtensionReplacementAction)request:(OSSystemExtensionRequest *)request
        actionForReplacingExtension:(OSSystemExtensionProperties *)existing withExtension:(OSSystemExtensionProperties *)replacement {
    return [replacement.bundleVersion compare:existing.bundleVersion options:NSNumericSearch] == NSOrderedDescending
        ? OSSystemExtensionReplacementActionReplace : OSSystemExtensionReplacementActionCancel;
}
- (void)requestNeedsUserApproval:(OSSystemExtensionRequest *)request {
    if (self.report) self.report(CameraApproval);
}
- (void)request:(OSSystemExtensionRequest *)request foundProperties:(NSArray<OSSystemExtensionProperties *> *)properties {
    CameraState state = CameraEnable;
    for (OSSystemExtensionProperties *item in properties) {
        if (item.isUninstalling) continue;
        if (item.isEnabled && [item.bundleVersion compare:self.bundledVersion options:NSNumericSearch] != NSOrderedAscending) {
            state = CameraReady;
            break;
        }
        if (item.isAwaitingUserApproval) state = CameraApproval;
    }
    [self finish:state];
}
- (void)request:(OSSystemExtensionRequest *)request didFinishWithResult:(OSSystemExtensionRequestResult)result {
    if (self.activating) [self finish:result == OSSystemExtensionRequestCompleted ? CameraReady : CameraFailed];
}
- (void)request:(OSSystemExtensionRequest *)request didFailWithError:(NSError *)error {
    NSLog(@"Camera extension request failed: %@", error);
    CameraState state = CameraFailed;
    if ([error.domain isEqualToString:OSSystemExtensionErrorDomain]) {
        if (error.code == OSSystemExtensionErrorUnsupportedParentBundleLocation) state = CameraLocation;
        if (error.code == OSSystemExtensionErrorCodeSignatureInvalid) state = CameraSignature;
    }
    [self finish:state];
}
@end

static NSString *camera_version(void) {
    NSString *path = [NSBundle.mainBundle.bundlePath stringByAppendingPathComponent:
        @"Contents/Library/SystemExtensions/" PLAIN_CAMERA_ID ".systemextension"];
    if (![NSFileManager.defaultManager fileExistsAtPath:[path stringByAppendingPathComponent:@"Contents/embedded.provisionprofile"]]) return nil;
    return [NSBundle bundleWithPath:path].infoDictionary[@"CFBundleVersion"];
}

bool plain_camera_bundled(void) {
    @autoreleasepool { return camera_version().length != 0; }
}

void plain_camera_request(bool activate, void *context, void (*notify)(void *, CameraState, bool)) {
    dispatch_async(dispatch_get_main_queue(), ^{
        CameraActivation *delegate = [CameraActivation new];
        delegate.activating = activate;
        delegate.bundledVersion = camera_version();
        delegate.report = ^(CameraState state) {
            notify(context, state, !activate || state != CameraApproval);
        };
        OSSystemExtensionRequest *request = activate
            ? [OSSystemExtensionRequest activationRequestForExtension:@PLAIN_CAMERA_ID queue:dispatch_get_main_queue()]
            : [OSSystemExtensionRequest propertiesRequestForExtension:@PLAIN_CAMERA_ID queue:dispatch_get_main_queue()];
        request.delegate = delegate;
        // The request delegate is weak and approval can outlive the initiating window.
        objc_setAssociatedObject(request, @selector(requestNeedsUserApproval:), delegate, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        [OSSystemExtensionManager.sharedManager submitRequest:request];
    });
}

static AudioObjectID audio_device(CFStringRef uid) {
    AudioObjectID device = 0;
    UInt32 size = sizeof(device);
    AudioObjectPropertyAddress property = {kAudioHardwarePropertyTranslateUIDToDevice,
        kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain};
    return AudioObjectGetPropertyData(kAudioObjectSystemObject, &property, sizeof(uid), &uid,
        &size, &device) == noErr ? device : 0;
}

static NSData *objects(CMIOObjectID object, UInt32 selector) {
    CMIOObjectPropertyAddress address = {selector, kCMIOObjectPropertyScopeGlobal, kCMIOObjectPropertyElementMain};
    UInt32 size = 0;
    if (CMIOObjectGetPropertyDataSize(object, &address, 0, NULL, &size) || !size) return nil;
    NSMutableData *data = [NSMutableData dataWithLength:size];
    if (CMIOObjectGetPropertyData(object, &address, 0, NULL, size, &size, data.mutableBytes)) return nil;
    data.length = size;
    return data;
}

static CMIODeviceID camera(void) {
    NSData *list = objects(kCMIOObjectSystemObject, kCMIOHardwarePropertyDevices);
    const CMIODeviceID *ids = list.bytes;
    CMIOObjectPropertyAddress uid = {kCMIODevicePropertyDeviceUID, kCMIOObjectPropertyScopeGlobal, kCMIOObjectPropertyElementMain};
    for (NSUInteger i = 0; i < list.length / sizeof(*ids); i++) {
        CFStringRef name = NULL;
        UInt32 size = sizeof(name);
        if (!CMIOObjectGetPropertyData(ids[i], &uid, 0, NULL, size, &size, &name) && name) {
            BOOL match = CFEqual(name, CFSTR(PLAIN_CAMERA_UUID));
            CFRelease(name);
            if (match) return ids[i];
        }
    }
    return 0;
}

static bool audio_property(AudioObjectID device, UInt32 selector, UInt32 *value) {
    AudioObjectPropertyAddress property = {selector, kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain};
    UInt32 size = sizeof(*value);
    return AudioObjectGetPropertyData(device, &property, 0, NULL, &size, value) == noErr;
}

AudioObjectID plain_audio_device(bool input) {
    return audio_device(input ? CFSTR(PLAIN_MIC_UID) : CFSTR(PLAIN_SPEAKER_UID));
}

bool plain_audio_in_use(AudioObjectID device, bool input, bool *isDefault) {
    UInt32 selected, running;
    if (!audio_property(kAudioObjectSystemObject, input ? kAudioHardwarePropertyDefaultInputDevice :
            kAudioHardwarePropertyDefaultOutputDevice, &selected)) return true;
    *isDefault = selected == device;
    if (*isDefault) return true;
    if (!input && (!audio_property(kAudioObjectSystemObject, kAudioHardwarePropertyDefaultSystemOutputDevice,
            &selected) || selected == device)) return true;
    return !audio_property(device, kAudioDevicePropertyDeviceIsRunningSomewhere, &running) || running != 0;
}

static bool microphone_write(AudioObjectID device, const uint8_t *bytes, size_t length) {
    AudioObjectPropertyAddress property = {PLAIN_MIC_PCM, kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain};
    CFDataRef data = CFDataCreate(NULL, bytes, length);
    if (!data) return false;
    OSStatus result = AudioObjectSetPropertyData(device, &property, 0, NULL, sizeof(data), &data);
    CFRelease(data);
    return result == noErr;
}

static CMSampleBufferRef camera_sample(const uint8_t *rgb, size_t length) {
    if (length != CameraWidth * CameraHeight * 3) return NULL;
    CVPixelBufferRef pixels = NULL;
    NSDictionary *attributes = @{(id)kCVPixelBufferIOSurfacePropertiesKey: @{}};
    if (CVPixelBufferCreate(NULL, CameraWidth, CameraHeight, kCVPixelFormatType_32BGRA,
            (__bridge CFDictionaryRef)attributes, &pixels)) return NULL;
    if (CVPixelBufferLockBaseAddress(pixels, 0)) {
        CVPixelBufferRelease(pixels);
        return NULL;
    }
    uint8_t *base = CVPixelBufferGetBaseAddress(pixels);
    for (size_t y = 0; y < CameraHeight; y++) {
        uint8_t *dst = base + y * CVPixelBufferGetBytesPerRow(pixels);
        for (size_t x = 0; x < CameraWidth; x++, rgb += 3, dst += 4) {
            dst[0] = rgb[2];
            dst[1] = rgb[1];
            dst[2] = rgb[0];
            dst[3] = 255;
        }
    }
    CVPixelBufferUnlockBaseAddress(pixels, 0);
    CMVideoFormatDescriptionRef format = NULL;
    CMSampleBufferRef sample = NULL;
    if (!CMVideoFormatDescriptionCreateForImageBuffer(NULL, pixels, &format)) {
        CMSampleTimingInfo timing = {CMTimeMake(1, CameraRate), CMClockGetTime(CMClockGetHostTimeClock()), kCMTimeInvalid};
        CMSampleBufferCreateReadyWithImageBuffer(NULL, pixels, format, &timing, &sample);
        CFRelease(format);
    }
    CVPixelBufferRelease(pixels);
    return sample;
}

typedef struct {
    UInt32 device;
    CMIOStreamID stream;
    CMSimpleQueueRef queue;
} Input;

static void queue_changed(CMIOStreamID stream, void *token, void *context) {}

void *plain_input_open(bool video, bool *detected) {
    @autoreleasepool {
        UInt32 device = video ? camera() : audio_device(CFSTR(PLAIN_MIC_UID));
        *detected = device != 0;
        if (!device) return NULL;
        Input *input = calloc(1, sizeof(Input));
        if (!input) return NULL;
        input->device = device;
        if (!video) return input;
        NSData *list = objects(device, kCMIODevicePropertyStreams);
        const CMIOStreamID *ids = list.bytes;
        CMIOObjectPropertyAddress property = {kCMIOStreamPropertyDirection, kCMIOObjectPropertyScopeGlobal, kCMIOObjectPropertyElementMain};
        for (NSUInteger i = 0; i < list.length / sizeof(*ids); i++) {
            UInt32 direction = 1, size = sizeof(direction);
            if (CMIOObjectGetPropertyData(ids[i], &property, 0, NULL, size, &size, &direction) || direction) continue;
            input->stream = ids[i];
            OSStatus status = CMIOStreamCopyBufferQueue(ids[i], queue_changed, NULL, &input->queue);
            if (!status && input->queue) {
                status = CMIODeviceStartStream(device, ids[i]);
                if (!status) return input;
                NSLog(@"PlainApp Camera stream start failed (%d)", status);
            } else {
                NSLog(@"PlainApp Camera queue unavailable (%d)", status);
            }
            if (input->queue) CFRelease(input->queue);
            break;
        }
        free(input);
        return NULL;
    }
}

bool plain_input_write(Input *input, const uint8_t *bytes, size_t length) {
    @autoreleasepool {
        if (!input->queue) return microphone_write(input->device, bytes, length);
        if (CMSimpleQueueGetFullness(input->queue) >= 1) return true;
        CMSampleBufferRef frame = camera_sample(bytes, length);
        if (!frame) return false;
        if (!CMSimpleQueueEnqueue(input->queue, frame)) return true;
        CFRelease(frame);
        return false;
    }
}

void plain_input_close(Input *input) {
    if (input->queue) {
        CMIODeviceStopStream(input->device, input->stream);
        CFRelease(input->queue);
    } else {
        microphone_write(input->device, NULL, 0);
    }
    free(input);
}
