#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <initguid.h>
#include <dshow.h>
#include "frames.h"
#include "camera-session.h"

static const CLSID micId = {0x30c5408b, 0x0462, 0x4aef, {0x94, 0, 0x0e, 0xb7, 0xdb, 0x91, 0xb0, 0x92}};
static const CLSID cameraId = {0x6cb2914c, 0x41c7, 0x415e, {0x92, 0x1c, 0x52, 0x2f, 0x5f, 0x27, 0xc4, 0x3f}};
struct Device {
    const CLSID &id, &category;
    const GUID &major, &subtype, &format;
    const wchar_t *name, *mapping;
    DWORD bytes;
    bool video;
};
#ifdef PLAIN_INPUT_UNIT_TEST
#define INPUT_PREFIX L"Local\\PlainApp.Tests."
#else
#define INPUT_PREFIX L"Local\\PlainApp."
#endif
static constexpr wchar_t cameraLockName[] = INPUT_PREFIX L"Camera.1.Lock";
static const Device devices[] = {
    {micId, CLSID_AudioInputDeviceCategory, MEDIATYPE_Audio, MEDIASUBTYPE_PCM, FORMAT_WaveFormatEx,
     L"PlainApp Microphone", INPUT_PREFIX L"Mic.1", AudioBytes, false},
    {cameraId, CLSID_VideoInputDeviceCategory, MEDIATYPE_Video, MEDIASUBTYPE_RGB24, FORMAT_VideoInfo,
     L"PlainApp Camera", INPUT_PREFIX L"Camera.1", VideoBytes, true}};
static HMODULE module;
static LONG objects;
struct Object {
    LONG refs = 1;
    Object() { InterlockedIncrement(&objects); }
    virtual ~Object() { InterlockedDecrement(&objects); }
    static void *operator new(size_t size) noexcept { return HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, size); }
    static void operator delete(void *p) { HeapFree(GetProcessHeap(), 0, p); }
    ULONG release() {
        ULONG count = InterlockedDecrement(&refs);
        if (!count) delete this;
        return count;
    }
    HRESULT give(void **out, IUnknown *value) {
        if (!out) return E_POINTER;
        *out = value;
        if (!value) return E_NOINTERFACE;
        value->AddRef();
        return S_OK;
    }
};
#define REFCOUNT                                                                                                   \
    ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&refs); }                              \
    ULONG STDMETHODCALLTYPE Release() override { return release(); }
#define HR HRESULT STDMETHODCALLTYPE

struct CameraFrameLock {
    HANDLE mutex;
    DWORD result;
    explicit CameraFrameLock(HANDLE handle)
        : mutex(handle), result(handle ? WaitForSingleObject(handle, INFINITE) : WAIT_FAILED) {}
    ~CameraFrameLock() {
        if (result == WAIT_OBJECT_0 || result == WAIT_ABANDONED) ReleaseMutex(mutex);
    }
    bool acquired() const { return result == WAIT_OBJECT_0 || result == WAIT_ABANDONED; }
};

struct Writer {
    CameraSession session;
    HANDLE mapping = nullptr, cameraLock = nullptr;
    Frames *frames = nullptr;
    HRESULT open(const Device &device) {
        mapping =
            CreateFileMappingW(INVALID_HANDLE_VALUE, nullptr, PAGE_READWRITE, 0, sizeof(Frames), device.mapping);
        if (!mapping) return HRESULT_FROM_WIN32(GetLastError());
        if (GetLastError() == ERROR_ALREADY_EXISTS) {
            CloseHandle(mapping);
            mapping = nullptr;
            return HRESULT_FROM_WIN32(ERROR_BUSY);
        }
        frames = static_cast<Frames *>(MapViewOfFile(mapping, FILE_MAP_WRITE, 0, 0, sizeof(Frames)));
        if (frames) {
            if (device.video) {
                cameraLock = CreateMutexW(nullptr, FALSE, cameraLockName);
                if (!cameraLock) return HRESULT_FROM_WIN32(GetLastError());
            }
#ifndef PLAIN_INPUT_UNIT_TEST
            if (device.video && FAILED(session.start()))
                OutputDebugStringW(L"PlainApp: using DirectShow camera only");
#endif
            return S_OK;
        }
        HRESULT hr = HRESULT_FROM_WIN32(GetLastError());
        CloseHandle(mapping);
        mapping = nullptr;
        return hr;
    }
    ~Writer() {
        if (frames) {
            CameraFrameLock lock(cameraLock);
            InterlockedExchange(&frames->sequence, 0);
            SecureZeroMemory(frames->data, sizeof(frames->data));
            UnmapViewOfFile(frames);
        }
        if (mapping) CloseHandle(mapping);
        if (cameraLock) CloseHandle(cameraLock);
    }
};

