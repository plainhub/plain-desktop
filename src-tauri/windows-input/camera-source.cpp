#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <initguid.h>
#include <mferror.h>
#include <objbase.h>
#include <ks.h>
#include <ksproxy.h>
#include "camera-session.h"

// No C++ runtime is linked into this in-process COM server.
extern "C" void __cxa_pure_virtual() {
    __builtin_trap();
}
extern "C" MFTIME WINAPI MFGetSystemTime();
static constexpr GUID streamID = {
    0x11bd5120, 0xd124, 0x446b, {0x88, 0xe6, 0x17, 0x06, 0x02, 0x57, 0xff, 0xf9}};
static constexpr GUID streamCategory = {
    0x2939e7b8, 0xa62e, 0x4579, {0xb6, 0x74, 0xd4, 0x07, 0x3d, 0xfa, 0xbb, 0xba}};
static constexpr GUID sharedStream = {
    0x1cb378e9, 0xb279, 0x41d4, {0xaf, 0x97, 0x34, 0xa2, 0x43, 0xe6, 0x83, 0x20}};
static constexpr GUID capture = {
    0xfb6c4281, 0x0353, 0x11d1, {0x90, 0x5f, 0x00, 0x00, 0xc0, 0xcc, 0x16, 0xba}};
static constexpr GUID stream2ID = {
    0xc5bc37d6, 0x75c7, 0x46a1, {0xa1, 0x32, 0x81, 0xb5, 0xf7, 0x23, 0xc2, 0x0f}};
static constexpr GUID allocatorID = {
    0xda62b958, 0x3a38, 0x4a97, {0xbd, 0x27, 0x14, 0x9c, 0x64, 0x0c, 0x07, 0x71}};
#define HR HRESULT STDMETHODCALLTYPE
#define TRY(x)                                                                                               \
    do {                                                                                                     \
        HRESULT result_ = (x);                                                                               \
        if (FAILED(result_)) return result_;                                                                 \
    } while (0)
// Interfaces present in the Windows 11 SDK but missing in MinGW 0.14.1.
struct Stream2 : IMFMediaStream {
    virtual HR SetStreamState(MF_STREAM_STATE) = 0;
    virtual HR GetStreamState(MF_STREAM_STATE *) = 0;
};
struct AllocatorControl : IUnknown {
    virtual HR SetDefaultAllocator(DWORD, IUnknown *) = 0;
    virtual HR GetAllocatorUsage(DWORD, DWORD *, int *) = 0;
};
static LONG live;
struct Object {
    LONG refs = 1;
    Object() { InterlockedIncrement(&live); }
    virtual ~Object() { InterlockedDecrement(&live); }
    static void *operator new(size_t n) noexcept { return HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, n); }
    static void operator delete(void *p) { HeapFree(GetProcessHeap(), 0, p); }
    ULONG drop() {
        ULONG n = InterlockedDecrement(&refs);
        if (!n) delete this;
        return n;
    }
};
#define REFS                                                                                                 \
    ULONG STDMETHODCALLTYPE AddRef() override {                                                              \
        return InterlockedIncrement(&refs);                                                                  \
    }                                                                                                        \
    ULONG STDMETHODCALLTYPE Release() override {                                                             \
        return drop();                                                                                       \
    }
