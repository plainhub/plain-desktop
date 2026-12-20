mod desktop {
    #[cfg(target_os = "linux")]
    use super::super::linux_hardware as platform;
    use super::super::views::NativeViews;
    #[cfg(target_os = "windows")]
    use super::super::windows_hardware as platform;
    use plain_rs::features::services::hardware_sharing::HardwareType;
    #[cfg(target_os = "macos")]
    use plain_server::native::hardware::CaptureFrame;
    use plain_server::server::ContentServer;
    #[cfg(target_os = "linux")]
    use platform::Device;
    #[cfg(target_os = "windows")]
    pub(crate) use platform::shutdown_microphone;
    #[cfg(target_os = "macos")]
    use std::ffi::c_void;
    use std::sync::{Arc, Mutex};
    #[cfg(target_os = "macos")]
    use tauri::{AppHandle, Manager, ipc::Channel};
    use tauri::{State, WebviewWindow};
    use tokio::sync::oneshot;
    #[cfg(target_os = "macos")]
    unsafe extern "C" {
        fn plain_audio_device(input: bool) -> u32;
        fn plain_audio_update_available(input: bool, bundled: u32) -> bool;
        fn plain_audio_in_use(device: u32, input: bool) -> bool;
        fn plain_camera_hevc() -> bool;
        fn plain_camera_bundled() -> bool;
        fn plain_camera_request(
            activate: bool,
            context: *mut c_void,
            notify: extern "C" fn(*mut c_void, u32, bool),
        );
        fn plain_input_open(video: bool, detected: *mut bool) -> *mut c_void;
        fn plain_input_write(
            handle: *mut c_void,
            bytes: *const u8,
            length: usize,
            hevc: bool,
            key: bool,
            turns: u8,
        ) -> bool;
        fn plain_input_close(handle: *mut c_void);
    }

    #[cfg(target_os = "macos")]
    struct Device(usize);
    #[cfg(target_os = "macos")]
    impl Drop for Device {
        fn drop(&mut self) {
            unsafe { plain_input_close(self.0 as *mut c_void) }
        }
    }
    #[cfg(target_os = "macos")]
    impl Device {
        fn open(kind: HardwareType) -> Result<Self, String> {
            let video = kind == HardwareType::Camera;
            let mut detected = false;
            let raw = unsafe { plain_input_open(video, &mut detected) };
            if raw.is_null() {
                let code = match (video, detected) {
                    (true, false) => "CAMERA_NOT_DETECTED",
                    (true, true) => "CAMERA_START_FAILED",
                    (false, _) => "MICROPHONE_OPEN_FAILED",
                };
                return Err(code.into());
            }
            Ok(Self(raw as usize))
        }
        fn write(&self, frame: CaptureFrame<'_>) -> Result<(), String> {
            let (bytes, hevc, key, turns) = match &frame {
                CaptureFrame::Pcm(samples) => (samples.as_slice(), false, false, 0),
                CaptureFrame::Video {
                    data,
                    hevc,
                    key,
                    turns,
                } => (*data, *hevc, *key, *turns),
            };
            if unsafe {
                plain_input_write(
                    self.0 as *mut c_void,
                    bytes.as_ptr(),
                    bytes.len(),
                    hevc,
                    key,
                    turns,
                )
            } {
                Ok(())
            } else {
                Err("System input rejected the frame".into())
            }
        }
    }

    struct Active {
        #[cfg(target_os = "windows")]
        uses_cable: bool,
        owner: String,
        cancel: Option<oneshot::Sender<()>>,
    }
    #[derive(Clone, Default)]
    pub struct Inputs {
        microphone: Arc<Mutex<Option<Active>>>,
        camera: Arc<Mutex<Option<Active>>>,
    }

    impl Inputs {
        fn slot(&self, kind: HardwareType) -> Result<Arc<Mutex<Option<Active>>>, String> {
            match kind {
                HardwareType::Microphone => Ok(self.microphone.clone()),
                HardwareType::Camera => Ok(self.camera.clone()),
                HardwareType::Speaker => Err("Expected a microphone or camera".into()),
            }
        }
    }

    #[derive(serde::Serialize)]
    #[serde(rename_all = "camelCase")]
    enum Driver {
        Missing,
        Updating,
        Ready,
        InUse,
        Installed,
        Unavailable,
    }

    #[derive(serde::Serialize)]
    #[serde(rename_all = "camelCase")]
    pub enum Camera {
        Enable,
        Approval,
        Ready,
        Location,
        Signature,
        Failed,
        NotDetected,
        Unavailable,
    }

    #[cfg(target_os = "macos")]
    impl From<u32> for Camera {
        fn from(value: u32) -> Self {
            match value {
                0 => Self::Enable,
                1 => Self::Approval,
                2 => Self::Ready,
                3 => Self::Location,
                4 => Self::Signature,
                6 => Self::NotDetected,
                _ => Self::Failed,
            }
        }
    }

    #[cfg(target_os = "macos")]
    extern "C" fn camera_snapshot(context: *mut c_void, state: u32, _: bool) {
        let reply = unsafe { Box::from_raw(context.cast::<oneshot::Sender<Camera>>()) };
        let _ = reply.send(Camera::from(state));
    }

    #[cfg(target_os = "macos")]
    extern "C" fn camera_update(context: *mut c_void, state: u32, finished: bool) {
        let channel = context.cast::<Channel<Camera>>();
        if let Err(error) = unsafe { &*channel }.send(Camera::from(state)) {
            log::warn!("Camera activation callback failed: {error}");
        }
        if finished {
            unsafe { drop(Box::from_raw(channel)) };
        }
    }

    #[derive(serde::Serialize)]
    #[serde(rename_all = "camelCase")]
    pub struct InputStatus {
        routing: &'static str,
        #[cfg(target_os = "windows")]
        cable: &'static str,
        #[cfg(target_os = "windows")]
        uses_cable: bool,
        #[cfg(target_os = "windows")]
        cable_verified: bool,
        speaker: Driver,
        speaker_update_available: bool,
        microphone: Driver,
        microphone_update_available: bool,
        camera: Camera,
    }

    #[cfg(target_os = "macos")]
    #[tauri::command]
    pub async fn native_input_status(
        app: AppHandle,
        inputs: State<'_, Inputs>,
        speaker: State<'_, super::super::speaker::SpeakerState>,
    ) -> Result<InputStatus, String> {
        let camera = if unsafe { plain_camera_bundled() } {
            let (reply, result) = oneshot::channel::<Camera>();
            unsafe {
                plain_camera_request(
                    false,
                    Box::into_raw(Box::new(reply)).cast(),
                    camera_snapshot,
                )
            };
            result.await.map_err(|_| "Camera status canceled")?
        } else {
            Camera::Unavailable
        };
        let resources = app.path().resource_dir().map_err(|e| e.to_string())?;
        let driver = |name: &str, device: u32, input: bool, active: bool| {
            let installed = std::path::Path::new("/Library/Audio/Plug-Ins/HAL")
                .join(format!("PlainApp{name}.driver"))
                .is_dir();
            if installed != (device != 0) {
                return Driver::Updating;
            }
            if !installed {
                return if resources.join(format!("PlainApp-{name}.pkg")).is_file() {
                    Driver::Missing
                } else {
                    Driver::Unavailable
                };
            }
            let in_use = unsafe { plain_audio_in_use(device, input) };
            if !resources
                .join(format!("Uninstall-PlainApp-{name}.pkg"))
                .is_file()
            {
                return Driver::Installed;
            }
            if active || in_use {
                Driver::InUse
            } else {
                Driver::Ready
            }
        };
        let output = unsafe { plain_audio_device(false) };
        let speaker = driver("Speaker", output, false, speaker.active());
        let microphone = driver(
            "Microphone",
            unsafe { plain_audio_device(true) },
            true,
            inputs.microphone.lock().unwrap().is_some(),
        );
        let build = env!("PLAINAPP_HAL_BUILD").parse().unwrap();
        let update = |state: &Driver, name: &str, input: bool| {
            matches!(state, Driver::Ready | Driver::InUse | Driver::Installed)
                && resources.join(format!("PlainApp-{name}.pkg")).is_file()
                && unsafe { plain_audio_update_available(input, build) }
        };
        Ok(InputStatus {
            routing: "settings",
            speaker_update_available: update(&speaker, "Speaker", false),
            microphone_update_available: update(&microphone, "Microphone", true),
            speaker,
            microphone,
            camera,
        })
    }

    #[cfg(target_os = "macos")]
    #[tauri::command]
    pub fn native_camera_activate(channel: Channel<Camera>) -> Result<(), String> {
        if !unsafe { plain_camera_bundled() } {
            return Err("Camera extension unavailable".into());
        }
        unsafe {
            plain_camera_request(true, Box::into_raw(Box::new(channel)).cast(), camera_update)
        };
        Ok(())
    }

    #[cfg(not(target_os = "macos"))]
    #[tauri::command]
    pub async fn native_input_status(
        inputs: State<'_, Inputs>,
    ) -> Result<InputStatus, String> {
        #[cfg(target_os = "linux")]
        let _ = inputs;
        let (speaker, microphone, camera) = platform::capabilities();
        #[cfg(target_os = "windows")]
        let cable = platform::cable_status();
        #[cfg(target_os = "windows")]
        let uses_cable = inputs.microphone.lock().unwrap().as_ref()
            .map_or(cable == "ready", |active| active.uses_cable);
        #[cfg(target_os = "windows")]
        let microphone = microphone || uses_cable;
        #[cfg(target_os = "windows")]
        let (microphone_update_available, cable_verified) = platform::cable_driver_status(cable);
        let driver = |available| {
            if available {
                Driver::Installed
            } else {
                Driver::Unavailable
            }
        };
        Ok(InputStatus {
            routing: platform::ROUTING,
            #[cfg(target_os = "windows")]
            cable,
            #[cfg(target_os = "windows")]
            uses_cable,
            speaker: driver(speaker),
            speaker_update_available: false,
            #[cfg(target_os = "windows")]
            microphone_update_available,
            #[cfg(target_os = "windows")]
            cable_verified,
            #[cfg(target_os = "linux")]
            microphone_update_available: false,
            microphone: driver(microphone),
            camera: if camera {
                Camera::Ready
            } else {
                Camera::Unavailable
            },
        })
    }
    #[cfg(not(target_os = "macos"))]
    #[tauri::command]
    pub fn native_camera_activate() -> Result<(), String> {
        Err("UNSUPPORTED".into())
    }
    #[tauri::command]
    pub async fn native_cable_setup() -> Result<(), String> {
        #[cfg(not(target_os = "windows"))]
        return Err("UNSUPPORTED".into());
        #[cfg(target_os = "windows")]
        tokio::task::spawn_blocking(platform::open_cable_setup)
            .await
            .map_err(|error| error.to_string())?
    }

    #[tauri::command]
    pub async fn native_input_start(
        window: WebviewWindow,
        views: State<'_, NativeViews>,
        inputs: State<'_, Inputs>,
        core: State<'_, Arc<ContentServer>>,
        peer_id: String,
        session_id: String,
        kind: HardwareType,
    ) -> Result<(), String> {
        let slot = inputs.slot(kind)?;
        let scope = views.scope(window.label());
        let client = core.native_hardware()?;
        let (cancel, canceled) = oneshot::channel();
        let device = {
            let mut current = slot.lock().unwrap();
            if current.is_some() {
                return Err("System input is already in use".into());
            }
            #[cfg(target_os = "windows")]
            let (device, uses_cable) = platform::open_input(kind)?;
            #[cfg(not(target_os = "windows"))]
            let device = Device::open(kind)?;
            *current = Some(Active {
                #[cfg(target_os = "windows")]
                uses_cable,
                owner: scope.id().to_owned(),
                cancel: Some(cancel),
            });
            device
        };
        let (reply, result) = oneshot::channel();
        tokio::spawn(async move {
            let (connected, ready) = oneshot::channel();
            let mut reply = Some(reply);
            let transfer = async {
                #[cfg(target_os = "macos")]
                let hevc = kind == HardwareType::Camera && unsafe { plain_camera_hevc() };
                #[cfg(target_os = "windows")]
                let hevc = false;
                #[cfg(any(target_os = "macos", target_os = "windows"))]
                let stream = client.receive_encoded(
                    &peer_id,
                    &session_id,
                    kind,
                    hevc,
                    |frame| device.write(frame),
                    connected,
                );
                #[cfg(target_os = "linux")]
                let stream = client.receive(
                    &peer_id,
                    &session_id,
                    kind,
                    |frame| device.write(frame),
                    connected,
                );
                tokio::pin!(stream);
                tokio::select! {
                    result = &mut stream => return result.map_err(|error| error.to_string()),
                    started = ready => {
                        started.map_err(|_| "Input did not start")?;
                        if let Some(reply) = reply.take() {let _ = reply.send(Ok(()));}
                    }
                }
                // Keep the source alive until its previous default has been restored.
                #[cfg(target_os = "linux")]
                let _route = if kind == HardwareType::Microphone {
                    super::super::speaker::connect_microphone()
                } else {
                    None
                };
                stream.await.map_err(|error| error.to_string())
            };
            let outcome = tokio::select! {
                _ = scope.wait_closed() => Err("Window closed".into()),
                _ = canceled => Err("Input stopped".into()),
                result = transfer => result,
            };
            drop(device);
            slot.lock().unwrap().take();
            if let Some(reply) = reply {
                let _ = reply.send(outcome);
            }
        });
        result.await.map_err(|_| "Input stopped".to_string())?
    }

    #[tauri::command]
    pub fn native_input_stop(
        window: WebviewWindow,
        views: State<'_, NativeViews>,
        inputs: State<'_, Inputs>,
        kind: HardwareType,
    ) -> Result<(), String> {
        let scope = views.scope(window.label());
        let slot = inputs.slot(kind)?;
        if let Some(cancel) = slot
            .lock()
            .unwrap()
            .as_mut()
            .filter(|s| s.owner == scope.id())
            .and_then(|s| s.cancel.take())
        {
            let _ = cancel.send(());
        }
        Ok(())
    }
}
pub use desktop::*;

#[cfg(any(test, target_os = "linux", target_os = "windows"))]
pub(super) fn start_worker(
    run: impl FnOnce(std::sync::mpsc::SyncSender<()>) -> Result<(), String> + Send + 'static,
) -> Result<std::thread::JoinHandle<Result<(), String>>, String> {
    let (ready, result) = std::sync::mpsc::sync_channel(1);
    let worker = std::thread::Builder::new()
        .name("phone-input".into())
        .spawn(move || run(ready))
        .map_err(|e| e.to_string())?;
    if result.recv().is_err() {
        worker.join().map_err(|_| "Input worker failed")??;
        return Err("Input worker disconnected".into());
    }
    Ok(worker)
}

#[cfg(test)]
#[path = "../../../tests/unit/commands/native/input.rs"]
mod tests;