static HRESULT mediaType(const Device &d, AM_MEDIA_TYPE *mt) {
    if (!mt) return E_POINTER;
    *mt = {};
    mt->majortype = d.major;
    mt->subtype = d.subtype;
    mt->formattype = d.format;
    mt->bFixedSizeSamples = TRUE;
    mt->lSampleSize = d.bytes;
    mt->cbFormat = d.video ? sizeof(VIDEOINFOHEADER) : sizeof(WAVEFORMATEX);
    mt->pbFormat = static_cast<BYTE *>(CoTaskMemAlloc(mt->cbFormat));
    if (!mt->pbFormat) return E_OUTOFMEMORY;
    ZeroMemory(mt->pbFormat, mt->cbFormat);
    if (d.video) {
        auto &info = *reinterpret_cast<VIDEOINFOHEADER *>(mt->pbFormat);
        info.AvgTimePerFrame = 10000000 / 30;
        auto &b = info.bmiHeader;
        b.biSize = sizeof(b);
        b.biWidth = Width;
        b.biHeight = Height;
        b.biPlanes = 1;
        b.biBitCount = 24;
        b.biCompression = BI_RGB;
        b.biSizeImage = VideoBytes;
        info.dwBitRate = VideoBytes * 8 * 30;
    } else {
        *reinterpret_cast<WAVEFORMATEX *>(mt->pbFormat) = {WAVE_FORMAT_PCM, 1, 48000, 96000, 2, 16, 0};
    }
    return S_OK;
}
static HRESULT makeType(const Device &d, AM_MEDIA_TYPE **result) {
    if (!result) return E_POINTER;
    *result = static_cast<AM_MEDIA_TYPE *>(CoTaskMemAlloc(sizeof(AM_MEDIA_TYPE)));
    if (!*result) return E_OUTOFMEMORY;
    HRESULT hr = mediaType(d, *result);
    if (FAILED(hr)) {
        CoTaskMemFree(*result);
        *result = nullptr;
    }
    return hr;
}

template <class Enum, class Item> struct Single final : Object, Enum {
    IPin *pin;
    const Device &device;
    bool done;
    Single(IPin *p, const Device &d, bool consumed = false) : pin(p), device(d), done(consumed) { pin->AddRef(); }
    ~Single() { pin->Release(); }
    REFCOUNT
    HR QueryInterface(REFIID iid, void **out) override {
        return give(out, iid == __uuidof(IUnknown) || iid == __uuidof(Enum) ? static_cast<Enum *>(this) : nullptr);
    }
    HRESULT item(IPin **out) {
        *out = pin;
        pin->AddRef();
        return S_OK;
    }
    HRESULT item(AM_MEDIA_TYPE **out) { return makeType(device, out); }
    HR Next(ULONG count, Item **items, ULONG *fetched) override {
        if (!items || (!fetched && count != 1)) return E_POINTER;
        if (fetched) *fetched = 0;
        if (!count) return S_OK;
        if (done) return S_FALSE;
        HRESULT hr = item(items);
        if (FAILED(hr)) return hr;
        if (fetched) *fetched = 1;
        done = true;
        return count == 1 ? S_OK : S_FALSE;
    }
    HR Skip(ULONG count) override {
        if (!count) return S_OK;
        bool wasDone = done;
        done = true;
        return !wasDone && count == 1 ? S_OK : S_FALSE;
    }
    HR Reset() override {
        done = false;
        return S_OK;
    }
    HR Clone(Enum **out) override {
        if (!out) return E_POINTER;
        *out = new Single(pin, device, done);
        return *out ? S_OK : E_OUTOFMEMORY;
    }
};

