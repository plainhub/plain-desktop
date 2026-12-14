#pragma once
#include <stdint.h>
#include <string.h>

enum {
    Width = 1280,
    Height = 720,
    VideoBytes = Width * Height * 3,
    AudioBytes = 960 * 2,
    AudioCapacity = AudioBytes * 5
};
inline bool validFrame(bool video, uint32_t size) {
    return video ? size == VideoBytes : size && size <= 4096 && !(size & 1);
}
struct Frames {
    volatile long sequence;
    uint64_t written;
    uint8_t data[VideoBytes];

    void write(bool video, const uint8_t *src, uint32_t size) {
        if (video) {
            // DirectShow RGB24 uses bottom-up BGR scanlines.
            for (int y = Height - 1; y >= 0; --y) {
                auto dst = data + y * Width * 3;
                for (int x = 0; x < Width; ++x, src += 3, dst += 3) {
                    dst[0] = src[2];
                    dst[1] = src[1];
                    dst[2] = src[0];
                }
            }
        } else {
            auto pos = written % AudioCapacity;
            auto first = size < AudioCapacity - pos ? size : AudioCapacity - pos;
            memcpy(data + pos, src, first);
            memcpy(data, src + first, size - first);
            written += size;
        }
    }

    void read(bool video, uint8_t *dst, uint64_t &cursor) const {
        if (video) {
            memcpy(dst, data, VideoBytes);
            return;
        }
        const uint64_t end = written;
        if (cursor > end || end - cursor > AudioCapacity) cursor = end > AudioBytes ? end - AudioBytes : 0;
        auto count = end - cursor < AudioBytes ? end - cursor : AudioBytes;
        auto pos = cursor % AudioCapacity;
        auto first = count < AudioCapacity - pos ? count : AudioCapacity - pos;
        memcpy(dst, data + pos, first);
        memcpy(dst + first, data, count - first);
        memset(dst + count, 0, AudioBytes - count);
        cursor += count;
    }
};
