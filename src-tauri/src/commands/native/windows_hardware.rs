mod cable;
mod driver;
pub(crate) use cable::shutdown_microphone;
use super::{speaker::CaptureContext, windows_camera::Camera, windows_microphone};
use plain_rs::features::services::hardware_sharing::HardwareType;
use plain_server::native::hardware::CaptureFrame;
use std::sync::mpsc;
use std::{
    ptr::null_mut,
    time::{Duration, Instant},
};
use windows::{
    Win32::{
        Devices::FunctionDiscovery::PKEY_Device_FriendlyName,
        Media::Audio::{Endpoints::IAudioEndpointVolume, *},
        System::Com::{
            CLSCTX_ALL, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance,
            CoGetClassObject, CoInitializeEx, CoTaskMemFree, CoUninitialize, IClassFactory,
            ISequentialStream, STGM_READ,
            StructuredStorage::{PropVariantClear, PropVariantToStringAlloc},
        },
    },
    core::{GUID, PWSTR, Result as WinResult},
};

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

fn output() -> WinResult<IMMDevice> {
    unsafe {
        let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        devices.GetDefaultAudioEndpoint(eRender, eConsole)
    }
}

fn take_string(value: PWSTR) -> String {
    unsafe {
        let text = value.to_string().unwrap_or_default();
        CoTaskMemFree(Some(value.0.cast()));
        text
    }
}

fn property(
    device: &IMMDevice,
    key: &windows::Win32::Foundation::PROPERTYKEY,
) -> WinResult<String> {
    unsafe {
        let store = device.OpenPropertyStore(STGM_READ)?;
        let mut value = store.GetValue(key)?;
        let name = PropVariantToStringAlloc(&value);
        let _ = PropVariantClear(&mut value);
        name.map(take_string)
    }
}

pub(super) fn open_cable_setup() -> Result<(), String> {
    use std::{os::windows::process::CommandExt, process::Command, sync::Mutex};
    static SETUP: Mutex<()> = Mutex::new(());
    let _lock = SETUP.try_lock().map_err(|_| "Setup already open")?;
    let update = match driver::inspect(cable::status() != "missing") {
        driver::Action::Current => return Ok(()),
        driver::Action::Update => true,
        driver::Action::Install => false,
        driver::Action::Unknown => return Err("DRIVER_UNVERIFIED".into()),
    };
    let app = std::env::current_exe().map_err(|e| e.to_string())?;
    let root = std::env::var_os("SystemRoot").ok_or("Windows directory unavailable")?;
    let shell =
        std::path::PathBuf::from(root).join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let defaults = cable::SetupDefaults::snapshot();
    let status = Command::new(shell)
        .env("PLAINAPP_DRIVER_ACTION", if update { "update" } else { "install" })
        .env(
            "PLAINAPP_RESOURCE_DIR",
            app.parent().ok_or("Missing app directory")?,
        )
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            include_str!("../../../windows-audio/open-setup.ps1"),
        ])
        .creation_flags(0x08000000) // CREATE_NO_WINDOW
        .status()
        .map_err(|e| e.to_string())?;
    // PnP can publish the recording and playback devices after setup exits.
    let verified = driver::verified(
        status.success(),
        || driver::inspect(cable::status() != "missing"),
        || std::thread::sleep(Duration::from_millis(500)),
    );
    defaults.restore();
    if verified {
        Ok(())
    } else if status.code() == Some(2) {
        Err("Setup did not start".into())
    } else {
        Err("DRIVER_UNVERIFIED".into())
    }
}

pub(super) fn cable_driver_status(status: &str) -> (bool, bool) {
    let action = driver::inspect(status != "missing");
    (action == driver::Action::Update, action == driver::Action::Current)
}

pub(super) fn cable_status() -> &'static str {
    cable::status()
}