template <class T> struct Ptr {
    T *p = nullptr;
    Ptr() = default;
    Ptr(const Ptr &) = delete;
    Ptr &operator=(const Ptr &) = delete;
    ~Ptr() {
        if (p) p->Release();
    }
    T *operator->() const { return p; }
};
template <class T> HRESULT give(T **out, T *p) {
    if (!out) return E_POINTER;
    *out = p;
    if (!p) return E_NOINTERFACE;
    p->AddRef();
    return S_OK;
}
static HRESULT query(void **out, IUnknown *p) {
    return give(reinterpret_cast<IUnknown **>(out), p);
}
struct Guard {
    SRWLOCK *lock;
    explicit Guard(SRWLOCK &l) : lock(&l) { AcquireSRWLockExclusive(lock); }
    ~Guard() { ReleaseSRWLockExclusive(lock); }
};
template <class T> struct Events : T {
    Ptr<IMFMediaEventQueue> events;
    HR GetEvent(DWORD f, IMFMediaEvent **e) override { return events->GetEvent(f, e); }
    HR BeginGetEvent(IMFAsyncCallback *cb, IUnknown *state) override {
        return events->BeginGetEvent(cb, state);
    }
    HR EndGetEvent(IMFAsyncResult *r, IMFMediaEvent **e) override { return events->EndGetEvent(r, e); }
    HR QueueEvent(MediaEventType t, REFGUID id, HRESULT h, const PROPVARIANT *v) override {
        return events->QueueEventParamVar(t, id, h, v);
    }
    HRESULT queue(MediaEventType t, IUnknown *v = nullptr) {
        return events->QueueEventParamUnk(t, GUID{}, S_OK, v);
    }
};

static constexpr DWORD bytesNV12 = Width * Height * 3 / 2;
static constexpr MFTIME duration = 10000000 / 30;
// Input is top-down RGB24 from the desktop decoder. NV12 uses a full luma
// plane followed by interleaved chroma, limited range BT.601.
static void convert(const BYTE *rgb, BYTE *dst) {
    BYTE *uv = dst + Width * Height;
    for (int y = 0; y < Height; y += 2)
        for (int x = 0; x < Width; x += 2) {
            int r = 0, g = 0, b = 0;
            for (int row = 0; row < 2; row++)
                for (int col = 0; col < 2; col++) {
                    int pos = (y + row) * Width + x + col;
                    const BYTE *p = rgb + pos * 3;
                    dst[pos] = 16 + ((66 * p[0] + 129 * p[1] + 25 * p[2] + 128) >> 8);
                    r += p[0];
                    g += p[1];
                    b += p[2];
                }
            *uv++ = 128 + ((-38 * r - 74 * g + 112 * b + 512) >> 10);
            *uv++ = 128 + ((112 * r - 94 * g - 18 * b + 512) >> 10);
        }
}

struct Input {
    HANDLE handle = INVALID_HANDLE_VALUE;
    GUID id = {};
    BYTE *rgb = nullptr;
    MFTIME last = 0;
    ~Input() { close(); }
    void close() {
        if (handle != INVALID_HANDLE_VALUE) CloseHandle(handle);
        handle = INVALID_HANDLE_VALUE;
        if (rgb) {
            SecureZeroMemory(rgb, VideoBytes);
            HeapFree(GetProcessHeap(), 0, rgb);
            rgb = nullptr;
        }
        last = 0;
    }
    HRESULT fill(BYTE *dst, MFTIME now) {
        if (handle == INVALID_HANDLE_VALUE && id != GUID{}) {
            wchar_t name[80];
            pipeName(name, id);
            handle = CreateFileW(name, GENERIC_READ, 0, nullptr, OPEN_EXISTING,
                                 SECURITY_SQOS_PRESENT | SECURITY_ANONYMOUS, nullptr);
        }
        if (handle != INVALID_HANDLE_VALUE) {
            DWORD available = 0;
            if (!PeekNamedPipe(handle, nullptr, 0, nullptr, &available, nullptr))
                close();
            else if (available >= VideoBytes) {
                if (!rgb) rgb = static_cast<BYTE *>(HeapAlloc(GetProcessHeap(), 0, VideoBytes));
                if (!rgb) return E_OUTOFMEMORY;
                DWORD n = 0;
                if (!ReadFile(handle, rgb, VideoBytes, &n, nullptr) || n != VideoBytes)
                    close();
                else
                    last = now;
            }
        }
        if (rgb && now - last < 5000000)
            convert(rgb, dst);
        else {
            memset(dst, 16, Width * Height);
            memset(dst + Width * Height, 128, Width * Height / 2);
        }
        return S_OK;
    }
};

