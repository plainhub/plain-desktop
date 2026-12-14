#import <CoreMediaIO/CMIOExtension.h>
#import <Foundation/Foundation.h>
#import "camera.h"
#import <Security/Security.h>

static BOOL isDesktopWriter(pid_t pid) {
    if (pid <= 0 || !PLAIN_CAMERA_TEAM[0]) return NO;
    NSDictionary *attributes = @{(__bridge NSString *)kSecGuestAttributePid: @(pid),
                                  (__bridge NSString *)kSecGuestAttributeDynamicCode: @YES};
    SecCodeRef code = NULL;
    OSStatus status = SecCodeCopyGuestWithAttributes(NULL, (__bridge CFDictionaryRef)attributes, kSecCSDefaultFlags, &code);
    if (status) {
        NSLog(@"Camera writer lookup failed (%d)", status);
        return NO;
    }
    SecRequirementRef requirement = NULL;
    status = SecRequirementCreateWithString(CFSTR("identifier \"com.ismartcoding.plain.desktop\" and anchor apple generic "
        "and certificate 1[field.1.2.840.113635.100.6.2.6] exists "
        "and certificate leaf[field.1.2.840.113635.100.6.1.13] exists "
        "and certificate leaf[subject.OU] = \"" PLAIN_CAMERA_TEAM "\""), kSecCSDefaultFlags, &requirement);
    if (!status) {
        status = SecCodeCheckValidity(code, kSecCSDefaultFlags, requirement);
        CFRelease(requirement);
    }
    CFRelease(code);
    if (status) NSLog(@"Camera writer validation failed (%d)", status);
    return !status;
}

@interface CameraStream : NSObject <CMIOExtensionStreamSource>
@property(nonatomic, strong) CMIOExtensionStream *stream;
@property(nonatomic, strong) CMIOExtensionStream *output;
@property(nonatomic, strong) dispatch_source_t timer;
@property(nonatomic, strong) CMIOExtensionClient *sender;
@property(nonatomic) BOOL pending;
@property(atomic, strong) NSArray<CMIOExtensionStreamFormat *> *formats;
@end

@implementation CameraStream
- (NSSet *)availableProperties {
    NSMutableSet *names = [NSMutableSet setWithObjects:CMIOExtensionPropertyStreamActiveFormatIndex,
        CMIOExtensionPropertyStreamFrameDuration, nil];
    if (self.output) {
        [names addObject:CMIOExtensionPropertyStreamSinkBufferQueueSize];
        [names addObject:CMIOExtensionPropertyStreamSinkBuffersRequiredForStartup];
    }
    return names;
}
- (CMIOExtensionStreamProperties *)streamPropertiesForProperties:(NSSet *)names error:(NSError **)error {
    CMIOExtensionStreamProperties *values = [[CMIOExtensionStreamProperties alloc] initWithDictionary:@{}];
    values.activeFormatIndex = @0;
    values.frameDuration = CFBridgingRelease(CMTimeCopyAsDictionary(CMTimeMake(1, CameraRate), NULL));
    if (self.output) {
        values.sinkBufferQueueSize = @3;
        values.sinkBuffersRequiredForStartup = @1;
    }
    return values;
}
- (BOOL)setStreamProperties:(CMIOExtensionStreamProperties *)properties error:(NSError **)error {
    return properties.activeFormatIndex.integerValue == 0;
}
- (BOOL)authorizedToStartStreamForClient:(CMIOExtensionClient *)client {
    if (!self.output) return YES;
    if (self.sender || !isDesktopWriter(client.pid)) return NO;
    self.sender = client;
    return YES;
}
- (void)forward {
    if (!self.sender || self.pending) return;
    self.pending = YES;
    CMIOExtensionClient *client = self.sender;
    [self.stream consumeSampleBufferFromClient:client completionHandler:^(CMSampleBufferRef buffer, uint64_t sequence,
        CMIOExtensionStreamDiscontinuityFlags flags, BOOL more, NSError *error) {
        if (buffer) CFRetain(buffer);
        dispatch_async(dispatch_get_main_queue(), ^{
            self.pending = NO;
            if (buffer && self.sender == client && !error) {
                CMTime host = CMClockGetTime(CMClockGetHostTimeClock());
                uint64_t now = CMTimeConvertScale(host, NSEC_PER_SEC, kCMTimeRoundingMethod_Default).value;
                [self.output sendSampleBuffer:buffer discontinuity:flags hostTimeInNanoseconds:now];
                [self.stream notifyScheduledOutputChanged:[CMIOExtensionScheduledOutput
                    scheduledOutputWithSequenceNumber:sequence hostTimeInNanoseconds:now]];
            }
            if (buffer) CFRelease(buffer);
        });
    }];
}
- (BOOL)startStreamAndReturnError:(NSError **)error {
    if (!self.output) return YES;
    if (!self.sender) return NO;
    self.timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
    dispatch_source_set_timer(self.timer, DISPATCH_TIME_NOW, NSEC_PER_SEC / CameraRate, NSEC_PER_MSEC);
    dispatch_source_set_event_handler(self.timer, ^{ [self forward]; });
    dispatch_resume(self.timer);
    return YES;
}
- (BOOL)stopStreamAndReturnError:(NSError **)error {
    if (self.timer) dispatch_source_cancel(self.timer);
    self.timer = nil;
    self.sender = nil;
    return YES;
}
@end

