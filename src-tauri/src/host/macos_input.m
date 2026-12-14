#import <Foundation/Foundation.h>
#import <objc/runtime.h>
#import <SystemExtensions/SystemExtensions.h>
#import <CoreAudio/CoreAudio.h>
#import <CoreMediaIO/CMIOHardware.h>
#import <CoreMedia/CoreMedia.h>
#import <CoreVideo/CoreVideo.h>
#import <ImageIO/ImageIO.h>
#import "../../macos-speaker/device.h"
#import "../../macos-camera/camera.h"

typedef enum : uint32_t {
    CameraEnable, CameraApproval, CameraReady, CameraLocation, CameraSignature, CameraFailed
} CameraState;

@interface CameraActivation : NSObject <OSSystemExtensionRequestDelegate>
@property (copy) void (^report)(CameraState);
@property BOOL activating;
@property(copy) NSString *bundledVersion;
@end

@implementation CameraActivation
- (void)finish:(CameraState)state {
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

static CMSampleBufferRef decode_frame(const uint8_t *bytes, size_t length) {
    NSData *data = [NSData dataWithBytesNoCopy:(void *)bytes length:length freeWhenDone:NO];
    CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)data, NULL);
    if (!source) return NULL;
    NSDictionary *meta = CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(source, 0, NULL));
    CGImageRef image = NULL;
    int width = [meta[(__bridge NSString *)kCGImagePropertyPixelWidth] intValue];
    int height = [meta[(__bridge NSString *)kCGImagePropertyPixelHeight] intValue];
    int orientation = [meta[(__bridge NSString *)kCGImagePropertyOrientation] intValue];
    if (((width == 640 && height == 480) || (width == 480 && height == 640)) &&
        [(__bridge NSString *)CGImageSourceGetType(source) isEqualToString:@"public.jpeg"])
        image = CGImageSourceCreateImageAtIndex(source, 0, NULL);
    CFRelease(source);
    if (!image) return NULL;
    CVPixelBufferRef pixels = NULL;
    NSDictionary *attributes = @{(__bridge NSString *)kCVPixelBufferIOSurfacePropertiesKey: @{}};
    CVReturn result = CVPixelBufferCreate(NULL, 640, 480, kCVPixelFormatType_32BGRA,
        (__bridge CFDictionaryRef)attributes, &pixels);
    if (result || CVPixelBufferLockBaseAddress(pixels, 0)) {
        CGImageRelease(image);
        CVPixelBufferRelease(pixels);
        return NULL;
    }
    CGColorSpaceRef rgb = CGColorSpaceCreateDeviceRGB();
    CGContextRef context = CGBitmapContextCreate(CVPixelBufferGetBaseAddress(pixels), 640, 480, 8,
        CVPixelBufferGetBytesPerRow(pixels), rgb, kCGBitmapByteOrder32Little | kCGImageAlphaPremultipliedFirst);
    CGColorSpaceRelease(rgb);
    if (context) {
        CGContextTranslateCTM(context, 320, 240);
        bool quarterTurn = orientation == kCGImagePropertyOrientationRight || orientation == kCGImagePropertyOrientationLeft;
        if (quarterTurn) CGContextRotateCTM(context, orientation == kCGImagePropertyOrientationRight ? -M_PI_2 : M_PI_2);
        else if (orientation == kCGImagePropertyOrientationDown) CGContextRotateCTM(context, M_PI);
        CGFloat scale = MAX(640.0 / (quarterTurn ? height : width), 480.0 / (quarterTurn ? width : height));
        CGContextScaleCTM(context, scale, scale);
        CGContextDrawImage(context, CGRectMake(-width / 2, -height / 2, width, height), image);
        CGContextRelease(context);
    }
    CGImageRelease(image);
    CVPixelBufferUnlockBaseAddress(pixels, 0);
    CMVideoFormatDescriptionRef format = NULL;
    CMSampleBufferRef sample = NULL;
    if (context && !CMVideoFormatDescriptionCreateForImageBuffer(NULL, pixels, &format)) {
        CMSampleTimingInfo timing = {CMTimeMake(1, 30), CMClockGetTime(CMClockGetHostTimeClock()), kCMTimeInvalid};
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

void *plain_input_open(bool video) {
    @autoreleasepool {
        UInt32 device = video ? camera() : audio_device(CFSTR(PLAIN_MIC_UID));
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
            if (!CMIOStreamCopyBufferQueue(ids[i], queue_changed, NULL, &input->queue) && input->queue &&
                !CMIODeviceStartStream(device, ids[i])) return input;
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
        CMSampleBufferRef frame = decode_frame(bytes, length);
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