struct Source final : Object, IBaseFilter, IPin, IAMStreamConfig, IKsPropertySet, ISequentialStream {
    Writer writer;
    const Device &device;
    IFilterGraph *graph = nullptr;
    IReferenceClock *clock = nullptr;
    IPin *peer = nullptr;
    IMemInputPin *sink = nullptr;
    IMemAllocator *allocator = nullptr;
    HANDLE stop = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    HANDLE thread = nullptr;
    FILTER_STATE state = State_Stopped;
    REFERENCE_TIME start = 0;
    HR Read(void *, ULONG, ULONG *) override { return STG_E_ACCESSDENIED; }
    HR Write(const void *data, ULONG size, ULONG *used) override {
        if (used) *used = 0;
        if (!data || !validFrame(device.video, size)) return E_INVALIDARG;
        {
            CameraFrameLock lock(writer.cameraLock);
            if (device.video && !lock.acquired()) return E_FAIL;
            InterlockedIncrement(&writer.frames->sequence);
            writer.frames->write(device.video, static_cast<const BYTE *>(data), size);
            InterlockedIncrement(&writer.frames->sequence);
        }
        if (device.video) writer.session.pipe.send(data);
        if (used) *used = size;
        return S_OK;
    }
    explicit Source(const Device &d) : device(d) {}
    ~Source() {
        Stop();
        Disconnect();
        if (clock) clock->Release();
        if (stop) CloseHandle(stop);
    }
    REFCOUNT
    HR QueryInterface(REFIID iid, void **out) override {
        if (!out) return E_POINTER;
        *out = nullptr;
        IUnknown *p = nullptr;
        if (iid == __uuidof(IUnknown) || iid == __uuidof(IPersist) || iid == __uuidof(IMediaFilter) ||
            iid == __uuidof(IBaseFilter))
            p = static_cast<IBaseFilter *>(this);
        else if (iid == __uuidof(IPin))
            p = static_cast<IPin *>(this);
        else if (iid == __uuidof(IAMStreamConfig))
            p = static_cast<IAMStreamConfig *>(this);
        else if (iid == __uuidof(IKsPropertySet))
            p = static_cast<IKsPropertySet *>(this);
        else if (iid == __uuidof(ISequentialStream)) {
            if (!writer.frames) {
                HRESULT hr = writer.open(device);
                if (FAILED(hr)) return hr;
            }
            p = static_cast<ISequentialStream *>(this);
        }
        return give(out, p);
    }
    HR GetClassID(CLSID *id) override {
        if (!id) return E_POINTER;
        *id = device.id;
        return S_OK;
    }
    HR GetState(DWORD, FILTER_STATE *out) override {
        if (!out) return E_POINTER;
        *out = state;
        return state == State_Paused ? VFW_S_CANT_CUE : S_OK;
    }
    HR SetSyncSource(IReferenceClock *c) override {
        if (state == State_Running) return VFW_E_NOT_STOPPED;
        if (c) c->AddRef();
        if (clock) clock->Release();
        clock = c;
        return S_OK;
    }
    HR GetSyncSource(IReferenceClock **c) override {
        if (!c) return E_POINTER;
        *c = clock;
        if (clock) clock->AddRef();
        return S_OK;
    }
    HR QueryFilterInfo(FILTER_INFO *info) override {
        if (!info) return E_POINTER;
        lstrcpynW(info->achName, device.name, MAX_FILTER_NAME);
        info->pGraph = graph;
        if (graph) graph->AddRef();
        return S_OK;
    }
    HR JoinFilterGraph(IFilterGraph *g, LPCWSTR) override {
        graph = g;
        return S_OK;
    }
    HR QueryVendorInfo(LPWSTR *) override { return E_NOTIMPL; }
    HR EnumPins(IEnumPins **out) override {
        if (!out) return E_POINTER;
        *out = new Single<IEnumPins, IPin>(this, device);
        return *out ? S_OK : E_OUTOFMEMORY;
    }
    HR FindPin(LPCWSTR name, IPin **out) override {
        if (!name || !out) return E_POINTER;
        *out = nullptr;
        if (lstrcmpW(name, L"Capture")) return VFW_E_NOT_FOUND;
        *out = this;
        AddRef();
        return S_OK;
    }
    HR QueryPinInfo(PIN_INFO *info) override {
        if (!info) return E_POINTER;
        info->pFilter = this;
        AddRef();
        info->dir = PINDIR_OUTPUT;
        lstrcpyW(info->achName, L"Capture");
        return S_OK;
    }
    HR QueryDirection(PIN_DIRECTION *out) override {
        if (!out) return E_POINTER;
        *out = PINDIR_OUTPUT;
        return S_OK;
    }
    HR QueryId(LPWSTR *out) override {
        if (!out) return E_POINTER;
        *out = static_cast<LPWSTR>(CoTaskMemAlloc(sizeof(L"Capture")));
        if (!*out) return E_OUTOFMEMORY;
        lstrcpyW(*out, L"Capture");
        return S_OK;
    }
    HR QueryInternalConnections(IPin **, ULONG *) override { return E_NOTIMPL; }
    HR ReceiveConnection(IPin *, const AM_MEDIA_TYPE *) override { return VFW_E_INVALID_DIRECTION; }
    HR EndOfStream() override { return E_UNEXPECTED; }
    HR BeginFlush() override { return E_UNEXPECTED; }
    HR EndFlush() override { return E_UNEXPECTED; }
    HR NewSegment(REFERENCE_TIME, REFERENCE_TIME, double) override { return E_UNEXPECTED; }
    HR ConnectedTo(IPin **pin) override {
        if (!pin) return E_POINTER;
        *pin = peer;
        if (!peer) return VFW_E_NOT_CONNECTED;
        peer->AddRef();
        return S_OK;
    }
    HR ConnectionMediaType(AM_MEDIA_TYPE *out) override {
        return peer ? mediaType(device, out) : VFW_E_NOT_CONNECTED;
    }
    HR EnumMediaTypes(IEnumMediaTypes **out) override {
        if (!out) return E_POINTER;
        *out = new Single<IEnumMediaTypes, AM_MEDIA_TYPE>(this, device);
        return *out ? S_OK : E_OUTOFMEMORY;
    }
    HR QueryAccept(const AM_MEDIA_TYPE *type) override {
        if (!type) return E_POINTER;
        if (type->majortype != device.major || type->subtype != device.subtype ||
            type->formattype != device.format || !type->pbFormat)
            return S_FALSE;
        if (device.video) {
            if (type->cbFormat < sizeof(VIDEOINFOHEADER)) return S_FALSE;
            const auto &info = *reinterpret_cast<const VIDEOINFOHEADER *>(type->pbFormat);
            const auto &b = info.bmiHeader;
            return b.biWidth == Width && b.biHeight == Height && b.biBitCount == 24 && b.biCompression == BI_RGB &&
                           (!info.AvgTimePerFrame || info.AvgTimePerFrame == 10000000 / 30)
                       ? S_OK
                       : S_FALSE;
        }
        if (type->cbFormat < sizeof(WAVEFORMATEX)) return S_FALSE;
        const auto &w = *reinterpret_cast<const WAVEFORMATEX *>(type->pbFormat);
        return w.wFormatTag == WAVE_FORMAT_PCM && w.nChannels == 1 && w.nSamplesPerSec == 48000 &&
                       w.wBitsPerSample == 16 && w.nBlockAlign == 2
                   ? S_OK
                   : S_FALSE;
    }
    HR Connect(IPin *target, const AM_MEDIA_TYPE *requested) override {
        if (!target) return E_POINTER;
        if (peer) return VFW_E_ALREADY_CONNECTED;
        if (state != State_Stopped) return VFW_E_NOT_STOPPED;
        if (requested && ((requested->majortype != GUID{} && requested->majortype != device.major) ||
                          (requested->subtype != GUID{} && requested->subtype != device.subtype) ||
                          (requested->pbFormat && QueryAccept(requested) != S_OK)))
            return VFW_E_TYPE_NOT_ACCEPTED;
        AM_MEDIA_TYPE type;
        HRESULT hr = mediaType(device, &type);
        if (FAILED(hr)) return hr;
        hr = target->ReceiveConnection(this, &type);
        CoTaskMemFree(type.pbFormat);
        if (FAILED(hr)) return hr;
        peer = target;
        peer->AddRef();
        hr = peer->QueryInterface(__uuidof(IMemInputPin), reinterpret_cast<void **>(&sink));
        if (SUCCEEDED(hr) && FAILED(sink->GetAllocator(&allocator))) {
            hr = CoCreateInstance(CLSID_MemoryAllocator, nullptr, CLSCTX_INPROC_SERVER, __uuidof(IMemAllocator),
                                  reinterpret_cast<void **>(&allocator));
        }
        if (SUCCEEDED(hr)) {
            ALLOCATOR_PROPERTIES request = {}, actual = {};
            if (FAILED(sink->GetAllocatorRequirements(&request))) request = {};
            if (request.cBuffers < 3) request.cBuffers = 3;
            if (request.cbAlign < 1) request.cbAlign = 1;
            if (request.cbBuffer < LONG(device.bytes)) request.cbBuffer = device.bytes;
            hr = allocator->SetProperties(&request, &actual);
            if (SUCCEEDED(hr) && actual.cbBuffer < LONG(device.bytes)) hr = E_FAIL;
            if (SUCCEEDED(hr)) hr = sink->NotifyAllocator(allocator, FALSE);
        }
        if (FAILED(hr)) {
            target->Disconnect();
            Disconnect();
        }
        return hr;
    }
    HR Disconnect() override {
        if (state != State_Stopped) return VFW_E_NOT_STOPPED;
        if (!peer) return S_FALSE;
        if (allocator) {
            allocator->Release();
            allocator = nullptr;
        }
        if (sink) {
            sink->Release();
            sink = nullptr;
        }
        IPin *old = peer;
        peer = nullptr;
        old->Release();
        return S_OK;
    }
    HR SetFormat(AM_MEDIA_TYPE *type) override {
        if (state != State_Stopped) return VFW_E_NOT_STOPPED;
        return !type || QueryAccept(type) == S_OK ? S_OK : VFW_E_INVALIDMEDIATYPE;
    }
    HR GetFormat(AM_MEDIA_TYPE **out) override { return makeType(device, out); }
    HR GetNumberOfCapabilities(int *count, int *size) override {
        if (!count || !size) return E_POINTER;
        *count = 1;
        *size = device.video ? sizeof(VIDEO_STREAM_CONFIG_CAPS) : sizeof(AUDIO_STREAM_CONFIG_CAPS);
        return S_OK;
    }
    HR GetStreamCaps(int i, AM_MEDIA_TYPE **out, BYTE *caps) override {
        if (i != 0) return S_FALSE;
        if (!caps) return E_POINTER;
        if (device.video) {
            VIDEO_STREAM_CONFIG_CAPS c = {};
            c.guid = device.format;
            c.InputSize = c.MinCroppingSize = c.MaxCroppingSize = c.MinOutputSize =
                c.MaxOutputSize = {Width, Height};
            c.MinFrameInterval = c.MaxFrameInterval = 10000000 / 30;
            c.MinBitsPerSecond = c.MaxBitsPerSecond = VideoBytes * 8 * 30;
            memcpy(caps, &c, sizeof(c));
        } else {
            AUDIO_STREAM_CONFIG_CAPS c = {device.format, 1, 1, 1, 16, 16, 1, 48000, 48000, 1};
            memcpy(caps, &c, sizeof(c));
        }
        return makeType(device, out);
    }
    HR Set(REFGUID, DWORD, LPVOID, DWORD, LPVOID, DWORD) override { return E_NOTIMPL; }
    HR QuerySupported(REFGUID set, DWORD prop, DWORD *flags) override {
        if (set != AMPROPSETID_Pin || prop != AMPROPERTY_PIN_CATEGORY) return E_NOTIMPL;
        if (flags) *flags = KSPROPERTY_SUPPORT_GET;
        return S_OK;
    }
    HR Get(REFGUID set, DWORD prop, LPVOID, DWORD, LPVOID data, DWORD size, DWORD *used) override {
        if (FAILED(QuerySupported(set, prop, nullptr))) return E_NOTIMPL;
        if (used) *used = sizeof(GUID);
        if (!data) return used ? S_OK : E_POINTER;
        if (size < sizeof(GUID)) return E_INVALIDARG;
        memcpy(data, &PIN_CATEGORY_CAPTURE, sizeof(GUID));
        return S_OK;
    }
    void read(BYTE *dst, uint64_t &cursor) {
        bool ok = false;
        HANDLE map = OpenFileMappingW(FILE_MAP_READ, FALSE, device.mapping);
        if (map) {
            auto frames = static_cast<const Frames *>(MapViewOfFile(map, FILE_MAP_READ, 0, 0, sizeof(Frames)));
            if (frames) {
                HANDLE mutex = device.video ? OpenMutexW(SYNCHRONIZE | MUTEX_MODIFY_STATE, FALSE, cameraLockName)
                                            : nullptr;
                {
                    CameraFrameLock lock(mutex);
                    LONG sequence = frames->sequence;
                    MemoryBarrier();
                    if ((!mutex || lock.acquired()) && sequence && !(sequence & 1)) {
                        uint64_t next = cursor;
                        frames->read(device.video, dst, next);
                        MemoryBarrier();
                        ok = sequence == frames->sequence;
                        if (ok) cursor = next;
                    }
                }
                if (mutex) CloseHandle(mutex);
                UnmapViewOfFile(frames);
            }
            CloseHandle(map);
        } else
            cursor = 0;
        if (!ok) ZeroMemory(dst, device.bytes);
    }
    static DWORD WINAPI pump(void *context) {
        auto &source = *static_cast<Source *>(context);
        HRESULT hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
        if (FAILED(hr)) return hr;
        const REFERENCE_TIME period = source.device.video ? 10000000 / 30 : 200000;
        uint64_t cursor = 0;
        ULONGLONG origin = GetTickCount64();
        REFERENCE_TIME next = 0;
        while (WaitForSingleObject(source.stop, 0) == WAIT_TIMEOUT) {
            REFERENCE_TIME now = (GetTickCount64() - origin) * 10000;
            if (source.clock) {
                REFERENCE_TIME time;
                if (FAILED(source.clock->GetTime(&time))) break;
                now = time - source.start;
            }
            if (next > now && WaitForSingleObject(source.stop, DWORD((next - now + 9999) / 10000)) != WAIT_TIMEOUT)
                break;
            if (next + period < now) next = now;
            IMediaSample *sample = nullptr;
            if (FAILED(source.allocator->GetBuffer(&sample, nullptr, nullptr, 0))) break;
            BYTE *dst = nullptr;
            hr = sample->GetPointer(&dst);
            if (SUCCEEDED(hr) && sample->GetSize() < LONG(source.device.bytes)) hr = E_FAIL;
            if (SUCCEEDED(hr)) {
                source.read(dst, cursor);
                REFERENCE_TIME end = next + period;
                sample->SetActualDataLength(source.device.bytes);
                sample->SetTime(&next, &end);
                sample->SetSyncPoint(TRUE);
                hr = source.sink->Receive(sample);
                next = end;
            }
            sample->Release();
            if (hr != S_OK) break;
        }
        CoUninitialize();
        return hr;
    }
    HR Stop() override {
        if (thread) {
            SetEvent(stop);
            peer->BeginFlush();
            allocator->Decommit();
            WaitForSingleObject(thread, INFINITE);
            peer->EndFlush();
            CloseHandle(thread);
            thread = nullptr;
        }
        state = State_Stopped;
        return S_OK;
    }
    HR Pause() override {
        Stop();
        state = State_Paused;
        return S_OK;
    }
    HR Run(REFERENCE_TIME time) override {
        if (state == State_Running) return S_OK;
        if (!peer) return VFW_E_NOT_CONNECTED;
        HRESULT hr = allocator->Commit();
        if (FAILED(hr)) return hr;
        start = time;
        ResetEvent(stop);
        thread = CreateThread(nullptr, 0, pump, this, 0, nullptr);
        if (!thread) {
            hr = HRESULT_FROM_WIN32(GetLastError());
            allocator->Decommit();
            return hr;
        }
        state = State_Running;
        return S_OK;
    }
};

