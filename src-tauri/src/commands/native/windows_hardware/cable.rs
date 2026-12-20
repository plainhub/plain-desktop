// VB-CABLE has one signal path. A phone microphone must never be rendered
// to the default speakers or to the cable used for system playback.
use super::{property, take_string, with_com};
use windows::{
    Win32::{
        Devices::FunctionDiscovery::{PKEY_Device_DeviceDesc, PKEY_DeviceInterface_FriendlyName},
        Foundation::E_FAIL,
        Media::Audio::*,
        System::Com::{CLSCTX_ALL, CoCreateInstance},
    },
    core::{Error, Result},
};

fn enumerator() -> Result<IMMDeviceEnumerator> {
    unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }
}

fn endpoint(devices: &IMMDeviceEnumerator, direction: EDataFlow, name: &str) -> Result<IMMDevice> {
    unsafe {
        let render = devices.EnumAudioEndpoints(direction, DEVICE_STATE_ACTIVE)?;
        for i in 0..render.GetCount()? {
            let Ok(device) = render.Item(i) else { continue };
            // DeviceDesc survives renaming the endpoint in Settings. Exclude
            // the separate 16-channel device and other vendors' endpoints.
            if is_cable(&device)
                && property(&device, &PKEY_Device_DeviceDesc).as_deref() == Ok(name)
            {
                return Ok(device);
            }
        }
        Err(Error::from_hresult(E_FAIL))
    }
}

fn alternate_id(devices: &IMMDeviceEnumerator) -> Option<String> {
    unsafe {
        Some(take_string(
            endpoint(devices, eRender, "CABLE In 16ch")
                .ok()?
                .GetId()
                .ok()?,
        ))
    }
}

fn is_output(devices: &IMMDeviceEnumerator, id: &str, alternate: Option<&str>) -> Result<bool> {
    unsafe {
        let current = take_string(
            devices
                .GetDefaultAudioEndpoint(eRender, eConsole)?
                .GetId()?,
        );
        Ok(current == id || Some(current.as_str()) == alternate)
    }
}

pub(super) fn status() -> &'static str {
    std::thread::spawn(|| {
        with_com(|| {
            let devices = enumerator()?;
            let id = unsafe { take_string(endpoint(&devices, eRender, "CABLE Input")?.GetId()?) };
            endpoint(&devices, eCapture, "CABLE Output")?;
            Ok(
                if is_output(&devices, &id, alternate_id(&devices).as_deref())? {
                    "output"
                } else {
                    "ready"
                },
            )
        })
        .unwrap_or("missing")
    })
    .join()
    .unwrap_or("missing")
}

pub(super) struct Microphone {
    devices: IMMDeviceEnumerator,
    audio: IAudioClient,
    writer: IAudioRenderClient,
    capacity: u32,
    id: String,
    alternate: Option<String>,
    first_packet: bool,
}

impl Microphone {
    pub(super) fn open() -> Result<Self> {
        unsafe {
            let devices = enumerator()?;
            let device = endpoint(&devices, eRender, "CABLE Input")?;
            let id = take_string(device.GetId()?);
            let alternate = alternate_id(&devices);
            if is_output(&devices, &id, alternate.as_deref())? {
                return Err(Error::from_hresult(E_FAIL));
            }
            let audio: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
            // Phone input is 48 kHz mono, signed 16-bit PCM.
            let format = WAVEFORMATEX {
                wFormatTag: 1,
                nChannels: 1,
                nSamplesPerSec: 48000,
                nAvgBytesPerSec: 96000,
                nBlockAlign: 2,
                wBitsPerSample: 16,
                cbSize: 0,
            };
            audio.Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
                800_000,
                0,
                &format,
                None,
            )?;
            let capacity = audio.GetBufferSize()?;
            let writer = audio.GetService()?;
            audio.Start()?;
            Ok(Self {
                devices,
                audio,
                writer,
                capacity,
                id,
                alternate,
                first_packet: true,
            })
        }
    }

    pub(super) fn write(&mut self, bytes: &[u8]) -> Result<()> {
        if bytes.is_empty()
            || bytes.len() > 4096
            || bytes.len() % 2 != 0
            || is_output(&self.devices, &self.id, self.alternate.as_deref())?
        {
            return Err(Error::from_hresult(E_FAIL));
        }
        let frames = (bytes.len() / 2) as u32;
        unsafe {
            // Discard late packets rather than blocking the network worker.
            if self
                .capacity
                .saturating_sub(self.audio.GetCurrentPadding()?)
                >= frames
            {
                let dst = self.writer.GetBuffer(frames)?;
                std::ptr::copy_nonoverlapping(bytes.as_ptr(), dst, bytes.len());
                self.writer.ReleaseBuffer(frames, 0)?;
                if self.first_packet {
                    self.first_packet = false;
                    if let Err(error) = switch_capture(&self.devices) {
                        eprintln!("Select CABLE Output manually: {error}");
                    }
                }
            }
        }
        Ok(())
    }
}

impl Drop for Microphone {
    fn drop(&mut self) {
        let _ = unsafe { self.audio.Stop() };
        restore_capture(false);
    }
}

// Windows exposes role-specific default readers, but no documented setter.
// Query the exact IPolicyConfig interface and leave manual selection usable
// if this Windows build does not support it.
use windows::core::{GUID, HRESULT, IUnknown_Vtbl, Interface, PCWSTR};
#[repr(transparent)]
#[derive(Clone)]
struct IPolicyConfig(windows::core::IUnknown);

