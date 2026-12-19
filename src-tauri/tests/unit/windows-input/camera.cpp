#include "../../../windows-input/camera-source.cpp"
#include <stdio.h>

static BYTE rgb[VideoBytes];
#define CHECK(x)                                                                                             \
    do {                                                                                                     \
        HRESULT status_ = (x);                                                                               \
        if (FAILED(status_)) {                                                                               \
            printf("FAIL line %d: %s = %08lx\n", __LINE__, #x, status_);                                     \
            return status_;                                                                                  \
        }                                                                                                    \
    } while (0)
static HRESULT event(IMFMediaEventGenerator *obj, MediaEventType expected, IUnknown **value = nullptr) {
    Ptr<IMFMediaEvent> e;
    for (int i = 0; i < 200; i++) {
        auto hr = obj->GetEvent(MF_EVENT_FLAG_NO_WAIT, &e.p);
        if (hr == MF_E_NO_EVENTS_AVAILABLE) {
            Sleep(10);
            continue;
        }
        CHECK(hr);
        break;
    }
    if (!e.p) return HRESULT_FROM_WIN32(ERROR_TIMEOUT);
    MediaEventType t;
    CHECK(e->GetType(&t));
    HRESULT status = S_OK;
    CHECK(e->GetStatus(&status));
    CHECK(status);
    if (t != expected) {
        printf("Event %u, expected %u\n", (unsigned)t, (unsigned)expected);
        return E_UNEXPECTED;
    }
    if (value) {
        PROPVARIANT data = {};
        CHECK(e->GetValue(&data));
        if (data.vt != VT_UNKNOWN) {
            PropVariantClear(&data);
            return E_UNEXPECTED;
        }
        *value = data.punkVal;
    }
    return S_OK;
}
static HRESULT frame(IMFMediaStream *stream, BYTE y, BYTE u, BYTE v) {
    CHECK(stream->RequestSample(nullptr));
    Ptr<IUnknown> unk;
    CHECK(event(stream, MEMediaSample, &unk.p));
    Ptr<IMFSample> sample;
    CHECK(unk->QueryInterface(IID_PPV_ARGS(&sample.p)));
    Ptr<IMFMediaBuffer> buffer;
    CHECK(sample->GetBufferByIndex(0, &buffer.p));
    BYTE *data = nullptr;
    DWORD n = 0;
    CHECK(buffer->Lock(&data, nullptr, &n));
    bool ok = n == bytesNV12 && data[0] == y && data[Width * Height] == u && data[Width * Height + 1] == v;
    if (!ok)
        printf("wrong NV12: %lu bytes, YUV %u %u %u\n", n, data[0], data[Width * Height],
               data[Width * Height + 1]);
    CHECK(buffer->Unlock());
    return ok ? S_OK : E_FAIL;
}
static HRESULT test(bool installed, const wchar_t *cameraClass) {
    GUID id, cls;
    CHECK(CoCreateGuid(&id));
    CHECK(CLSIDFromString(cameraClass, &cls));
    CameraPipe pipe;
    CHECK(pipe.open(id));
    Ptr<IClassFactory> factory;
    if (installed)
        CHECK(CoGetClassObject(cls, CLSCTX_INPROC_SERVER, nullptr, IID_PPV_ARGS(&factory.p)));
    else
        CHECK(DllGetClassObject(cls, IID_PPV_ARGS(&factory.p)));
    Ptr<IMFActivate> act;
    CHECK(factory->CreateInstance(nullptr, IID_PPV_ARGS(&act.p)));
    CHECK(act->SetGUID(SessionKey, id));
    Ptr<IMFMediaSourceEx> source;
    CHECK(act->ActivateObject(IID_PPV_ARGS(&source.p)));
    Ptr<IKsControl> controls;
    CHECK(source->QueryInterface(IID_IKsControl, (void **)&controls.p));
    Ptr<AllocatorControl> alloc;
    CHECK(source->QueryInterface(allocatorID, (void **)&alloc.p));
    DWORD input = 1;
    int usage = 0;
    CHECK(alloc->GetAllocatorUsage(0, &input, &usage));
    if (input || usage != 1) return E_FAIL;
    Ptr<IMFPresentationDescriptor> pd;
    CHECK(source->CreatePresentationDescriptor(&pd.p));
    PROPVARIANT start = {};
    CHECK(source->Start(pd.p, nullptr, &start));
    Ptr<IUnknown> unk;
    CHECK(event(source.p, MENewStream, &unk.p));
    CHECK(event(source.p, MESourceStarted));
    Ptr<IMFMediaStream> video;
    CHECK(unk->QueryInterface(IID_PPV_ARGS(&video.p)));
    CHECK(event(video.p, MEStreamStarted));
    CHECK(frame(video.p, 16, 128, 128));
    // The previous camera class leaves the shared buffer white; start from black so only red is set.
    memset(rgb, 0, VideoBytes);
    for (DWORD i = 0; i < VideoBytes; i += 3)
        rgb[i] = 255;
    pipe.send(rgb);
    CHECK(frame(video.p, 82, 90, 240));
    memset(rgb, 255, VideoBytes);
    pipe.send(rgb);
    CHECK(frame(video.p, 235, 128, 128));
    CHECK(source->Stop());
    CHECK(event(video.p, MEStreamStopped));
    pipe.send(rgb); // observe the disconnected reader before re-opening
    CHECK(event(source.p, MESourceStopped));
    if (video->RequestSample(nullptr) != MF_E_INVALIDREQUEST) return E_FAIL;
    CHECK(source->Start(pd.p, nullptr, &start));
    CHECK(event(source.p, MEUpdatedStream));
    CHECK(event(source.p, MESourceStarted));
    CHECK(event(video.p, MEStreamStarted));
    CHECK(frame(video.p, 16, 128, 128));
    pipe.send(rgb);
    CHECK(frame(video.p, 235, 128, 128));
    CHECK(act->ShutdownObject());
    if (video->RequestSample(nullptr) != MF_E_SHUTDOWN) return E_FAIL;
    return S_OK;
}
// Opt-in test for an interactive Windows 11 session with the MSI installed.
// Exercise the real Frame Server path without using a physical camera.
static HRESULT systemCamera() {
    CameraSession session;
    CHECK(session.start());
    Ptr<IMFMediaSource> source;
    CHECK(session.camera->GetMediaSource(&source.p));
    Ptr<IMFPresentationDescriptor> pd;
    CHECK(source->CreatePresentationDescriptor(&pd.p));
    PROPVARIANT start = {};
    CHECK(source->Start(pd.p, nullptr, &start));
    Ptr<IUnknown> unk;
    CHECK(event(source.p, MENewStream, &unk.p));
    Ptr<IMFMediaStream> video;
    CHECK(unk->QueryInterface(IID_PPV_ARGS(&video.p)));
    CHECK(event(video.p, MEStreamStarted));
    // Frame Server can send a format change or a tick before the first
    // sample, and can already have queued a black frame while starting.
    bool white = false;
    memset(rgb, 255, VideoBytes);
    for (int i = 0; i < 60 && !white; ++i) {
        session.pipe.send(rgb);
        CHECK(video->RequestSample(nullptr));
        for (int j = 0; j < 200; ++j) {
            Ptr<IMFMediaEvent> e;
            auto hr = video->GetEvent(MF_EVENT_FLAG_NO_WAIT, &e.p);
            if (hr == MF_E_NO_EVENTS_AVAILABLE) {
                Sleep(10);
                continue;
            }
            CHECK(hr);
            MediaEventType type;
            HRESULT status;
            CHECK(e->GetType(&type));
            CHECK(e->GetStatus(&status));
            if (type != MEMediaSample) printf("Stream event %u (%08lx)\n", (unsigned)type, status);
            CHECK(status);
            if (type == MEStreamTick) break;
            if (type != MEMediaSample) continue;
            PROPVARIANT data = {};
            CHECK(e->GetValue(&data));
            Ptr<IMFSample> sample;
            hr = data.vt == VT_UNKNOWN ? data.punkVal->QueryInterface(IID_PPV_ARGS(&sample.p)) : E_UNEXPECTED;
            PropVariantClear(&data);
            CHECK(hr);
            Ptr<IMFMediaBuffer> buffer;
            CHECK(sample->ConvertToContiguousBuffer(&buffer.p));
            BYTE* pixels = nullptr;
            DWORD size = 0;
            CHECK(buffer->Lock(&pixels, nullptr, &size));
            white = size >= bytesNV12 && pixels[0] == 235 && pixels[Width*Height] == 128 &&
                    pixels[Width*Height+1] == 128;
            if (i==0 || white) printf("Frame %d: %lu bytes, Y=%d, connected=%d\n", i,size,
                                     size ? pixels[0] : -1, session.pipe.connected);
            CHECK(buffer->Unlock());
            break;
        }
    }
    if (!white) return HRESULT_FROM_WIN32(ERROR_TIMEOUT);
    CHECK(source->Stop());
    return S_OK;
}
int main(int argc, char **argv) {
    if (FAILED(CoInitializeEx(nullptr, COINIT_MULTITHREADED)) || FAILED(MFStartup(MF_VERSION))) return 2;
    const bool installed = argc >= 2 && !strcmp(argv[1], "--installed");
    HRESULT hr = S_OK;
    if (argc == 2 && !strcmp(argv[1], "--system")) {
        hr = systemCamera();
    } else if (installed) {
        hr = test(true, CameraClasses[argc == 3 && !strcmp(argv[2], "exe")]);
    } else {
        for (auto cls : CameraClasses) {
            hr = test(false, cls);
            if (FAILED(hr)) break;
        }
    }
    MFShutdown();
    CoUninitialize();
    printf("Media Foundation test: %08lx; live objects: %ld\n", hr, live);
    return FAILED(hr) || live != 0;
}
