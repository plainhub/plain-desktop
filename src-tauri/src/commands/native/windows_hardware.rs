use super::speaker::CaptureContext;
use plain_rs::features::services::hardware_sharing::HardwareType;
use std::sync::mpsc;
use std::{
    ffi::c_void,
    ptr::{null, null_mut},
    time::Duration,
};
use windows::Win32::System::Com::{
    CLSCTX_INPROC_SERVER, CoGetClassObject, IClassFactory, ISequentialStream,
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
interface!(Volume, VolumeTable, 0x5cdf2c82_841e_4546_9722_0cf74078229a,
    callbacks_and_setters: [usize;5],
    level: unsafe extern "system" fn(Raw,*mut f32)->HRESULT,
    channel_controls: [usize;6],
    mute: unsafe extern "system" fn(Raw,*mut i32)->HRESULT,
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

const MIC: GUID = GUID::from_u128(0x30c5408b_0462_4aef_9400_0eb7db91b092);
const CAMERA: GUID = GUID::from_u128(0x6cb2914c_41c7_415e_921c_522f5f27c43f);
pub(super) const ROUTING: &str = "loopback";

fn with_com<T>(run: impl FnOnce() -> WinResult<T>) -> WinResult<T> {
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
        let result = run();
        CoUninitialize();
        result
    }
}

fn output() -> WinResult<Endpoint> {
    unsafe {
        let devices: Enumerator = CoCreateInstance(&ENUMERATOR, None, CLSCTX_ALL)?;
        let mut device = null_mut();
        (devices.vtable().default_endpoint)(devices.as_raw(), 0, 0, &mut device).ok()?;
        Ok(Endpoint::from_raw(device))
    }
}

pub(super) fn capabilities() -> (bool, bool, bool) {
    std::thread::spawn(|| {
        with_com(|| {
            let registered = |id: &GUID| unsafe {
                CoGetClassObject::<IClassFactory>(id, CLSCTX_INPROC_SERVER, None).is_ok()
            };
            Ok((output().is_ok(), registered(&MIC), registered(&CAMERA)))
        })
        .unwrap_or_default()
    })
    .join()
    .unwrap_or_default()
}

pub(super) fn available() -> bool {
    std::thread::spawn(|| with_com(|| output().map(drop)).is_ok())
        .join()
        .unwrap_or(false)
}

pub(super) struct Device {
    tx: mpsc::SyncSender<Vec<u8>>,
    written: std::sync::Mutex<mpsc::Receiver<()>>,
    worker: Option<std::thread::JoinHandle<Result<(), String>>>,
}
impl Device {
    pub(super) fn open(kind: HardwareType) -> Result<Self, String> {
        let id = match kind {
            HardwareType::Microphone => MIC,
            HardwareType::Camera => CAMERA,
            HardwareType::Speaker => return Err("Expected a phone input".into()),
        };
        let (tx, rx) = mpsc::sync_channel::<Vec<u8>>(1);
        let (done, written) = mpsc::sync_channel(1);
        let worker = super::input::start_worker(move |ready| {
            with_com(|| unsafe {
                let stream: ISequentialStream = CoCreateInstance(&id, None, CLSCTX_INPROC_SERVER)?;
                if ready.send(()).is_err() {
                    return Ok(());
                }
                for bytes in rx {
                    if bytes.is_empty() {
                        break;
                    }
                    stream
                        .Write(bytes.as_ptr().cast(), bytes.len() as u32, None)
                        .ok()?;
                    if done.send(()).is_err() {
                        break;
                    }
                }
                Ok(())
            })
            .map_err(|e| e.to_string())
        })?;
        Ok(Self {
            tx,
            written: std::sync::Mutex::new(written),
            worker: Some(worker),
        })
    }

    pub(super) fn write(&self, frame: Vec<u8>) -> Result<(), String> {
        self.tx
            .send(frame)
            .map_err(|_| "System input disconnected".to_string())?;
        self.written
            .lock()
            .unwrap()
            .recv()
            .map_err(|_| "System input rejected the frame".into())
    }
}
impl Drop for Device {
    fn drop(&mut self) {
        let _ = self.tx.send(Vec::new());
        if let Some(worker) = self.worker.take() {
            if let Ok(Err(error)) = worker.join() {
                eprintln!("Windows input stopped: {error}");
            }
        }
    }
}

pub(super) fn selected() -> bool {
    true
}

pub(super) fn capture(context: &CaptureContext) -> Result<(), String> {
    with_com(|| unsafe {
        let device = output()?;
        let mut control = null_mut();
        (device.vtable().activate)(
            device.as_raw(),
            &Volume::IID,
            CLSCTX_ALL.0,
            null(),
            &mut control,
        )
        .ok()?;
        let volume = Volume::from_raw(control);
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
            let mut muted = 0;
            let mut db = 0.0;
            (volume.vtable().mute)(control, &mut muted).ok()?;
            (volume.vtable().level)(control, &mut db).ok()?;
            let gain = if muted != 0 {
                0.0
            } else {
                10f32.powf(db / 20.0)
            };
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
                context.deliver(&vec![0; size], 1.0);
            } else if size > 0 && !data.is_null() {
                context.deliver(std::slice::from_raw_parts(data, size), gain);
            }
            (reader.vtable().release)(stream, frames).ok()?;
        }
        (audio.vtable().stop)(raw).ok()
    })
    .map_err(|e| e.to_string())
}