// SAFETY: IPolicyConfig is an IUnknown pointer with the matching IID and
// the first ten policy methods preceding SetDefaultEndpoint.
unsafe impl Interface for IPolicyConfig {
    type Vtable = PolicyVtbl;
    const IID: GUID = GUID::from_u128(0xf8679f50_850a_41cf_9c72_430f290290c8);
}
#[repr(C)]
struct PolicyVtbl {
    base: IUnknown_Vtbl,
    unused: [usize; 10],
    set_default: unsafe extern "system" fn(*mut std::ffi::c_void, PCWSTR, ERole) -> HRESULT,
}

fn policy() -> Result<IPolicyConfig> {
    const CLIENT: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);
    unsafe { CoCreateInstance(&CLIENT, None, CLSCTX_ALL) }
}

fn set_default(policy: &IPolicyConfig, id: &str, role: ERole) -> Result<()> {
    let wide: Vec<u16> = id.encode_utf16().chain([0]).collect();
    unsafe { (policy.vtable().set_default)(policy.as_raw(), PCWSTR(wide.as_ptr()), role).ok() }
}

fn capture_id(devices: &IMMDeviceEnumerator, role: ERole) -> Result<String> {
    unsafe {
        Ok(take_string(
            devices.GetDefaultAudioEndpoint(eCapture, role)?.GetId()?,
        ))
    }
}

struct Defaults {
    exiting: bool,
    cable: String,
    previous: Vec<(ERole, String)>,
}

// There is only one phone microphone session. Share IDs, never COM objects,
// with the exit handler in case the runtime stops before the worker does.
static DEFAULTS: std::sync::Mutex<Defaults> = std::sync::Mutex::new(Defaults {
    exiting: false,
    cable: String::new(),
    previous: Vec::new(),
});

fn switch_capture(devices: &IMMDeviceEnumerator) -> Result<()> {
    let mut saved = DEFAULTS.lock().unwrap();
    if saved.exiting || !saved.previous.is_empty() {
        return Ok(());
    }
    let cable = unsafe { take_string(endpoint(devices, eCapture, "CABLE Output")?.GetId()?) };
    let policy = policy()?;
    // Snapshot every role before any write. Windows can link roles together.
    let mut roles = Vec::new();
    for role in [eConsole, eMultimedia, eCommunications] {
        let original = capture_id(devices, role)?;
        if original.is_empty() || cable.is_empty() {
            return Err(Error::from_hresult(E_FAIL));
        }
        if original != cable {
            roles.push((role, original));
        }
    }
    saved.cable = cable;
    for (role, original) in roles {
        if capture_id(devices, role).as_deref() == Ok(&saved.cable)
            || set_default(&policy, &saved.cable, role).is_ok()
        {
            saved.previous.push((role, original));
        } else {
            eprintln!(
                "Could not switch the Windows recording device for role {}",
                role.0
            );
        }
    }
    Ok(())
}

fn restore_capture(exiting: bool) {
    let mut saved = DEFAULTS.lock().unwrap();
    saved.exiting |= exiting;
    if saved.previous.is_empty() {
        return;
    }
    let originals = std::mem::take(&mut saved.previous);
    let result = (|| -> Result<()> {
        let devices = enumerator()?;
        let policy = policy()?;
        for (role, original) in originals {
            // A manual change during the call takes priority.
            if capture_id(&devices, role).as_deref() == Ok(&saved.cable) {
                if let Err(error) = set_default(&policy, &original, role) {
                    eprintln!("Could not restore the Windows microphone: {error}");
                }
            }
        }
        Ok(())
    })();
    if let Err(error) = result {
        eprintln!("Could not restore Windows recording defaults: {error}");
    }
}

pub(crate) fn shutdown_microphone() {
    let _ = std::thread::spawn(|| {
        with_com(|| {
            restore_capture(true);
            Ok(())
        })
    })
    .join();
}

// A new virtual endpoint can become the system default during installation.
// Keep the old role assignments without interfering with unrelated changes.
pub(super) struct SetupDefaults(Vec<(EDataFlow, ERole, String)>);

fn is_cable(device: &IMMDevice) -> bool {
    property(device, &PKEY_DeviceInterface_FriendlyName).as_deref() == Ok("VB-Audio Virtual Cable")
}

impl SetupDefaults {
    pub(super) fn snapshot() -> Self {
        let defaults = with_com(|| unsafe {
            let devices = enumerator()?;
            let mut defaults = Vec::new();
            for flow in [eRender, eCapture] {
                for role in [eConsole, eMultimedia, eCommunications] {
                    let Ok(device) = devices.GetDefaultAudioEndpoint(flow, role) else {
                        continue;
                    };
                    if !is_cable(&device) {
                        if let Ok(id) = device.GetId() {
                            let id = take_string(id);
                            if !id.is_empty() {
                                defaults.push((flow, role, id));
                            }
                        }
                    }
                }
            }
            Ok(defaults)
        });
        Self(defaults.unwrap_or_default())
    }

    pub(super) fn restore(self) {
        let result = with_com(|| unsafe {
            let devices = enumerator()?;
            let policy = policy()?;
            for (flow, role, id) in self.0 {
                let Ok(current) = devices.GetDefaultAudioEndpoint(flow, role) else {
                    continue;
                };
                if is_cable(&current) {
                    if let Err(error) = set_default(&policy, &id, role) {
                        eprintln!("Failed to restore Windows audio after driver setup: {error}");
                    }
                }
            }
            Ok(())
        });
        if let Err(error) = result {
            eprintln!("Could not restore Windows audio defaults: {error}");
        }
    }
}