@interface CameraDevice : NSObject <CMIOExtensionDeviceSource>
@end
@implementation CameraDevice
- (NSSet *)availableProperties { return [NSSet setWithObject:CMIOExtensionPropertyDeviceModel]; }
- (CMIOExtensionDeviceProperties *)devicePropertiesForProperties:(NSSet *)names error:(NSError **)error {
    CMIOExtensionDeviceProperties *values = [[CMIOExtensionDeviceProperties alloc] initWithDictionary:@{}];
    values.model = @"PlainApp Camera";
    return values;
}
- (BOOL)setDeviceProperties:(CMIOExtensionDeviceProperties *)values error:(NSError **)error { return YES; }
@end

@interface CameraProvider : NSObject <CMIOExtensionProviderSource>
@end
@implementation CameraProvider
- (NSSet *)availableProperties { return [NSSet setWithObject:CMIOExtensionPropertyProviderManufacturer]; }
- (CMIOExtensionProviderProperties *)providerPropertiesForProperties:(NSSet *)names error:(NSError **)error {
    CMIOExtensionProviderProperties *values = [[CMIOExtensionProviderProperties alloc] initWithDictionary:@{}];
    values.manufacturer = @"PlainApp";
    return values;
}
- (BOOL)setProviderProperties:(CMIOExtensionProviderProperties *)values error:(NSError **)error { return YES; }
- (BOOL)connectClient:(CMIOExtensionClient *)client error:(NSError **)error { return YES; }
- (void)disconnectClient:(CMIOExtensionClient *)client {}
@end

int main(void) {
    @autoreleasepool {
        static CameraProvider *source;
        static CameraDevice *deviceSource;
        static CameraStream *input, *output;
        source = [CameraProvider new];
        deviceSource = [CameraDevice new];
        CMIOExtensionProvider *provider = [[CMIOExtensionProvider alloc] initWithSource:source clientQueue:dispatch_get_main_queue()];
        CMIOExtensionDevice *device = [[CMIOExtensionDevice alloc] initWithLocalizedName:@"PlainApp Camera"
            deviceID:[[NSUUID alloc] initWithUUIDString:@PLAIN_CAMERA_UUID] legacyDeviceID:nil source:deviceSource];
        CMVideoFormatDescriptionRef format = NULL;
        if (CMVideoFormatDescriptionCreate(NULL, kCVPixelFormatType_32BGRA, CameraWidth, CameraHeight, NULL, &format)) return 1;
        output = [CameraStream new];
        input = [CameraStream new];
        output.formats = @[[CMIOExtensionStreamFormat streamFormatWithFormatDescription:format
            maxFrameDuration:CMTimeMake(1, CameraRate) minFrameDuration:CMTimeMake(1, CameraRate) validFrameDurations:nil]];
        CFRelease(format);
        input.formats = output.formats;
        output.stream = [[CMIOExtensionStream alloc] initWithLocalizedName:@"PlainApp Camera"
            streamID:[[NSUUID alloc] initWithUUIDString:@"A04313ED-EC36-422A-BC1C-1F76E65A468F"]
            direction:CMIOExtensionStreamDirectionSource clockType:CMIOExtensionStreamClockTypeHostTime source:output];
        input.output = output.stream;
        input.stream = [[CMIOExtensionStream alloc] initWithLocalizedName:@"Phone camera"
            streamID:[[NSUUID alloc] initWithUUIDString:@"ED44226C-0943-4419-8BE9-2D485DC85975"]
            direction:CMIOExtensionStreamDirectionSink clockType:CMIOExtensionStreamClockTypeHostTime source:input];
        NSError *error = nil;
        if (![device addStream:output.stream error:&error] || ![device addStream:input.stream error:&error] ||
            ![provider addDevice:device error:&error]) {
            NSLog(@"Cannot register camera: %@", error);
            return 1;
        }
        [CMIOExtensionProvider startServiceWithProvider:provider];
        dispatch_main();
    }
}