pub(super) fn capabilities() -> (bool, bool, bool) {
    std::thread::spawn(|| {
        with_com(|| {
            let registered = |id: &GUID| unsafe {
                CoGetClassObject::<IClassFactory>(id, CLSCTX_INPROC_SERVER, None).is_ok()
            };
            Ok((
                output().is_ok(),
                windows_microphone::installed() && registered(&MIC),
                registered(&CAMERA),
            ))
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

struct Packet {
    data: Vec<u8>,
    key: bool,
    turns: u8,
}

pub(super) struct Device {
    tx: Option<mpsc::SyncSender<Packet>>,
    written: std::sync::Mutex<mpsc::Receiver<()>>,
    worker: Option<std::thread::JoinHandle<Result<(), String>>>,
}
// Recheck when connecting: the default output may have changed while the
// device picker was open. Never send a microphone to both devices.
pub(super) fn open_input(kind: HardwareType) -> Result<(Device, bool), String> {
    if kind == HardwareType::Microphone && cable::status() == "ready" {
        match Device::open(kind, true) {
            Ok(device) => return Ok((device, true)),
            Err(error) if !windows_microphone::installed() => return Err(error),
            Err(_) => {}
        }
    }
    Device::open(kind, false).map(|device| (device, false))
}

impl Device {
    fn open(kind: HardwareType, cable_mic: bool) -> Result<Self, String> {
        let id = match kind {
            HardwareType::Microphone if cable_mic || windows_microphone::installed() => MIC,
            HardwareType::Microphone => return Err("System input unavailable".into()),
            HardwareType::Camera => CAMERA,
            HardwareType::Speaker => return Err("Expected a phone input".into()),
        };
        let (tx, rx) = mpsc::sync_channel::<Packet>(1);
        let (done, written) = mpsc::sync_channel(1);
        let worker = super::input::start_worker(move |ready| {
            with_com(|| unsafe {
                if cable_mic && kind == HardwareType::Microphone {
                    let mut mic = cable::Microphone::open()?;
                    if ready.send(()).is_ok() {
                        for packet in rx {
                            mic.write(&packet.data)?;
                            if done.send(()).is_err() {
                                break;
                            }
                        }
                    }
                    return Ok(());
                }
                let stream: ISequentialStream = CoCreateInstance(&id, None, CLSCTX_INPROC_SERVER)?;
                let mut camera = (kind == HardwareType::Camera).then(Camera::open);
                if ready.send(()).is_err() {
                    return Ok(());
                }
                for packet in rx {
                    let bytes = match &mut camera {
                        Some(camera) => camera.decode(&packet.data, packet.key, packet.turns)?,
                        None => Some(packet.data.as_slice()),
                    };
                    if let Some(bytes) = bytes {
                        stream
                            .Write(bytes.as_ptr().cast(), bytes.len() as u32, None)
                            .ok()?;
                    }
                    if done.send(()).is_err() {
                        break;
                    }
                }
                Ok(())
            })
            .map_err(|e| {
                if cable_mic {
                    "CABLE_UNAVAILABLE".to_owned()
                } else {
                    e.to_string()
                }
            })
        })?;
        Ok(Self {
            tx: Some(tx),
            written: std::sync::Mutex::new(written),
            worker: Some(worker),
        })
    }

    pub(super) fn write(&self, frame: CaptureFrame<'_>) -> Result<(), String> {
        let packet = match frame {
            CaptureFrame::Pcm(data) => Packet {
                data,
                key: false,
                turns: 0,
            },
            CaptureFrame::Video {
                data,
                key,
                turns,
                hevc: false,
            } => Packet {
                data: data.to_vec(),
                key,
                turns,
            },
            CaptureFrame::Video { hevc: true, .. } => {
                return Err("Expected H.264 camera input".into());
            }
        };
        self.tx
            .as_ref()
            .ok_or("System input disconnected")?
            .send(packet)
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
        self.tx.take();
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
    with_com(|| {
        let mut failures = 0;
        while !context.stopped() {
            let result = capture_output(context, &mut failures);
            *context.source.lock().unwrap() = None;
            if let Err(error) = result {
                // Unplugging a device can invalidate the stream before Windows picks a replacement.
                if failures >= 10 {
                    return Err(error);
                }
                failures += 1;
                std::thread::sleep(Duration::from_millis(200));
            }
        }
        Ok(())
    })
    .map_err(|e| e.to_string())
}

fn capture_output(context: &CaptureContext, failures: &mut u8) -> WinResult<()> {
    unsafe {
        let device = output()?;
        let id = take_string(device.GetId()?);
        let volume: IAudioEndpointVolume = device.Activate(CLSCTX_ALL, None)?;
        let audio: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
        let format = WAVEFORMATEX {
            wFormatTag: 1,
            nChannels: 2,
            nSamplesPerSec: 48000,
            nAvgBytesPerSec: 192000,
            nBlockAlign: 4,
            wBitsPerSample: 16,
            cbSize: 0,
        };
        audio.Initialize(
            AUDCLNT_SHAREMODE_SHARED,
            AUDCLNT_STREAMFLAGS_LOOPBACK
                | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
                | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
            1_000_000,
            0,
            &format,
            None,
        )?;
        let reader: IAudioCaptureClient = audio.GetService()?;
        audio.Start()?;
        let name = property(&device, &PKEY_Device_FriendlyName).ok();
        *context.source.lock().unwrap() = name;
        context.ready();
        let mut checked = Instant::now();
        while !context.stopped() {
            if checked.elapsed() >= Duration::from_millis(500) {
                if take_string(output()?.GetId()?) != id {
                    break;
                }
                *failures = 0;
                checked = Instant::now();
            }
            let mut frames = reader.GetNextPacketSize()?;
            if frames == 0 {
                std::thread::sleep(Duration::from_millis(5));
                continue;
            }
            let gain = if volume.GetMute()?.as_bool() {
                0.0
            } else {
                10f32.powf(volume.GetMasterVolumeLevel()? / 20.0)
            };
            let mut data = null_mut();
            let mut flags = 0;
            reader.GetBuffer(&mut data, &mut frames, &mut flags, None, None)?;
            let size = frames as usize * 4;
            if flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 {
                context.deliver(&vec![0; size], 1.0);
            } else if size > 0 && !data.is_null() {
                context.deliver(std::slice::from_raw_parts(data, size), gain);
            }
            reader.ReleaseBuffer(frames)?;
        }
        audio.Stop()
    }
}