struct Factory final : Object, IClassFactory {
    const Device &device;
    explicit Factory(const Device &d) : device(d) {}
    REFCOUNT
    HR QueryInterface(REFIID iid, void **out) override {
        return give(out, iid == __uuidof(IUnknown) || iid == __uuidof(IClassFactory) ? this : nullptr);
    }
    HR LockServer(BOOL lock) override {
        if (lock)
            InterlockedIncrement(&objects);
        else
            InterlockedDecrement(&objects);
        return S_OK;
    }
    HR CreateInstance(IUnknown *outer, REFIID iid, void **out) override {
        if (!out) return E_POINTER;
        *out = nullptr;
        if (outer) return CLASS_E_NOAGGREGATION;
        auto source = new Source(device);
        if (!source) return E_OUTOFMEMORY;
        HRESULT hr = source->stop ? source->QueryInterface(iid, out) : E_OUTOFMEMORY;
        source->Release();
        return hr;
    }
};
extern "C" BOOL WINAPI DllMain(HINSTANCE instance, DWORD reason, LPVOID) {
    if (reason == DLL_PROCESS_ATTACH) module = instance;
    return TRUE;
}
#define EXPORT extern "C" HRESULT WINAPI
EXPORT DllCanUnloadNow() { return InterlockedCompareExchange(&objects, 0, 0) ? S_FALSE : S_OK; }
EXPORT DllGetClassObject(REFCLSID id, REFIID iid, void **out) {
    if (!out) return E_POINTER;
    *out = nullptr;
    for (const auto &d : devices) {
        if (id != d.id) continue;
        auto factory = new Factory(d);
        if (!factory) return E_OUTOFMEMORY;
        HRESULT hr = factory->QueryInterface(iid, out);
        factory->Release();
        return hr;
    }
    return CLASS_E_CLASSNOTAVAILABLE;
}

