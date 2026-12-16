#pragma once
#import <Foundation/Foundation.h>
#import <arpa/inet.h>
#import <VideoToolbox/VideoToolbox.h>

// Parameter set pointers borrow the input. The scratch buffer owns the length-prefixed slices.
static inline BOOL PlainVideoSlices(const uint8_t *bytes, size_t length, BOOL hevc, BOOL key,
        const uint8_t **sets, size_t *sizes, NSMutableData *data) {
    if (!bytes || !length || length > UINT32_MAX) return NO;
    data.length = 0;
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
    return data.length != 0;
}

// The sample borrows data only for the duration of this synchronous decode.
static inline BOOL PlainDecodeVideo(VTDecompressionSessionRef session,
        CMVideoFormatDescriptionRef format, NSMutableData *data, BOOL (^publish)(CVImageBufferRef)) {
    CMBlockBufferRef block = NULL;
    if (CMBlockBufferCreateWithMemoryBlock(NULL, data.mutableBytes, data.length,
            kCFAllocatorNull, NULL, 0, data.length, 0, &block)) return NO;
    CMSampleBufferRef sample = NULL;
    size_t size = data.length;
    OSStatus result = CMSampleBufferCreateReady(NULL, block, format, 1, 0, NULL, 1, &size, &sample);
    CFRelease(block);
    if (result) return NO;
    __block BOOL ok = NO;
    result = VTDecompressionSessionDecodeFrameWithOutputHandler(session, sample, 0, NULL,
        ^(OSStatus status, VTDecodeInfoFlags flags, CVImageBufferRef image, CMTime pts, CMTime duration) {
            ok = !status && image && publish(image);
        });
    CFRelease(sample);
    return !result && ok;
}
