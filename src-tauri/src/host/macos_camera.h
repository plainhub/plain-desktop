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
    const uint8_t *end = bytes + length;
    while (bytes < end) {
        if (end - bytes >= 4 && !bytes[0] && !bytes[1] && !bytes[2]) ++bytes;
        if (end - bytes < 4 || memcmp(bytes,"\0\0\1",3)) return NO;
        const uint8_t *nal = bytes + 3;
        bytes = memmem(nal, end - nal, "\0\0\1", 3);
        if (!bytes) bytes = end;
        else if (bytes > nal && !bytes[-1]) --bytes;
        if (bytes == nal || (nal[0] & 128)) return NO;
        if (hevc && (bytes - nal < 3 || !(nal[1] & 7))) return NO;
        unsigned kind = hevc ? (nal[0] >> 1) & 63 : nal[0] & 31;
        unsigned first = hevc ? 32 : 7;
        if (kind >= first && kind <= (hevc ? 34 : 8)) {
            if (!key) return NO;
            sets[kind - first] = nal;
            sizes[kind - first] = bytes - nal;
            continue;
        }
        if (hevc ? (kind == 35 || kind == 38 || kind == 39 || kind == 40)
                 : (kind == 6 || kind == 9 || kind == 12)) continue;
        if (hevc ? (kind > 9 && (kind < 16 || kind > 21)) : (kind != 1 && kind != 5)) return NO;
        if (key != (hevc ? kind >= 16 : kind == 5)) return NO;
        uint32_t size = htonl((uint32_t)(bytes - nal));
        [data appendBytes:&size length:4];
        [data appendBytes:nal length:bytes - nal];
    }
    if (!data.length) return NO;
    if (key && ![self configure:sets sizes:sizes hevc:hevc]) return NO;
    if (!_session || CMFormatDescriptionGetMediaSubType(_format) !=
        (hevc ? kCMVideoCodecType_HEVC : kCMVideoCodecType_H264)) return NO;
    CMBlockBufferRef block = NULL;
    if (CMBlockBufferCreateWithMemoryBlock(NULL, data.mutableBytes, data.length,
            kCFAllocatorNull, NULL, 0, data.length, 0, &block)) return NO;
    CMSampleBufferRef sample = NULL;
    size_t size = data.length;
    OSStatus result = CMSampleBufferCreateReady(NULL, block, _format, 1, 0, NULL, 1, &size, &sample);
    CFRelease(block);
    if (result) return NO;
    __block BOOL ok = NO;
    result = VTDecompressionSessionDecodeFrameWithOutputHandler(_session, sample, 0, NULL,
        ^(OSStatus status, VTDecodeInfoFlags flags, CVImageBufferRef image, CMTime pts, CMTime duration) {
            ok = !status && [self publish:image turns:turns queue:queue];
        });
    CFRelease(sample);
    return !result && ok;
}
@end