static HRESULT registerDevice(IFilterMapper2 *mapper, const Device &d, bool install) {
    wchar_t path[96] = L"SOFTWARE\\Classes\\CLSID\\";
    StringFromGUID2(d.id, path + lstrlenW(path), 40);
    if (!install) {
        if (!d.video) {
            wchar_t server[96];
            lstrcpyW(server, path);
            lstrcatW(server, L"\\InprocServer32");
            wchar_t registered[32768], file[32768];
            DWORD size = sizeof(registered);
            LONG status = RegGetValueW(HKEY_LOCAL_MACHINE, server, nullptr, RRF_RT_REG_SZ,
                                       nullptr, registered, &size);
            if (status == ERROR_FILE_NOT_FOUND) return S_OK;
            if (status) return HRESULT_FROM_WIN32(status);
            DWORD length = GetModuleFileNameW(module, file, 32768);
            if (!length || length == 32768) return HRESULT_FROM_WIN32(GetLastError());
            if (lstrcmpiW(file, registered)) return S_OK;
        }
        HRESULT hr = mapper->UnregisterFilter(&d.category, nullptr, d.id);
        if (FAILED(hr) && hr != HRESULT_FROM_WIN32(ERROR_FILE_NOT_FOUND)) return hr;
        LONG deleted = RegDeleteTreeW(HKEY_LOCAL_MACHINE, path);
        return deleted == ERROR_FILE_NOT_FOUND ? S_OK : HRESULT_FROM_WIN32(deleted);
    }
    lstrcatW(path, L"\\InprocServer32");
    wchar_t file[32768];
    DWORD length = GetModuleFileNameW(module, file, 32768);
    if (!length || length == 32768) return HRESULT_FROM_WIN32(GetLastError());
    HKEY key;
    LONG status = RegCreateKeyExW(HKEY_LOCAL_MACHINE, path, 0, nullptr, 0, KEY_SET_VALUE, nullptr, &key, nullptr);
    if (status) return HRESULT_FROM_WIN32(status);
    status = RegSetValueExW(key, nullptr, 0, REG_SZ, reinterpret_cast<const BYTE *>(file),
                            (length + 1) * sizeof(wchar_t));
    if (!status)
        status = RegSetValueExW(key, L"ThreadingModel", 0, REG_SZ, reinterpret_cast<const BYTE *>(L"Both"),
                                sizeof(L"Both"));
    RegCloseKey(key);
    if (status) return HRESULT_FROM_WIN32(status);
    REGPINTYPES type = {&d.major, &d.subtype};
    REGFILTERPINS2 pin = {REG_PINFLAG_B_OUTPUT, 1, 1, &type, 0, nullptr, &PIN_CATEGORY_CAPTURE};
    REGFILTER2 filter = {};
    filter.dwVersion = 2;
    filter.dwMerit = MERIT_DO_NOT_USE;
    filter.cPins2 = 1;
    filter.rgPins2 = &pin;
    return mapper->RegisterFilter(d.id, d.name, nullptr, &d.category, nullptr, &filter);
}
// DirectShow must not write machine filters into a legacy per-user key through merged HKCR.
struct FilterClasses {
    HKEY current = nullptr;
    HKEY classes = nullptr;
    bool redirected = false;

