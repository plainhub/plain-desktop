#import <Cocoa/Cocoa.h>
#import <AVFoundation/AVFoundation.h>
#import "macos_video.h"

// The WebView's existing transparent control overlay owns pointer events.
@interface PlainMirrorView : NSView
@end
@implementation PlainMirrorView
- (BOOL)isFlipped { return YES; }
- (NSView *)hitTest:(NSPoint)point { return nil; }
@end

@interface PlainMirror : NSObject
@property(nonatomic) uint8_t turns;
@property(nonatomic,strong) PlainMirrorView *view;
@property(nonatomic,strong) AVSampleBufferDisplayLayer *display;
- (BOOL)configure:(const uint8_t *)sps length:(size_t)n pps:(const uint8_t *)pps length:(size_t)m;
- (BOOL)push:(const uint8_t *)bytes length:(size_t)length key:(BOOL)key;
- (void)detach;
@end

@implementation PlainMirror {
    VTDecompressionSessionRef _decoder;
    CMVideoFormatDescriptionRef _format;
    CMVideoFormatDescriptionRef _output;
    NSMutableData *_scratch;
    CMSampleBufferRef _pending;
    BOOL _closed;
    BOOL _failed;
}

- (CMVideoDimensions)dimensions { return CMVideoFormatDescriptionGetDimensions(_format); }

- (void)dealloc {
    if (_decoder) {
        VTDecompressionSessionInvalidate(_decoder);
        CFRelease(_decoder);
    }
    if (_format) CFRelease(_format);
    if (_output) CFRelease(_output);
    if (_pending) CFRelease(_pending);
}

- (BOOL)configure:(const uint8_t *)sps length:(size_t)n pps:(const uint8_t *)pps length:(size_t)m {
    const uint8_t *sets[] = {sps,pps};
    size_t sizes[] = {n,m};
    if (CMVideoFormatDescriptionCreateFromH264ParameterSets(NULL,2,sets,sizes,4,&_format)) return NO;
    CMVideoDimensions size = CMVideoFormatDescriptionGetDimensions(_format);
    if (size.width <= 0 || size.height <= 0 || size.width > 8192 || size.height > 8192) return NO;
    NSDictionary *spec = @{(id)kVTVideoDecoderSpecification_RequireHardwareAcceleratedVideoDecoder: @YES};
    NSDictionary *output = @{(id)kCVPixelBufferIOSurfacePropertiesKey: @{}};
    if (VTDecompressionSessionCreate(NULL, _format, (__bridge CFDictionaryRef)spec,
            (__bridge CFDictionaryRef)output, NULL, &_decoder)) return NO;
    VTSessionSetProperty(_decoder, kVTDecompressionPropertyKey_RealTime, kCFBooleanTrue);
    _scratch = [NSMutableData data];
    return YES;
}

- (BOOL)submit:(CVPixelBufferRef)image {
    if (!_output && CMVideoFormatDescriptionCreateForImageBuffer(NULL, image, &_output)) return NO;
    CMSampleBufferRef sample = NULL;
    CMSampleTimingInfo timing = {kCMTimeInvalid, CMClockGetTime(CMClockGetHostTimeClock()), kCMTimeInvalid};
    if (CMSampleBufferCreateReadyWithImageBuffer(NULL, image, _output, &timing, &sample)) return NO;
    CFArrayRef attachments = CMSampleBufferGetSampleAttachmentsArray(sample, true);
    CFDictionarySetValue((CFMutableDictionaryRef)CFArrayGetValueAtIndex(attachments, 0),
                         kCMSampleAttachmentKey_DisplayImmediately, kCFBooleanTrue);
    @synchronized (self) {
        if (_closed || _failed) { CFRelease(sample); return NO; }
        BOOL scheduled = _pending != NULL;
        if (_pending) CFRelease(_pending);
        _pending = sample;
        if (scheduled) return YES;
    }
    dispatch_async(dispatch_get_main_queue(), ^{
        CMSampleBufferRef next;
        @synchronized (self) {
            next = self->_pending;
            self->_pending = NULL;
        }
        if (!next) return;
        id<AVQueuedSampleBufferRendering> renderer = self.display;
        AVQueuedSampleBufferRenderingStatus status;
        if (@available(macOS 14.0, *)) {
            renderer = self.display.sampleBufferRenderer;
            status = self.display.sampleBufferRenderer.status;
        } else {
            status = self.display.status;
        }
        if (status == AVQueuedSampleBufferRenderingStatusFailed) {
            @synchronized (self) { self->_failed = YES; }
        } else if (renderer.readyForMoreMediaData) {
            [renderer enqueueSampleBuffer:next];
        }
        CFRelease(next);
    });
    return YES;
}

