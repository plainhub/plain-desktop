mod desktop {
    #[cfg(target_os = "linux")]
    use super::super::linux_hardware as platform;
    use super::super::views::NativeViews;
    #[cfg(target_os = "windows")]
    use super::super::windows_hardware as platform;
    use plain_rs::features::services::hardware_sharing::HardwareType;
    use plain_server::server::ContentServer;
    #[cfg(not(target_os = "macos"))]
    use platform::Device;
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
        fn plain_audio_in_use(device: u32, input: bool, selected: *mut bool) -> bool;
        fn plain_camera_bundled() -> bool;
        fn plain_camera_request(
            activate: bool,
            context: *mut c_void,
            notify: extern "C" fn(*mut c_void, u32, bool),
        );
        fn plain_input_open(video: bool) -> *mut c_void;
        fn plain_input_write(handle: *mut c_void, bytes: *const u8, length: usize) -> bool;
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
            let raw = unsafe { plain_input_open(kind == HardwareType::Camera) };
            if raw.is_null() {
                return Err("Could not open the system input device.".into());
            }
            Ok(Self(raw as usize))
        }
        fn write(&self, frame: &[u8]) -> Result<(), String> {
            if unsafe { plain_input_write(self.0 as *mut c_void, frame.as_ptr(), frame.len()) } {
                Ok(())
            } else {
                Err("System input rejected the frame".into())
            }
        }
    }

    struct Active {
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
        speaker: Driver,
        microphone: Driver,
        microphone_selected: bool,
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
        let driver = |name: &str, input: bool, active: bool, selected: &mut bool| {
            let installed = std::path::Path::new("/Library/Audio/Plug-Ins/HAL")
                .join(format!("PlainApp{name}.driver"))
                .is_dir();
            let device = unsafe { plain_audio_device(input) };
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
            let in_use = unsafe { plain_audio_in_use(device, input, selected) };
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
        let mut microphone_selected = false;
        Ok(InputStatus {
            routing: "settings",
            speaker: driver("Speaker", false, speaker.active(), &mut false),
            microphone: driver(
                "Microphone",
                true,
                inputs.microphone.lock().unwrap().is_some(),
                &mut microphone_selected,
            ),
            microphone_selected,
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
    pub async fn native_input_status() -> Result<InputStatus, String> {
        let (speaker, microphone, camera) = platform::capabilities();
        let driver = |available| {
            if available {
                Driver::Installed
            } else {
                Driver::Unavailable
            }
        };
        Ok(InputStatus {
            routing: platform::ROUTING,
            speaker: driver(speaker),
            microphone: driver(microphone),
            microphone_selected: false,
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
            let device = Device::open(kind)?;
            *current = Some(Active {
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
                let stream = client.receive(
                    &peer_id,
                    &session_id,
                    kind,
                    |bytes| {
                        #[cfg(target_os = "macos")]
                        {
                            device.write(bytes)
                        }
                        #[cfg(not(target_os = "macos"))]
                        {
                            device.write(if kind == HardwareType::Camera {
                                plain_libs::image::camera_rgb(bytes)?
                            } else {
                                bytes.to_vec()
                            })
                        }
                    },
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