struct Camera;
struct Video : Events<Stream2> {
    Camera *owner;
    explicit Video(Camera *p) : owner(p) {}
    ULONG STDMETHODCALLTYPE AddRef() override;
    ULONG STDMETHODCALLTYPE Release() override;
    HR QueryInterface(REFIID id, void **out) override {
        return query(out, id == IID_IUnknown || id == __uuidof(IMFMediaEventGenerator) ||
                                  id == __uuidof(IMFMediaStream) || id == stream2ID
                              ? this
                              : nullptr);
    }
    HR GetMediaSource(IMFMediaSource **out) override;
    HR GetStreamDescriptor(IMFStreamDescriptor **out) override;
    HR SetStreamState(MF_STREAM_STATE value) override;
    HR GetStreamState(MF_STREAM_STATE *out) override;
    HR RequestSample(IUnknown *token) override;
};

struct Camera final : Object, Events<IMFMediaSourceEx>, IMFGetService, AllocatorControl, IKsControl {
    REFS SRWLOCK lock = SRWLOCK_INIT;
    Video video{this};
    Ptr<IMFAttributes> attributes;
    Ptr<IMFStreamDescriptor> descriptor;
    Ptr<IMFPresentationDescriptor> presentation;
    Input input;
    bool closed = false, started = false, announced = false;
    MF_STREAM_STATE state = MF_STREAM_STATE_STOPPED;
    MFTIME next = 0;
    ULONG generation = 0;
    HR QueryInterface(REFIID id, void **out) override {
        if (id == __uuidof(IMFGetService)) return query(out, static_cast<IMFGetService *>(this));
        if (id == IID_IKsControl) return query(out, static_cast<IKsControl *>(this));
        if (id == allocatorID) return query(out, static_cast<AllocatorControl *>(this));
        return query(out, id == IID_IUnknown || id == __uuidof(IMFMediaEventGenerator) ||
                                  id == __uuidof(IMFMediaSource) || id == __uuidof(IMFMediaSourceEx)
                              ? static_cast<IMFMediaSourceEx *>(this)
                              : nullptr);
    }
    HRESULT init(IMFAttributes *attrs) {
        TRY(MFCreateEventQueue(&events.p));
        TRY(MFCreateEventQueue(&video.events.p));
        TRY(MFCreateAttributes(&attributes.p, 4));
        TRY(attrs->CopyAllItems(attributes.p));
        attrs->GetGUID(SessionKey, &input.id);
        TRY(attributes->SetGUID(MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE,
                                MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_VIDCAP_GUID));
        Ptr<IMFMediaType> type;
        TRY(MFCreateMediaType(&type.p));
        TRY(type->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video));
        TRY(type->SetGUID(MF_MT_SUBTYPE, MFVideoFormat_NV12));
        TRY(MFSetAttributeSize(type.p, MF_MT_FRAME_SIZE, Width, Height));
        TRY(MFSetAttributeRatio(type.p, MF_MT_FRAME_RATE, 30, 1));
        TRY(MFSetAttributeRatio(type.p, MF_MT_PIXEL_ASPECT_RATIO, 1, 1));
        TRY(type->SetUINT32(MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive));
        TRY(type->SetUINT32(MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT601));
        TRY(type->SetUINT32(MF_MT_DEFAULT_STRIDE, Width));
        TRY(type->SetUINT32(MF_MT_FIXED_SIZE_SAMPLES, TRUE));
        TRY(type->SetUINT32(MF_MT_ALL_SAMPLES_INDEPENDENT, TRUE));
        TRY(type->SetUINT32(MF_MT_SAMPLE_SIZE, bytesNV12));
        TRY(MFCreateStreamDescriptor(0, 1, &type.p, &descriptor.p));
        TRY(descriptor->SetUINT32(streamID, 0));
        TRY(descriptor->SetGUID(streamCategory, capture));
        TRY(descriptor->SetUINT32(sharedStream, TRUE));
        Ptr<IMFMediaTypeHandler> handler;
        TRY(descriptor->GetMediaTypeHandler(&handler.p));
        TRY(handler->SetCurrentMediaType(type.p));
        TRY(MFCreatePresentationDescriptor(1, &descriptor.p, &presentation.p));
        return presentation->SelectStream(0);
    }
    // No physical controls are advertised by the software source.
    HR KsProperty(PKSPROPERTY, ULONG, void *, ULONG, ULONG *n) override {
        if (n) *n = 0;
        return HRESULT_FROM_WIN32(ERROR_SET_NOT_FOUND);
    }
    HR KsMethod(PKSMETHOD, ULONG, void *, ULONG, ULONG *n) override {
        if (n) *n = 0;
        return HRESULT_FROM_WIN32(ERROR_SET_NOT_FOUND);
    }
    HR KsEvent(PKSEVENT, ULONG, void *, ULONG, ULONG *n) override {
        if (n) *n = 0;
        return HRESULT_FROM_WIN32(ERROR_SET_NOT_FOUND);
    }
    HR GetService(REFGUID, REFIID, void **out) override {
        if (!out) return E_POINTER;
        *out = nullptr;
        return MF_E_UNSUPPORTED_SERVICE;
    }
    HR SetDefaultAllocator(DWORD, IUnknown *) override { return E_NOTIMPL; }
    HR GetAllocatorUsage(DWORD id, DWORD *in, int *usage) override {
        if (!in || !usage) return E_POINTER;
        if (id) return MF_E_INVALIDSTREAMNUMBER;
        *in = 0;
        *usage = 1;
        return S_OK; // UsesCustomAllocator
    }
    HR GetCharacteristics(DWORD *out) override {
        if (!out) return E_POINTER;
        *out = MFMEDIASOURCE_IS_LIVE;
        return S_OK;
    }
    HR GetSourceAttributes(IMFAttributes **out) override { return give(out, attributes.p); }
    HR GetStreamAttributes(DWORD id, IMFAttributes **out) override {
        if (id) return MF_E_INVALIDSTREAMNUMBER;
        return give<IMFAttributes>(out, descriptor.p);
    }
    HR SetD3DManager(IUnknown *) override { return E_NOTIMPL; }
    HR CreatePresentationDescriptor(IMFPresentationDescriptor **out) override {
        Guard g(lock);
        if (closed) return MF_E_SHUTDOWN;
        return presentation->Clone(out);
    }
    HR Start(IMFPresentationDescriptor *pd, const GUID *format, const PROPVARIANT *pos) override {
        if (!pd || !pos) return E_INVALIDARG;
        if (format && *format != GUID{}) return MF_E_UNSUPPORTED_TIME_FORMAT;
        BOOL selected = FALSE;
        Ptr<IMFStreamDescriptor> sd;
        TRY(pd->GetStreamDescriptorByIndex(0, &selected, &sd.p));
        DWORD id = 0;
        TRY(sd->GetStreamIdentifier(&id));
        if (!selected || id) return MF_E_INVALIDSTREAMNUMBER;
        Guard g(lock);
        if (closed) return MF_E_SHUTDOWN;
        next = 0;
        generation++;
        started = true;
        state = MF_STREAM_STATE_RUNNING;
        TRY(queue(announced ? MEUpdatedStream : MENewStream, &video));
        announced = true;
        PROPVARIANT zero = {};
        zero.vt = VT_I8;
        TRY(video.QueueEvent(MEStreamStarted, GUID{}, S_OK, &zero));
        return QueueEvent(MESourceStarted, GUID{}, S_OK, &zero);
    }
    HR Stop() override {
        Guard g(lock);
        if (closed) return MF_E_SHUTDOWN;
        started = false;
        generation++;
        state = MF_STREAM_STATE_STOPPED;
        input.close();
        TRY(video.queue(MEStreamStopped));
        return queue(MESourceStopped);
    }
    HR Pause() override { return MF_E_INVALID_STATE_TRANSITION; }
    HR Shutdown() override {
        {
            Guard g(lock);
            if (closed) return MF_E_SHUTDOWN;
            closed = true;
            generation++;
            input.close();
        }
        video.events->Shutdown();
        return events->Shutdown();
    }
    HRESULT produce(ULONG epoch, IUnknown *token) {
        Guard g(lock);
        if (closed || generation != epoch || state != MF_STREAM_STATE_RUNNING) return S_OK;
        Ptr<IMFSample> sample;
        Ptr<IMFMediaBuffer> buffer;
        TRY(MFCreateSample(&sample.p));
        TRY(MFCreateMemoryBuffer(bytesNV12, &buffer.p));
        BYTE *data = nullptr;
        TRY(buffer->Lock(&data, nullptr, nullptr));
        MFTIME now = MFGetSystemTime();
        HRESULT hr = input.fill(data, now);
        TRY(buffer->Unlock());
        TRY(hr);
        TRY(buffer->SetCurrentLength(bytesNV12));
        TRY(sample->AddBuffer(buffer.p));
        TRY(sample->SetSampleTime(now));
        TRY(sample->SetSampleDuration(duration));
        if (token) TRY(sample->SetUnknown(MFSampleExtension_Token, token));
        return video.queue(MEMediaSample, sample.p);
    }
};
ULONG STDMETHODCALLTYPE Video::AddRef() {
    return owner->AddRef();
}
ULONG STDMETHODCALLTYPE Video::Release() {
    return owner->Release();
}
HR Video::GetMediaSource(IMFMediaSource **out) {
    return give<IMFMediaSource>(out, owner);
}
HR Video::GetStreamDescriptor(IMFStreamDescriptor **out) {
    return give(out, owner->descriptor.p);
}
HR Video::GetStreamState(MF_STREAM_STATE *out) {
    if (!out) return E_POINTER;
    Guard g(owner->lock);
    if (owner->closed) return MF_E_SHUTDOWN;
    *out = owner->state;
    return S_OK;
}
HR Video::SetStreamState(MF_STREAM_STATE value) {
    Guard g(owner->lock);
    if (owner->closed) return MF_E_SHUTDOWN;
    if (value < MF_STREAM_STATE_STOPPED || value > MF_STREAM_STATE_RUNNING) return E_INVALIDARG;
    if (owner->state != value) {
        owner->generation++;
        owner->next = 0;
        owner->state = value;
        if (value == MF_STREAM_STATE_STOPPED) owner->input.close();
    }
    return S_OK;
}

