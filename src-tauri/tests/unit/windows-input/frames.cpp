#undef NDEBUG
#include "../../../windows-input/frames.h"
#include <assert.h>

static Frames frames = {};
static uint8_t pixels[VideoBytes], output[VideoBytes];

int main() {
    assert(!validFrame(true, VideoBytes - 1) && validFrame(true, VideoBytes));
    assert(!validFrame(false, 0) && !validFrame(false, 4097) && !validFrame(false, 3));
    assert(validFrame(false, 4096));
    pixels[0] = 10;
    pixels[1] = 20;
    pixels[2] = 30;
    pixels[VideoBytes - 1] = 255;
    frames.write(true, pixels, sizeof(pixels));
    uint64_t cursor = 0;
    frames.read(true, output, cursor);
    auto bottom = (Height - 1) * Width * 3;
    assert(output[bottom] == 30 && output[bottom + 1] == 20 && output[bottom + 2] == 10);
    assert(output[(Width - 1) * 3] == 255 && output[0] == 0);
    for (unsigned n = 0; n < AudioBytes; n++)
        pixels[n] = n % 251;
    for (int iteration = 0; iteration < 8; iteration++) {
        frames.write(false, pixels, 600);
        frames.write(false, pixels + 600, AudioBytes - 600);
        frames.read(false, output, cursor);
        assert(!memcmp(output, pixels, AudioBytes));
    }
    frames.read(false, output, cursor);
    for (unsigned n = 0; n < AudioBytes; n++)
        assert(!output[n]);
    for (int n = 1; n <= 7; n++) {
        memset(pixels, n, AudioBytes);
        frames.write(false, pixels, AudioBytes);
    }
    frames.read(false, output, cursor);
    for (unsigned n = 0; n < AudioBytes; n++)
        assert(output[n] == 7);
    frames.write(false, pixels, 234);
    frames.read(false, output, cursor);
    for (unsigned n = 0; n < AudioBytes; n++)
        assert(output[n] == (n < 234 ? 7 : 0));
}
