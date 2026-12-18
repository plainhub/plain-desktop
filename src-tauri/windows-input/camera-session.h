#pragma once
#include <mfapi.h>
#include <mfidl.h>
#include <sddl.h>
#include "frames.h"

// Zig's MinGW headers predate mfvirtualcamera.h. Only the Windows 11 x64
// slots called below are used. Never import mfsensorgroup on older Windows.
struct VirtualCamera : IMFAttributes {
    virtual HRESULT STDMETHODCALLTYPE AddDeviceSourceInfo(LPCWSTR) = 0;
    virtual HRESULT STDMETHODCALLTYPE AddProperty(const void *, ULONG, const BYTE *, ULONG) = 0;
    virtual HRESULT STDMETHODCALLTYPE AddRegistryEntry(LPCWSTR, LPCWSTR, DWORD, const BYTE *, ULONG) = 0;
    virtual HRESULT STDMETHODCALLTYPE Start(IMFAsyncCallback *) = 0;
    virtual HRESULT STDMETHODCALLTYPE Stop() = 0;
    virtual HRESULT STDMETHODCALLTYPE Remove() = 0;
    virtual HRESULT STDMETHODCALLTYPE GetMediaSource(IMFMediaSource **) = 0;
    virtual HRESULT STDMETHODCALLTYPE SendCameraProperty(REFGUID, ULONG, ULONG, void *, ULONG, void *, ULONG,
                                                         ULONG *) = 0;
    virtual HRESULT STDMETHODCALLTYPE CreateSyncEvent(REFGUID, ULONG, ULONG, HANDLE, void **) = 0;
    virtual HRESULT STDMETHODCALLTYPE CreateSyncSemaphore(REFGUID, ULONG, ULONG, HANDLE, LONG, void **) = 0;
    virtual HRESULT STDMETHODCALLTYPE Shutdown() = 0;
};
using CreateCamera = HRESULT(WINAPI *)(int, int, int, LPCWSTR, LPCWSTR, const GUID *, ULONG,
                                       VirtualCamera **);
// Separate COM classes let either package uninstall without removing the other's source.
static constexpr const wchar_t *CameraClasses[] = {L"{38A99BD1-FD77-49B2-B52C-9A45B4727B29}",
                                                    L"{78028EE5-A7BA-4287-8E70-91E4F9BC4C6D}"};
static constexpr GUID SessionKey = {
    0xc7385226, 0x17df, 0x4535, {0xaf, 0x75, 0xf1, 0x2e, 0x08, 0x2c, 0xbb, 0x09}};
inline void pipeName(wchar_t (&name)[80], REFGUID id) {
    lstrcpyW(name, L"\\\\.\\pipe\\PlainApp.Camera.");
    StringFromGUID2(id, name + lstrlenW(name), 40);
}

// Frame Server is in session 0. Pass a per-connection GUID via the activation
// attributes. Only LocalService and the creating user can read this local pipe.
struct CameraPipe {
    HANDLE handle = INVALID_HANDLE_VALUE;
    bool connected = false;
    ~CameraPipe() {
        if (handle != INVALID_HANDLE_VALUE) CloseHandle(handle);
    }
    HRESULT open(REFGUID id) {
        wchar_t name[80];
        pipeName(name, id);
        PSECURITY_DESCRIPTOR sd = nullptr;
        if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(L"D:P(A;;GA;;;OW)(A;;GR;;;LS)",
                                                                  SDDL_REVISION_1, &sd, nullptr))
            return HRESULT_FROM_WIN32(GetLastError());
        SECURITY_ATTRIBUTES sa = {sizeof(sa), sd, FALSE};
        handle = CreateNamedPipeW(name, PIPE_ACCESS_OUTBOUND | FILE_FLAG_FIRST_PIPE_INSTANCE,
                                  PIPE_TYPE_MESSAGE | PIPE_READMODE_MESSAGE | PIPE_NOWAIT |
                                      PIPE_REJECT_REMOTE_CLIENTS,
                                  1, VideoBytes, 0, 0, &sa);
        HRESULT hr = handle == INVALID_HANDLE_VALUE ? HRESULT_FROM_WIN32(GetLastError()) : S_OK;
        LocalFree(sd);
        return hr;
    }
    void listenAgain() {
        DisconnectNamedPipe(handle);
        connected = false;
        // A disconnected pipe cannot be opened by a new reader until the
        // server has re-entered the listening state.
        ConnectNamedPipe(handle, nullptr);
    }
    void send(const void *rgb) {
        if (handle == INVALID_HANDLE_VALUE) return;
        if (!connected) {
            if (!ConnectNamedPipe(handle, nullptr)) {
                DWORD error = GetLastError();
                if (error == ERROR_NO_DATA) listenAgain();
                if (error != ERROR_PIPE_CONNECTED) return;
            } else
                return; // first nonblocking call starts listening
            connected = true;
        }
        DWORD bytes = 0;
        if (!WriteFile(handle, rgb, VideoBytes, &bytes, nullptr)) {
            listenAgain();
        }
    }
};

struct CameraSession {
    HMODULE library = nullptr;
    HMODULE platform = nullptr;
    VirtualCamera *camera = nullptr;
    CameraPipe pipe;
    using Shutdown = HRESULT(WINAPI *)();
    Shutdown shutdown = nullptr;
    HRESULT start() {
        const wchar_t *source = nullptr;
        for (auto cls : CameraClasses) {
            wchar_t path[96] = L"Software\\Classes\\CLSID\\";
            lstrcatW(path, cls);
            lstrcatW(path, L"\\InprocServer32");
            DWORD size = 0;
            if (!RegGetValueW(HKEY_LOCAL_MACHINE, path, nullptr, RRF_RT_REG_SZ, nullptr, nullptr, &size)) {
                source = cls;
                break;
            }
        }
        if (!source) return REGDB_E_CLASSNOTREG;
        library = LoadLibraryExW(L"mfsensorgroup.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
        platform = LoadLibraryExW(L"mfplat.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
        if (!library || !platform) return E_NOTIMPL;
        auto create =
            reinterpret_cast<CreateCamera>((void *)GetProcAddress(library, "MFCreateVirtualCamera"));
        auto init = reinterpret_cast<decltype(&MFStartup)>((void *)GetProcAddress(platform, "MFStartup"));
        auto end = reinterpret_cast<Shutdown>((void *)GetProcAddress(platform, "MFShutdown"));
        if (!create || !init || !end) return E_NOTIMPL;
        HRESULT hr = init(MF_VERSION, MFSTARTUP_FULL);
        if (FAILED(hr)) return hr;
        shutdown = end;
        GUID id;
        if (FAILED(hr = CoCreateGuid(&id)) || FAILED(hr = pipe.open(id))) return hr;
        // SoftwareCameraSource, Session, CurrentUser. Start on the MTA writer.
        hr = create(0, 0, 0, L"PlainApp Camera", source, nullptr, 0, &camera);
        if (SUCCEEDED(hr)) hr = camera->SetGUID(SessionKey, id);
        if (SUCCEEDED(hr)) hr = camera->Start(nullptr);
        return hr;
    }
    ~CameraSession() {
        if (camera) {
            camera->Stop();
            camera->Shutdown();
            camera->Release();
        }
        if (shutdown) shutdown();
        if (platform) FreeLibrary(platform);
        if (library) FreeLibrary(library);
    }
};