- (BOOL)push:(const uint8_t *)bytes length:(size_t)length key:(BOOL)key {
    const uint8_t *sets[3] = {};
    size_t sizes[3] = {};
    if (!PlainVideoSlices(bytes, length, NO, key, sets, sizes, _scratch)) return NO;
    return PlainDecodeVideo(_decoder, _format, _scratch, ^BOOL(CVImageBufferRef image) {
        return [self submit:image];
    });
}

- (void)detach {
    @synchronized (self) {
        _closed = YES;
        if (_pending) { CFRelease(_pending); _pending = NULL; }
    }
    void (^remove)(void) = ^{
        [self.view removeFromSuperview];
        self.view = nil;
        self.display = nil;
    };
    if ([NSThread isMainThread]) remove();
    else dispatch_async(dispatch_get_main_queue(), remove);
}
@end

void *plain_mirror_create(void *web) {
    NSView *host = (__bridge NSView *)web;
    if (![NSThread isMainThread] || !host) return NULL;
    PlainMirror *mirror = [PlainMirror new];
    mirror.view = [[PlainMirrorView alloc] initWithFrame:NSZeroRect];
    mirror.view.hidden = YES;
    mirror.display = [AVSampleBufferDisplayLayer layer];
    mirror.display.videoGravity = AVLayerVideoGravityResizeAspect;
    mirror.view.wantsLayer = YES;
    [mirror.view.layer addSublayer:mirror.display];
    [host addSubview:mirror.view positioned:NSWindowAbove relativeTo:nil];
    return (__bridge_retained void *)mirror;
}

static void layoutDisplay(PlainMirror *mirror) {
    NSRect bounds = mirror.view.bounds;
    CGFloat w = bounds.size.width, h = bounds.size.height;
    mirror.display.position = CGPointMake(w / 2, h / 2);
    mirror.display.bounds = mirror.turns & 1 ? CGRectMake(0, 0, h, w) : bounds;
    mirror.display.affineTransform = CGAffineTransformMakeRotation(mirror.turns * M_PI_2);
}

void plain_mirror_rotate(void *p, uint8_t turns) {
    PlainMirror *mirror = (__bridge PlainMirror *)p;
    dispatch_async(dispatch_get_main_queue(), ^{
        [CATransaction begin];
        [CATransaction setDisableActions:YES];
        mirror.turns = turns;
        layoutDisplay(mirror);
        [CATransaction commit];
    });
}

void plain_mirror_layout(void *p, double x, double y, double w, double h) {
    PlainMirror *mirror = (__bridge PlainMirror *)p;
    NSView *host = mirror.view.superview;
    if (!host || w <= 0 || h <= 0) { mirror.view.hidden = YES; return; }
    NSRect b = host.bounds;
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    mirror.view.frame = NSMakeRect(b.origin.x + x*b.size.width,
        b.origin.y + (host.isFlipped ? y : 1-y-h)*b.size.height, w*b.size.width, h*b.size.height);
    layoutDisplay(mirror);
    mirror.view.hidden = NO;
    [CATransaction commit];
}

bool plain_mirror_configure(void *p, const uint8_t *sps, size_t n, const uint8_t *pps, size_t m,
                            uint32_t *width, uint32_t *height) {
    @autoreleasepool {
        PlainMirror *mirror = (__bridge PlainMirror *)p;
        if (![mirror configure:sps length:n pps:pps length:m]) return false;
        CMVideoDimensions size = [mirror dimensions];
        *width = size.width;
        *height = size.height;
        return true;
    }
}

bool plain_mirror_push(void *p, const uint8_t *bytes, size_t n, bool key) {
    @autoreleasepool {
        return [(__bridge PlainMirror *)p push:bytes length:n key:key];
    }
}
void plain_mirror_detach(void *p) { [(__bridge PlainMirror *)p detach]; }
void plain_mirror_release(void *p) { CFRelease(p); }