struct Request final : Object, IMFAsyncCallback {
    REFS Camera *source;
    ULONG epoch;
    explicit Request(Camera *p) : source(p), epoch(p->generation) { p->AddRef(); }
    ~Request() { source->Release(); }
    HR QueryInterface(REFIID id, void **out) override {
        return query(out, id == IID_IUnknown || id == __uuidof(IMFAsyncCallback) ? this : nullptr);
    }
    HR GetParameters(DWORD *, DWORD *) override { return E_NOTIMPL; }
    HR Invoke(IMFAsyncResult *result) override {
        HRESULT hr = source->produce(epoch, result->GetStateNoAddRef());
        if (FAILED(hr)) source->QueueEvent(MEError, GUID{}, hr, nullptr);
        return S_OK;
    }
};
HR Video::RequestSample(IUnknown *token) {
    Guard g(owner->lock);
    if (owner->closed) return MF_E_SHUTDOWN;
    if (!owner->started || owner->state != MF_STREAM_STATE_RUNNING) return MF_E_INVALIDREQUEST;
    MFTIME now = MFGetSystemTime();
    if (owner->next < now) owner->next = now;
    Ptr<Request> work;
    work.p = new Request(owner);
    if (!work.p) return E_OUTOFMEMORY;
    MFWORKITEM_KEY key;
    TRY(MFScheduleWorkItem(work.p, token, -((owner->next - now + 9999) / 10000), &key));
    owner->next += duration;
    return S_OK;
}

