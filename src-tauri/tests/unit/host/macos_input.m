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
        static uint8_t rgb[1280 * 720 * 3] = { 255, 32, 9 };
        assert(!camera_sample(rgb, sizeof(rgb) - 1));
        CMSampleBufferRef frame = camera_sample(rgb, sizeof(rgb));
        assert(frame);
        CVPixelBufferRef pixels = CMSampleBufferGetImageBuffer(frame);
        assert(CVPixelBufferGetWidth(pixels) == 1280 && CVPixelBufferGetHeight(pixels) == 720);
        assert(CVPixelBufferGetPixelFormatType(pixels) == kCVPixelFormatType_32BGRA);
        assert(!CVPixelBufferLockBaseAddress(pixels, kCVPixelBufferLock_ReadOnly));
        const uint8_t *pixel = CVPixelBufferGetBaseAddress(pixels);
        assert(pixel[0] == 9 && pixel[1] == 32 && pixel[2] == 255 && pixel[3] == 255);
        CVPixelBufferUnlockBaseAddress(pixels, kCVPixelBufferLock_ReadOnly);
        CFRelease(frame);
        puts("PASS: 720p camera samples and BGRA output");
    }
}
