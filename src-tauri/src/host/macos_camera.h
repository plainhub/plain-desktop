#import "macos_video.h"
#import <arpa/inet.h>
#import <CoreMedia/CoreMedia.h>
#import <VideoToolbox/VideoToolbox.h>
#import <Accelerate/Accelerate.h>

@interface PlainCameraDecoder : NSObject
- (BOOL)decode:(const uint8_t *)bytes length:(size_t)length hevc:(BOOL)hevc key:(BOOL)key
         turns:(unsigned)turns queue:(CMSimpleQueueRef)queue;
@end

@implementation PlainCameraDecoder {
    VTDecompressionSessionRef _session;
    CMVideoFormatDescriptionRef _format;
    CVPixelBufferPoolRef _pool;
    NSMutableData *_strip;
}

- (void)dealloc {
    if (_session) CFRelease(_session);
    if (_format) CFRelease(_format);
    if (_pool) CFRelease(_pool);
}

- (BOOL)configure:(const uint8_t **)sets sizes:(size_t *)sizes hevc:(BOOL)hevc {
    CMVideoFormatDescriptionRef format = NULL;
    if (!sets[0] || !sets[1] || (hevc && !sets[2])) return NO;
    OSStatus status = hevc
        ? CMVideoFormatDescriptionCreateFromHEVCParameterSets(NULL, 3, sets, sizes, 4, NULL, &format)
        : CMVideoFormatDescriptionCreateFromH264ParameterSets(NULL, 2, sets, sizes, 4, &format);
    if (status) return NO;
    CMVideoDimensions size = CMVideoFormatDescriptionGetDimensions(format);
    if (size.width != CameraWidth || size.height != CameraHeight) {
        CFRelease(format);
        return NO;
    }
    if (_format && CFEqual(_format, format)) {
        CFRelease(format);
        return _session != NULL;
    }
    if (_format) CFRelease(_format);
    _format = format;
    if (_session) {
        VTDecompressionSessionInvalidate(_session);
        CFRelease(_session);
        _session = NULL;
    }
    NSDictionary *options = @{(id)kVTVideoDecoderSpecification_EnableHardwareAcceleratedVideoDecoder: @YES};
    NSDictionary *output = @{(id)kCVPixelBufferIOSurfacePropertiesKey: @{},
                             (id)kCVPixelBufferPixelFormatTypeKey: @(kCVPixelFormatType_32BGRA)};
    if (VTDecompressionSessionCreate(NULL, format, (__bridge CFDictionaryRef)options,
            (__bridge CFDictionaryRef)output, NULL, &_session)) return NO;
    VTSessionSetProperty(_session, kVTDecompressionPropertyKey_RealTime, kCFBooleanTrue);
    return YES;
}

- (BOOL)publish:(CVPixelBufferRef)pixels turns:(unsigned)turns queue:(CMSimpleQueueRef)queue {
    if (!pixels || CVPixelBufferGetWidth(pixels) != CameraWidth ||
        CVPixelBufferGetHeight(pixels) != CameraHeight) return NO;
    if (CMSimpleQueueGetCount(queue)) return YES;
    CVPixelBufferRef rotated = NULL;
    if (turns) {
        if (!_pool) {
            NSDictionary *attrs = @{(id)kCVPixelBufferWidthKey: @(CameraWidth),
                (id)kCVPixelBufferHeightKey: @(CameraHeight),
                (id)kCVPixelBufferPixelFormatTypeKey: @(kCVPixelFormatType_32BGRA),
                (id)kCVPixelBufferIOSurfacePropertiesKey: @{}};
            if (CVPixelBufferPoolCreate(NULL,NULL,(__bridge CFDictionaryRef)attrs,&_pool)) return NO;
        }
        if (CVPixelBufferPoolCreatePixelBuffer(NULL,_pool,&rotated)) return NO;
        if (CVPixelBufferLockBaseAddress(pixels,kCVPixelBufferLock_ReadOnly)) {
            CVPixelBufferRelease(rotated);
            return NO;
        }
        if (CVPixelBufferLockBaseAddress(rotated,0)) {
            CVPixelBufferUnlockBaseAddress(pixels,kCVPixelBufferLock_ReadOnly);
            CVPixelBufferRelease(rotated);
            return NO;
        }
        vImage_Buffer src = {CVPixelBufferGetBaseAddress(pixels), CameraHeight, CameraWidth, CVPixelBufferGetBytesPerRow(pixels)};
        vImage_Buffer dst = {CVPixelBufferGetBaseAddress(rotated), CameraHeight, CameraWidth, CVPixelBufferGetBytesPerRow(rotated)};
        Pixel_8888 black = {0,0,0,255};
        vImage_Error status;
        if (turns == 2) {
            status = vImageRotate90_ARGB8888(&src,&dst,2,black,0);
        } else {
            const size_t strip = CameraHeight * CameraHeight / CameraWidth;
            if (!_strip) _strip = [NSMutableData dataWithLength:strip * CameraHeight * 4];
            src.width = strip;
            src.data = (uint8_t *)src.data + (CameraWidth - strip) / 2 * 4;
            vImage_Buffer temp = {_strip.mutableBytes, strip, CameraHeight, CameraHeight * 4};
            status = vImageRotate90_ARGB8888(&src,&temp,4-turns,black,0);
            if (!status) status = vImageScale_ARGB8888(&temp,&dst,NULL,0);
        }
        CVPixelBufferUnlockBaseAddress(rotated,0);
        CVPixelBufferUnlockBaseAddress(pixels,kCVPixelBufferLock_ReadOnly);
        if (status) {
            CVPixelBufferRelease(rotated);
            return NO;
        }
        pixels = rotated;
    }
    CMVideoFormatDescriptionRef format = NULL;
    CMSampleBufferRef sample = NULL;
    if (!CMVideoFormatDescriptionCreateForImageBuffer(NULL, pixels, &format)) {
        CMSampleTimingInfo timing = {CMTimeMake(1, CameraRate), CMClockGetTime(CMClockGetHostTimeClock()), kCMTimeInvalid};
        CMSampleBufferCreateReadyWithImageBuffer(NULL, pixels, format, &timing, &sample);
        CFRelease(format);
    }
    if (rotated) CVPixelBufferRelease(rotated);
    if (!sample) return NO;
    if (!CMSimpleQueueEnqueue(queue, sample)) return YES;
    CFRelease(sample);
    return NO;
}

- (BOOL)decode:(const uint8_t *)bytes length:(size_t)length hevc:(BOOL)hevc key:(BOOL)key
         turns:(unsigned)turns queue:(CMSimpleQueueRef)queue {
    if (!bytes || !length || length > UINT32_MAX || turns > 3) return NO;
    const uint8_t *sets[3] = {};
    size_t sizes[3] = {};
    // Synchronous VideoToolbox decoding borrows this storage until the sample is released.
    __attribute__((objc_precise_lifetime)) NSMutableData *data = [NSMutableData dataWithCapacity:length];
    if (!PlainVideoSlices(bytes, length, hevc, key, sets, sizes, data)) return NO;
    if (key && ![self configure:sets sizes:sizes hevc:hevc]) return NO;
    if (!_session || CMFormatDescriptionGetMediaSubType(_format) !=
        (hevc ? kCMVideoCodecType_HEVC : kCMVideoCodecType_H264)) return NO;
    return PlainDecodeVideo(_session, _format, data, ^BOOL(CVImageBufferRef image) {
        return [self publish:image turns:turns queue:queue];
    });
}
@end
