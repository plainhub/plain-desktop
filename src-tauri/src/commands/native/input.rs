#[cfg(target_os = "macos")]
mod macos {
    use super::super::views::NativeViews;
    use plain_rs::features::services::hardware_sharing::HardwareKind;
    use plain_server::server::ContentServer;
    use std::{
        ffi::c_void,
        sync::{Arc, Mutex},
    };
    use tauri::{State, WebviewWindow};
    use tokio::sync::oneshot;

    unsafe extern "C" {
        fn plain_camera_request_activation() -> bool;
        fn plain_input_open(video: bool) -> *mut c_void;
        fn plain_input_write(handle: *mut c_void, bytes: *const u8, length: usize) -> bool;
        fn plain_input_close(handle: *mut c_void);
    }

    struct Device(usize);
    impl Drop for Device {
        fn drop(&mut self) {
            unsafe { plain_input_close(self.0 as *mut c_void) }
        }
    }
    impl Device {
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
        fn slot(&self, kind: HardwareKind) -> Result<Arc<Mutex<Option<Active>>>, String> {
            match kind {
                HardwareKind::Microphone => Ok(self.microphone.clone()),
                HardwareKind::Camera => Ok(self.camera.clone()),
                HardwareKind::Speaker => Err("Expected a microphone or camera".into()),
            }
        }
    }

    #[tauri::command]
    pub async fn native_input_start(
        window: WebviewWindow,
        views: State<'_, NativeViews>,
        inputs: State<'_, Inputs>,
        core: State<'_, Arc<ContentServer>>,
        peer_id: String,
        session_id: String,
        kind: HardwareKind,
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
            let video = kind == HardwareKind::Camera;
            let raw = unsafe { plain_input_open(video) };
            if raw.is_null() {
                return Err(if video && unsafe { plain_camera_request_activation() } {
                    "Approve PlainApp Camera in System Settings, then connect again."
                } else if video {
                    "This build does not include the signed PlainApp Camera extension."
                } else {
                    "Install PlainApp Microphone on this Mac first."
                }
                .into());
            }
            *current = Some(Active {
                owner: scope.id().to_owned(),
                cancel: Some(cancel),
            });
            Device(raw as usize)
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
                    |bytes| device.write(bytes),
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
        kind: HardwareKind,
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
#[cfg(target_os = "macos")]
pub use macos::*;
#[cfg(not(target_os = "macos"))]
#[derive(Default)]
pub struct Inputs;
#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub fn native_input_start() -> Result<(), String> {
    Err("System input is unavailable".into())
}
#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub fn native_input_stop() {}
