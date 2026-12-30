#import "../../../src/host/macos_input.m"
#include <assert.h>

@interface InstalledCamera : NSObject
@property(copy) NSString *bundleVersion;
@end
@implementation InstalledCamera
- (BOOL)isEnabled { return YES; }
- (BOOL)isAwaitingUserApproval { return NO; }
- (BOOL)isUninstalling { return NO; }
@end

@interface TestActivation : CameraActivation
@property BOOL cameraDetected;
@end
@implementation TestActivation
@end

int main(void) {
    @autoreleasepool {
        assert(!plain_camera_bundled());
        assert(plain_camera_hevc() == VTIsHardwareDecodeSupported(kCMVideoCodecType_HEVC));
        assert(!plain_audio_update_available(false, 0));
        assert(!plain_audio_update_available(true, 0));
        OSSystemExtensionRequest *request = [OSSystemExtensionRequest
            activationRequestForExtension:@PLAIN_CAMERA_ID queue:dispatch_get_main_queue()];
        TestActivation *activation = [TestActivation new];
        activation.cameraDetected = YES;
        activation.activating = YES;
        __block CameraState state = CameraEnable;
        activation.report = ^(CameraState next) { state = next; };
        [activation requestNeedsUserApproval:request];
        assert(state == CameraApproval);
        [activation request:request didFinishWithResult:OSSystemExtensionRequestCompleted];
        assert(state == CameraReady);
        activation.report = ^(CameraState next) { state = next; };
        [activation request:request didFailWithError:[NSError errorWithDomain:OSSystemExtensionErrorDomain
            code:OSSystemExtensionErrorCodeSignatureInvalid userInfo:nil]];
        assert(state == CameraSignature);
        activation.report = ^(CameraState next) { state = next; };
        [activation request:request foundProperties:@[]];
        assert(state == CameraEnable);

        InstalledCamera *installed = [InstalledCamera new];
        activation.bundledVersion = @"10";
        installed.bundleVersion = @"2";
        activation.report = ^(CameraState next) { state = next; };
        [activation request:request foundProperties:@[(OSSystemExtensionProperties *)installed]];
        assert(state == CameraEnable && "A newer bundled camera must be offered for activation");
        for (NSString *version in @[@"10", @"11"]) {
            installed.bundleVersion = version;
            activation.report = ^(CameraState next) { state = next; };
            [activation request:request foundProperties:@[(OSSystemExtensionProperties *)installed]];
            assert(state == CameraReady);
        }
        activation.cameraDetected = NO;
        activation.report = ^(CameraState next) { state = next; };
        [activation request:request foundProperties:@[(OSSystemExtensionProperties *)installed]];
        assert(state == CameraNotDetected && "Enabled extension without a CMIO device cannot accept frames");
        activation.report = ^(CameraState next) { state = next; };
        [activation request:request didFinishWithResult:OSSystemExtensionRequestCompleted];
        assert(state == CameraNotDetected);
        NSString *folder = [@(__FILE__) stringByDeletingLastPathComponent];
        PlainCameraDecoder *decoder = [PlainCameraDecoder new];
        Input input = {.decoder = (__bridge void *)decoder};
        assert(!CMSimpleQueueCreate(NULL, 3, &input.queue));
        for (unsigned pass = 0; pass < 3; ++pass) {
            bool hevc = pass == 1;
            NSString *keyName = hevc ? @"top-red.h265" : @"top-red.h264";
            NSString *deltaName = hevc ? @"top-red-delta.h265" : @"top-red-delta.h264";
            NSData *key = [NSData dataWithContentsOfFile:[folder stringByAppendingPathComponent:keyName]];
            NSData *delta = [NSData dataWithContentsOfFile:[folder stringByAppendingPathComponent:deltaName]];
            assert(key.length && delta.length);
            assert(!plain_input_write(&input, delta.bytes, delta.length, hevc, false, 0));
            assert(!plain_input_write(&input, key.bytes, 3, hevc, true, 0));
            assert(!plain_input_write(&input, key.bytes, key.length, hevc, true, 4));
            for (unsigned turn = 0; turn < 4; ++turn) {
                assert(plain_input_write(&input, key.bytes, key.length, hevc, true, turn));
                assert(!plain_input_write(&input, delta.bytes, delta.length, !hevc, false, turn));
                assert(plain_input_write(&input, delta.bytes, delta.length, hevc, false, turn));
                assert(CMSimpleQueueGetCount(input.queue) == 1);
                CMSampleBufferRef frame = (CMSampleBufferRef)CMSimpleQueueDequeue(input.queue);
                CVPixelBufferRef pixels = CMSampleBufferGetImageBuffer(frame);
                assert(CVPixelBufferGetWidth(pixels) == CameraWidth && CVPixelBufferGetHeight(pixels) == CameraHeight);
                assert(CVPixelBufferGetPixelFormatType(pixels) == kCVPixelFormatType_32BGRA);
                assert(!CVPixelBufferLockBaseAddress(pixels, kCVPixelBufferLock_ReadOnly));
                const uint8_t *base = CVPixelBufferGetBaseAddress(pixels);
                size_t stride = CVPixelBufferGetBytesPerRow(pixels);
                const uint8_t *topLeft = base + 8 * stride + 8 * 4;
                const uint8_t *bottomRight = base + 710 * stride + 1270 * 4;
                bool red = turn == 0 || turn == 3;
                assert(topLeft[red ? 2 : 0] > 200 && topLeft[red ? 0 : 2] < 40);
                assert(bottomRight[red ? 0 : 2] > 200 && bottomRight[red ? 2 : 0] < 40);
                CVPixelBufferUnlockBaseAddress(pixels, kCVPixelBufferLock_ReadOnly);
                CFRelease(frame);
                assert(plain_input_write(&input, delta.bytes, delta.length, hevc, false, turn));
                CFRelease(CMSimpleQueueDequeue(input.queue));
            }
        }
        CFRelease(input.queue);
        puts("PASS: H.264 / H.265 switching, 720p BGRA, rotation, cropping and bounded camera output");
    }
}