struct Activation final : Object, IMFActivate {
    REFS Ptr<IMFAttributes> attrs;
    SRWLOCK lock = SRWLOCK_INIT;
    Camera *current = nullptr;
    ~Activation() { DetachObject(); }
    HR QueryInterface(REFIID id, void **out) override {
        return query(out, id == IID_IUnknown || id == __uuidof(IMFAttributes) || id == __uuidof(IMFActivate)
                              ? this
                              : nullptr);
    }
    HR ActivateObject(REFIID id, void **out) override {
        if (!out) return E_POINTER;
        *out = nullptr;
        Guard g(lock);
        if (!current) {
            Camera *p = new Camera;
            if (!p) return E_OUTOFMEMORY;
            HRESULT hr = p->init(attrs.p);
            if (FAILED(hr)) {
                p->Release();
                return hr;
            }
            current = p;
        }
        return current->QueryInterface(id, out);
    }
    HRESULT detach(bool shutdown) {
        Camera *p;
        {
            Guard g(lock);
            p = current;
            current = nullptr;
        }
        if (p) {
            if (shutdown) p->Shutdown();
            p->Release();
        }
        return S_OK;
    }
    HR ShutdownObject() override { return detach(true); }
    HR DetachObject() override { return detach(false); }
    // Forward IMFAttributes while preserving the activation object's COM identity.
    HR GetItem(REFGUID guidKey, PROPVARIANT *pValue) override { return attrs->GetItem(guidKey, pValue); }
    HR GetItemType(REFGUID guidKey, MF_ATTRIBUTE_TYPE *pType) override {
        return attrs->GetItemType(guidKey, pType);
    }
    HR CompareItem(REFGUID guidKey, REFPROPVARIANT Value, WINBOOL *pbResult) override {
        return attrs->CompareItem(guidKey, Value, pbResult);
    }
    HR Compare(IMFAttributes *pTheirs, MF_ATTRIBUTES_MATCH_TYPE MatchType, WINBOOL *pbResult) override {
        return attrs->Compare(pTheirs, MatchType, pbResult);
    }
    HR GetUINT32(REFGUID guidKey, UINT32 *punValue) override { return attrs->GetUINT32(guidKey, punValue); }
    HR GetUINT64(REFGUID guidKey, UINT64 *punValue) override { return attrs->GetUINT64(guidKey, punValue); }
    HR GetDouble(REFGUID guidKey, double *pfValue) override { return attrs->GetDouble(guidKey, pfValue); }
    HR GetGUID(REFGUID guidKey, GUID *pguidValue) override { return attrs->GetGUID(guidKey, pguidValue); }
    HR GetStringLength(REFGUID guidKey, UINT32 *pcchLength) override {
        return attrs->GetStringLength(guidKey, pcchLength);
    }
    HR GetString(REFGUID guidKey, LPWSTR pwszValue, UINT32 cchBufSize, UINT32 *pcchLength) override {
        return attrs->GetString(guidKey, pwszValue, cchBufSize, pcchLength);
    }
    HR GetAllocatedString(REFGUID guidKey, LPWSTR *ppwszValue, UINT32 *pcchLength) override {
        return attrs->GetAllocatedString(guidKey, ppwszValue, pcchLength);
    }
    HR GetBlobSize(REFGUID guidKey, UINT32 *pcbBlobSize) override {
        return attrs->GetBlobSize(guidKey, pcbBlobSize);
    }
    HR GetBlob(REFGUID guidKey, UINT8 *pBuf, UINT32 cbBufSize, UINT32 *pcbBlobSize) override {
        return attrs->GetBlob(guidKey, pBuf, cbBufSize, pcbBlobSize);
    }
    HR GetAllocatedBlob(REFGUID guidKey, UINT8 **ppBuf, UINT32 *pcbSize) override {
        return attrs->GetAllocatedBlob(guidKey, ppBuf, pcbSize);
    }
    HR GetUnknown(REFGUID guidKey, REFIID riid, LPVOID *ppv) override {
        return attrs->GetUnknown(guidKey, riid, ppv);
    }
    HR SetItem(REFGUID guidKey, REFPROPVARIANT Value) override { return attrs->SetItem(guidKey, Value); }
    HR DeleteItem(REFGUID guidKey) override { return attrs->DeleteItem(guidKey); }
    HR DeleteAllItems() override { return attrs->DeleteAllItems(); }
    HR SetUINT32(REFGUID guidKey, UINT32 unValue) override { return attrs->SetUINT32(guidKey, unValue); }
    HR SetUINT64(REFGUID guidKey, UINT64 unValue) override { return attrs->SetUINT64(guidKey, unValue); }
    HR SetDouble(REFGUID guidKey, double fValue) override { return attrs->SetDouble(guidKey, fValue); }
    HR SetGUID(REFGUID guidKey, REFGUID guidValue) override { return attrs->SetGUID(guidKey, guidValue); }
    HR SetString(REFGUID guidKey, LPCWSTR wszValue) override { return attrs->SetString(guidKey, wszValue); }
    HR SetBlob(REFGUID guidKey, const UINT8 *pBuf, UINT32 cbBufSize) override {
        return attrs->SetBlob(guidKey, pBuf, cbBufSize);
    }
    HR SetUnknown(REFGUID guidKey, IUnknown *pUnknown) override {
        return attrs->SetUnknown(guidKey, pUnknown);
    }
    HR LockStore() override { return attrs->LockStore(); }
    HR UnlockStore() override { return attrs->UnlockStore(); }
    HR GetCount(UINT32 *pcItems) override { return attrs->GetCount(pcItems); }
    HR GetItemByIndex(UINT32 unIndex, GUID *pguidKey, PROPVARIANT *pValue) override {
        return attrs->GetItemByIndex(unIndex, pguidKey, pValue);
    }
    HR CopyAllItems(IMFAttributes *pDest) override { return attrs->CopyAllItems(pDest); }
};

