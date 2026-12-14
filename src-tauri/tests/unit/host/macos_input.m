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

static void check_orientation(int orientation, int width, int height, int x, int y, int radius) {
    CGColorSpaceRef color = CGColorSpaceCreateDeviceRGB();
    CGContextRef ctx = CGBitmapContextCreate(NULL, width, height, 8, 0, color, (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
    CGContextSetRGBFillColor(ctx, 1, 1, 1, 1);
    CGContextFillRect(ctx, CGRectMake(0, 0, width, height));
    CGContextSetRGBFillColor(ctx, 1, 0, 0, 1);
    CGContextFillEllipseInRect(ctx, CGRectMake(width / 2 - 30, height / 2 + 90, 60, 60));
    CGImageRef image = CGBitmapContextCreateImage(ctx);
    NSMutableData *bytes = [NSMutableData data];
    CGImageDestinationRef dst = CGImageDestinationCreateWithData((__bridge CFMutableDataRef)bytes, CFSTR("public.jpeg"), 1, NULL);
    NSDictionary *props = @{(__bridge NSString *)kCGImagePropertyOrientation: @(orientation)};
    CGImageDestinationAddImage(dst, image, (__bridge CFDictionaryRef)props);
    assert(CGImageDestinationFinalize(dst));
    CFRelease(dst);
    CGImageRelease(image);
    CGContextRelease(ctx);
    CGColorSpaceRelease(color);
    CMSampleBufferRef frame = decode_frame(bytes.bytes, bytes.length);
    assert(frame);
    CVPixelBufferRef pixels = CMSampleBufferGetImageBuffer(frame);
    assert(CVPixelBufferGetWidth(pixels) == 640 && CVPixelBufferGetHeight(pixels) == 480);
    assert(!CVPixelBufferLockBaseAddress(pixels, kCVPixelBufferLock_ReadOnly));
    const uint8_t *base = CVPixelBufferGetBaseAddress(pixels);
    size_t stride = CVPixelBufferGetBytesPerRow(pixels);
    for (int row = 0; row < 480; row++) {
        for (int col = 0; col < 640; col++) {
            const uint8_t *pixel = base + row * stride + col * 4;
            double distance = hypot(col - x, row - y);
            assert(pixel[2] > 60 && "No padding");
            if (distance < radius - 5) assert(pixel[1] < 80 && "Missing rotated marker");
            if (distance > radius + 5) assert(pixel[1] > 180 && "Misplaced or stretched marker");
        }
    }
    CVPixelBufferUnlockBaseAddress(pixels, kCVPixelBufferLock_ReadOnly);
    CFRelease(frame);
}

int main(void) {
    @autoreleasepool {
        OSSystemExtensionRequest *request = [OSSystemExtensionRequest
            activationRequestForExtension:@PLAIN_CAMERA_ID queue:dispatch_get_main_queue()];
        CameraActivation *activation = [CameraActivation new];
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
        const uint8_t bad[] = {0xff, 0xd8, 0xff, 0xd9};
        assert(!decode_frame(bad, sizeof(bad)));
        for (size_t width = 640; width <= 641; width++) {
            CGColorSpaceRef color = CGColorSpaceCreateDeviceRGB();
            CGContextRef ctx = CGBitmapContextCreate(NULL, width, 480, 8, 0, color, (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
            CGContextSetRGBFillColor(ctx, 1, 0, 0, 1);
            CGContextFillRect(ctx, CGRectMake(0, 0, width, 480));
            CGImageRef image = CGBitmapContextCreateImage(ctx);
            NSMutableData *bytes = [NSMutableData data];
            CGImageDestinationRef dst = CGImageDestinationCreateWithData((__bridge CFMutableDataRef)bytes, CFSTR("public.jpeg"), 1, NULL);
            CGImageDestinationAddImage(dst, image, NULL);
            assert(CGImageDestinationFinalize(dst));
            CFRelease(dst);
            CGImageRelease(image);
            CGContextRelease(ctx);
            CGColorSpaceRelease(color);
            CMSampleBufferRef frame = decode_frame(bytes.bytes, bytes.length);
            if (width != 640) { assert(!frame); continue; }
            assert(frame);
            CVPixelBufferRef pixels = CMSampleBufferGetImageBuffer(frame);
            assert(CVPixelBufferGetWidth(pixels) == width && CVPixelBufferGetHeight(pixels) == 480);
            assert(CVPixelBufferGetPixelFormatType(pixels) == kCVPixelFormatType_32BGRA);
            assert(!CVPixelBufferLockBaseAddress(pixels, kCVPixelBufferLock_ReadOnly));
            const uint8_t *pixel = CVPixelBufferGetBaseAddress(pixels);
            assert(pixel[0] < 5 && pixel[1] < 5 && pixel[2] > 250);
            CVPixelBufferUnlockBaseAddress(pixels, kCVPixelBufferLock_ReadOnly);
            CFRelease(frame);
        }
        check_orientation(1, 640, 480, 320, 120, 30);
        check_orientation(6, 640, 480, 480, 240, 40);
        check_orientation(8, 640, 480, 160, 240, 40);
        check_orientation(3, 640, 480, 320, 360, 30);
        check_orientation(1, 480, 640, 320, 80, 40);
        puts("PASS: JPEG orientation, aspect fill, dimensions and BGRA output");
    }
}
