#undef NDEBUG
#define PLAIN_INPUT_UNIT_TEST
#include "../../../windows-input/devices.cpp"
#include <assert.h>

static BYTE sample[VideoBytes], received[VideoBytes];

struct CameraRead {
    Source *source;
    HANDLE started;
    static DWORD WINAPI run(void *context) {
        auto &test = *static_cast<CameraRead *>(context);
        uint64_t cursor = 0;
        SetEvent(test.started);
        test.source->read(received, cursor);
        return 0;
    }
};

static void assertCompleteCameraFrame(Source *source, ISequentialStream *writer) {
    HANDLE mutex = CreateMutexW(nullptr, FALSE, INPUT_PREFIX L"Camera.1.Lock");
    HANDLE mapping = OpenFileMappingW(FILE_MAP_WRITE, FALSE, source->device.mapping);
    assert(mutex && mapping);
    auto frames = static_cast<Frames *>(MapViewOfFile(mapping, FILE_MAP_WRITE, 0, 0, sizeof(Frames)));
    assert(frames);
    CloseHandle(mapping);
    assert(WaitForSingleObject(mutex, 5000) == WAIT_OBJECT_0);

    CameraRead test{source, CreateEventW(nullptr, TRUE, FALSE, nullptr)};
    assert(test.started);
    InterlockedIncrement(&frames->sequence);
    HANDLE reader = CreateThread(nullptr, 0, CameraRead::run, &test, 0, nullptr);
    assert(reader && WaitForSingleObject(test.started, 5000) == WAIT_OBJECT_0);
    DWORD whileWriting = WaitForSingleObject(reader, 250);
    InterlockedIncrement(&frames->sequence);
    memset(sample, 7, VideoBytes);
    assert(writer->Write(sample, VideoBytes, nullptr) == S_OK);
    assert(ReleaseMutex(mutex));
    CloseHandle(mutex);
    assert(WaitForSingleObject(reader, 5000) == WAIT_OBJECT_0);
    CloseHandle(reader);
    CloseHandle(test.started);
    UnmapViewOfFile(frames);
    assert(whileWriting == WAIT_TIMEOUT && !memcmp(received, sample, VideoBytes));
}

int main(int argc, char **argv) {
    const bool installed = argc >= 2 && !strcmp(argv[1], "--installed");
    assert(SUCCEEDED(CoInitializeEx(nullptr, COINIT_MULTITHREADED)));
    for (auto &d : devices) {
        IClassFactory *factory = nullptr;
        if (installed) {
            assert(CoGetClassObject(d.id, CLSCTX_INPROC_SERVER, nullptr, IID_PPV_ARGS(&factory)) == S_OK);
            if (!d.video && argc == 3) {
                HMODULE loaded = nullptr;
                auto address = (*reinterpret_cast<void ***>(factory))[0];
                assert(GetModuleHandleExA(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS |
                                          GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                                          static_cast<LPCSTR>(address), &loaded));
                char file[32768];
                DWORD size = GetModuleFileNameA(loaded, file, sizeof(file));
                assert(size && size < sizeof(file) && !lstrcmpiA(file, argv[2]));
            }
            ISequentialStream *writer = nullptr;
            assert(factory->CreateInstance(nullptr, IID_PPV_ARGS(&writer)) == S_OK);
            writer->Release();
            IBaseFilter *capture = nullptr;
            assert(factory->CreateInstance(nullptr, IID_PPV_ARGS(&capture)) == S_OK);
            capture->Release();
            factory->Release();
            continue;
        }
        assert(DllGetClassObject(d.id, __uuidof(IClassFactory), reinterpret_cast<void **>(&factory)) == S_OK);
        IBaseFilter *filter = nullptr;
        assert(factory->CreateInstance(nullptr, __uuidof(IBaseFilter), reinterpret_cast<void **>(&filter)) == S_OK);
        IEnumPins *pins = nullptr;
        IPin *pin = nullptr;
        assert(filter->EnumPins(&pins) == S_OK);
        assert(pins->Next(1, &pin, nullptr) == S_OK);
        IAMStreamConfig *config = nullptr;
        assert(pin->QueryInterface(__uuidof(IAMStreamConfig), reinterpret_cast<void **>(&config)) == S_OK);
        AM_MEDIA_TYPE *mt = nullptr;
        assert(config->GetFormat(&mt) == S_OK && pin->QueryAccept(mt) == S_OK);
        assert(mt->majortype == d.major && mt->subtype == d.subtype && mt->lSampleSize == d.bytes);
        CoTaskMemFree(mt->pbFormat);
        CoTaskMemFree(mt);
        config->Release();
        pin->Release();
        pins->Release();
        auto source = static_cast<Source *>(filter);
        for (int round = 1; round <= 2; round++) {
            uint64_t cursor = 0;
            ISequentialStream *writer = nullptr;
            assert(factory->CreateInstance(nullptr, __uuidof(ISequentialStream),
                                           reinterpret_cast<void **>(&writer)) == S_OK);
            memset(sample, round, d.bytes);
            ULONG used = 0;
            assert(writer->Write(sample, 3, &used) == E_INVALIDARG && used == 0);
            assert(writer->Write(sample, d.bytes, &used) == S_OK && used == d.bytes);
            source->read(received, cursor);
            assert(!memcmp(received, sample, d.bytes));
            if (d.video) assertCompleteCameraFrame(source, writer);
            writer->Release();
            source->read(received, cursor);
            for (DWORD i = 0; i < d.bytes; i++)
                assert(received[i] == 0);
        }
        filter->Release();
        factory->Release();
        assert(DllCanUnloadNow() == S_OK);
    }
    CoUninitialize();
}