struct Factory final : Object, IClassFactory {
    REFS HR QueryInterface(REFIID id, void **out) override {
        return query(out, id == IID_IUnknown || id == __uuidof(IClassFactory) ? this : nullptr);
    }
    HR LockServer(BOOL lock) override {
        if (lock)
            InterlockedIncrement(&live);
        else
            InterlockedDecrement(&live);
        return S_OK;
    }
    HR CreateInstance(IUnknown *outer, REFIID id, void **out) override {
        if (!out) return E_POINTER;
        *out = nullptr;
        if (outer) return CLASS_E_NOAGGREGATION;
        Ptr<Activation> a;
        a.p = new Activation;
        if (!a.p) return E_OUTOFMEMORY;
        TRY(MFCreateAttributes(&a->attrs.p, 4));
        return a->QueryInterface(id, out);
    }
};
extern "C" HRESULT WINAPI DllCanUnloadNow() {
    return InterlockedCompareExchange(&live, 0, 0) ? S_FALSE : S_OK;
}
extern "C" HRESULT WINAPI DllGetClassObject(REFCLSID cls, REFIID id, void **out) {
    if (!out) return E_POINTER;
    *out = nullptr;
    for (auto name : CameraClasses) {
        CLSID expected;
        TRY(CLSIDFromString(name, &expected));
        if (cls == expected) {
            Ptr<Factory> f;
            f.p = new Factory;
            return f.p ? f->QueryInterface(id, out) : E_OUTOFMEMORY;
        }
    }
    return CLASS_E_CLASSNOTAVAILABLE;
}