    HRESULT redirect(bool user) {
        if (user) {
            LONG status = RegOpenCurrentUser(KEY_READ | KEY_WRITE, &current);
            if (status) return HRESULT_FROM_WIN32(status);
        }
        LONG status = RegCreateKeyExW(user ? current : HKEY_LOCAL_MACHINE, L"Software\\Classes", 0, nullptr, 0,
                                      KEY_READ | KEY_WRITE, nullptr, &classes, nullptr);
        if (status) return HRESULT_FROM_WIN32(status);
        status = RegOverridePredefKey(HKEY_CLASSES_ROOT, classes);
        if (status) return HRESULT_FROM_WIN32(status);
        redirected = true;
        return user ? HRESULT_FROM_WIN32(RegOverridePredefKey(HKEY_LOCAL_MACHINE, current)) : S_OK;
    }

    ~FilterClasses() {
        if (redirected) {
            if (current) RegOverridePredefKey(HKEY_LOCAL_MACHINE, nullptr);
            RegOverridePredefKey(HKEY_CLASSES_ROOT, nullptr);
        }
        if (classes) RegCloseKey(classes);
        if (current) RegCloseKey(current);
    }
};

enum class Registration { All, Microphone, UserCamera };

static HRESULT registration(bool install, Registration mode = Registration::All) {
    HRESULT hr = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    // Windows Installer can call self-registration on an existing MTA thread.
    const bool initialized = SUCCEEDED(hr);
    if (!initialized && hr != RPC_E_CHANGED_MODE) return hr;
    IFilterMapper2 *mapper = nullptr;
    hr = CoCreateInstance(CLSID_FilterMapper2, nullptr, CLSCTX_INPROC_SERVER, __uuidof(IFilterMapper2),
                          reinterpret_cast<void **>(&mapper));
    if (SUCCEEDED(hr)) {
        {
            FilterClasses scope;
            hr = scope.redirect(mode == Registration::UserCamera);
            for (const auto &d : devices) {
                if (FAILED(hr)) break;
                if (mode == Registration::All || d.video == (mode == Registration::UserCamera))
                    hr = registerDevice(mapper, d, install);
            }
        }
        mapper->Release();
    }
    if (initialized) CoUninitialize();
    return hr;
}
EXPORT DllRegisterServer() { return registration(true); }
EXPORT DllUnregisterServer() { return registration(false); }
EXPORT DllInstall(BOOL install, LPCWSTR mode) {
    if (!mode) return E_INVALIDARG;
    if (!lstrcmpiW(mode, L"microphone")) return registration(install != FALSE, Registration::Microphone);
    if (!lstrcmpiW(mode, L"camera-user")) return registration(install != FALSE, Registration::UserCamera);
    return E_INVALIDARG;
}
