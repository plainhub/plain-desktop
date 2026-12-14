use super::speaker::CaptureContext;
use std::{
    ffi::c_void,
    ptr::{null, null_mut},
    time::Duration,
};
use windows::{
    Win32::System::Com::{
        CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize,
    },
    core::{GUID, HRESULT, IUnknown, IUnknown_Vtbl, Interface, Result as WinResult},
};

type Raw = *mut c_void;
const ENUMERATOR: GUID = GUID::from_u128(0xbcde0395_e52f_467c_8e3d_c4579291692e);
const LOOPBACK: u32 = 0x00020000;
const CONVERT_PCM: u32 = 0x80000000;
const SRC_DEFAULT_QUALITY: u32 = 0x08000000;
const SILENT: u32 = 2;

// Only the WASAPI methods used by the render loopback stream are called.
macro_rules! interface {
    ($name:ident, $table:ident, $iid:literal, $($fields:tt)*) => {
        #[derive(Clone)]
        #[repr(transparent)]
        struct $name(IUnknown);
        unsafe impl Interface for $name {
            type Vtable = $table;
            const IID: GUID = GUID::from_u128($iid);
        }
        #[repr(C)]
        struct $table { base: IUnknown_Vtbl, $($fields)* }
    }
}
interface!(Enumerator, EnumeratorTable, 0xa95664d2_9614_4f35_a746_de8db63617e6,
    enumerate: usize,
    default_endpoint: unsafe extern "system" fn(Raw, i32, i32, *mut Raw) -> HRESULT,
);
interface!(Endpoint, EndpointTable, 0xd666063f_1587_4e43_81f1_b948e807363f,
    activate: unsafe extern "system" fn(Raw,*const GUID,u32,*const c_void,*mut Raw)-> HRESULT,
);
interface!(Audio, AudioTable, 0x1cb9ad4c_dbfa_4c32_b178_c2f568a703b2,
    initialize: unsafe extern "system" fn(Raw,i32,u32,i64,i64,*const WaveFormat,*const GUID)->HRESULT,
    buffer_and_format_methods: [usize;6],
    start: unsafe extern "system" fn(Raw)->HRESULT,
    stop: unsafe extern "system" fn(Raw)->HRESULT,
    reset_and_event: [usize;2],
    service: unsafe extern "system" fn(Raw,*const GUID,*mut Raw)->HRESULT,
);
interface!(Reader, ReaderTable, 0xc8adbd64_e71e_48a0_a4de_185c395cd317,
    buffer: unsafe extern "system" fn(Raw,*mut *mut u8,*mut u32,*mut u32,*mut u64,*mut u64)->HRESULT,
    release: unsafe extern "system" fn(Raw,u32)->HRESULT,
    next: unsafe extern "system" fn(Raw,*mut u32)->HRESULT,
);

#[repr(C, packed)]
struct WaveFormat {
    tag: u16,
    channels: u16,
    rate: u32,
    bytes_per_second: u32,
    alignment: u16,
    bits: u16,
    extra: u16,
}

fn with_output<T>(run: impl FnOnce(Endpoint) -> WinResult<T>) -> WinResult<T> {
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
        let result = (|| {
            let devices: Enumerator = CoCreateInstance(&ENUMERATOR, None, CLSCTX_ALL)?;
            let mut device = null_mut();
            (devices.vtable().default_endpoint)(devices.as_raw(), 0, 0, &mut device).ok()?;
            run(Endpoint::from_raw(device))
        })();
        CoUninitialize();
        result
    }
}

pub(super) fn available() -> bool {
    std::thread::spawn(|| with_output(|_| Ok(())).is_ok())
        .join()
        .unwrap_or(false)
}

pub(super) fn selected() -> bool {
    true
}

pub(super) fn capture(context: &CaptureContext) -> Result<(), String> {
    with_output(|device| unsafe {
        let mut raw = null_mut();
        (device.vtable().activate)(device.as_raw(), &Audio::IID, CLSCTX_ALL.0, null(), &mut raw)
            .ok()?;
        let audio = Audio::from_raw(raw);
        let format = WaveFormat {
            tag: 1,
            channels: 2,
            rate: 48000,
            bytes_per_second: 192000,
            alignment: 4,
            bits: 16,
            extra: 0,
        };
        (audio.vtable().initialize)(
            raw,
            0,
            LOOPBACK | CONVERT_PCM | SRC_DEFAULT_QUALITY,
            1_000_000,
            0,
            &format,
            null(),
        )
        .ok()?;
        let mut stream = null_mut();
        (audio.vtable().service)(raw, &Reader::IID, &mut stream).ok()?;
        let reader = Reader::from_raw(stream);
        (audio.vtable().start)(raw).ok()?;
        context.ready();
        while !context.stopped() {
            let mut frames = 0;
            (reader.vtable().next)(stream, &mut frames).ok()?;
            if frames == 0 {
                std::thread::sleep(Duration::from_millis(5));
                continue;
            }
            let mut data = null_mut();
            let mut flags = 0;
            (reader.vtable().buffer)(
                stream,
                &mut data,
                &mut frames,
                &mut flags,
                null_mut(),
                null_mut(),
            )
            .ok()?;
            let size = frames as usize * 4;
            if flags & SILENT != 0 {
                context.deliver(&vec![0; size]);
            } else if size > 0 && !data.is_null() {
                context.deliver(std::slice::from_raw_parts(data, size));
            }
            (reader.vtable().release)(stream, frames).ok()?;
        }
        (audio.vtable().stop)(raw).ok()
    })
    .map_err(|e| e.to_string())
}
