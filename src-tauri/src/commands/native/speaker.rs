#[cfg(target_os = "macos")]
mod macos {
    use super::super::views::NativeViews;
    use plain_server::server::ContentServer;
    use std::{
        ffi::{CStr, c_char, c_void},
        sync::{Arc, Mutex},
        time::Duration,
    };
    use tauri::{AppHandle, State, WebviewWindow};
    use tokio::sync::{mpsc, oneshot, watch};

    const CHANNELS: usize = 2;
    const PACKET_FRAMES: usize = 960;

    // The capture callback may emit up to 18 packets in a single 16,384-frame period.
    const CAPTURE_QUEUE_PACKETS: usize = 36;

    #[derive(Clone, Default)]
    pub struct SpeakerState(Arc<Mutex<Option<Active>>>);

    impl SpeakerState {
        pub(crate) fn active(&self) -> bool {
            self.0.lock().unwrap().is_some()
        }
    }

    struct Active {
        owner: String,
        cancel: watch::Sender<bool>,
    }

    struct CaptureContext {
        samples: mpsc::Sender<Vec<u8>>,
        ready: Mutex<Option<oneshot::Sender<()>>>,
        closed: Mutex<Option<oneshot::Sender<String>>>,
    }

    unsafe extern "C" {
        fn plain_speaker_macos_state() -> u8;
        fn plain_speaker_capture_start(
            context: *mut c_void,
            samples: unsafe extern "C" fn(*const c_void, *const i16, usize),
            ready: unsafe extern "C" fn(*const c_void),
            close: unsafe extern "C" fn(*const c_void, *const c_char),
            release: unsafe extern "C" fn(*mut c_void),
        ) -> *mut c_void;
        fn plain_speaker_capture_stop(handle: *mut c_void);
    }

    unsafe extern "C" fn samples(context: *const c_void, data: *const i16, count: usize) {
        if !(1..=PACKET_FRAMES).contains(&count) || data.is_null() {
            return;
        }
        let context = unsafe { &*context.cast::<CaptureContext>() };
        if let Ok(permit) = context.samples.try_reserve() {
            let values = unsafe { std::slice::from_raw_parts(data, count * CHANNELS) };
            permit.send(
                values
                    .iter()
                    .flat_map(|sample| sample.to_le_bytes())
                    .collect(),
            );
        }
    }

    unsafe extern "C" fn ready(context: *const c_void) {
        if let Some(ready) = unsafe { &*context.cast::<CaptureContext>() }
            .ready
            .lock()
            .unwrap()
            .take()
        {
            let _ = ready.send(());
        }
    }

    unsafe extern "C" fn closed(context: *const c_void, message: *const c_char) {
        if let Some(closed) = unsafe { &*context.cast::<CaptureContext>() }
            .closed
            .lock()
            .unwrap()
            .take()
        {
            let _ = closed.send(
                unsafe { CStr::from_ptr(message) }
                    .to_string_lossy()
                    .into_owned(),
            );
        }
    }

    unsafe extern "C" fn release(context: *mut c_void) {
        drop(unsafe { Box::from_raw(context.cast::<CaptureContext>()) });
    }

    fn start_capture(
        app: &AppHandle,
        context: CaptureContext,
    ) -> Result<oneshot::Receiver<Option<usize>>, String> {
        let (result, reply) = oneshot::channel();
        app.run_on_main_thread(move || {
            let raw = unsafe {
                plain_speaker_capture_start(
                    Box::into_raw(Box::new(context)).cast(),
                    samples,
                    ready,
                    closed,
                    release,
                )
            };
            if let Err(Some(handle)) = result.send((!raw.is_null()).then_some(raw as usize)) {
                unsafe { plain_speaker_capture_stop(handle as *mut c_void) };
            }
        })
        .map_err(|error| error.to_string())?;
        Ok(reply)
    }

    #[derive(serde::Serialize)]
    pub struct SpeakerOutputStatus {
        available: bool,
        selected: bool,
    }

    #[tauri::command]
    pub fn native_speaker_status() -> Result<SpeakerOutputStatus, String> {
        let state = unsafe { plain_speaker_macos_state() };
        if state & 1 == 0 {
            return Err("UNSUPPORTED".into());
        }
        Ok(SpeakerOutputStatus {
            available: state & 2 != 0,
            selected: state & 4 != 0,
        })
    }

    #[tauri::command]
    pub async fn native_speaker_start(
        app: AppHandle,
        window: WebviewWindow,
        views: State<'_, NativeViews>,
        state: State<'_, SpeakerState>,
        core: State<'_, Arc<ContentServer>>,
        peer_id: String,
        session_id: String,
    ) -> Result<(), String> {
        let speaker = core.native_hardware()?;
        let scope = views.scope(window.label());
        let state = state.inner().clone();
        let (cancel, mut canceled) = watch::channel(false);
        {
            let mut current = state.0.lock().unwrap();
            if current.is_some() {
                return Err("Another window is already sharing audio".into());
            }
            *current = Some(Active {
                owner: scope.id().to_owned(),
                cancel,
            });
        }
        let (reply, result) = oneshot::channel();
        tokio::spawn(async move {
            let mut reply = Some(reply);
            let (samples, mut pcm) = mpsc::channel(CAPTURE_QUEUE_PACKETS);
            let (ready, mut capture_ready) = oneshot::channel();
            let (closed, mut capture_closed) = oneshot::channel();
            let context = CaptureContext {
                samples,
                ready: Mutex::new(Some(ready)),
                closed: Mutex::new(Some(closed)),
            };
            let mut handle = None;
            let outcome = async {
                handle = start_capture(&app, context)?.await.map_err(|_| "Audio capture unavailable")?;
                if handle.is_none() { return Err("Sharing system audio requires macOS 14.2 or later".into()); }
                let run = async {
                    tokio::time::timeout(Duration::from_secs(48), &mut capture_ready)
                        .await.map_err(|_| "Speaker audio setup timed out")?
                        .map_err(|_| "Speaker audio unavailable")?;
                    while pcm.try_recv().is_ok() {}
                    let (connected, active) = oneshot::channel();
                    let transfer = speaker.stream(&peer_id, &session_id, pcm, connected);
                    tokio::pin!(transfer);
                    tokio::select! {
                        result = &mut transfer => return result.map_err(|error| format!("Could not connect to the speaker: {error}")),
                        active = active => {
                            active.map_err(|_| "Speaker did not connect")?;
                            if let Some(reply) = reply.take() { let _ = reply.send(Ok(())); }
                        }
                    }
                    transfer.await.map_err(|error| error.to_string())
                };
                tokio::select! {
                    biased;
                    _ = scope.wait_closed() => Err("Speaker stopped".into()),
                    _ = canceled.wait_for(|stop| *stop) => Err("Speaker stopped".into()),
                    error = &mut capture_closed => Err(error.unwrap_or_else(|_| "Audio capture stopped".into())),
                    result = run => result,
                }
            }.await;
            if let Some(handle) = handle {
                let (done, stopped) = oneshot::channel();
                let _ = app.run_on_main_thread(move || {
                    unsafe { plain_speaker_capture_stop(handle as *mut c_void) };
                    let _ = done.send(());
                });
                let _ = stopped.await;
            }
            state.0.lock().unwrap().take();
            if let Some(reply) = reply {
                let _ = reply.send(outcome);
            }
        });
        result.await.map_err(|_| "Speaker stopped".to_string())?
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn capture_queue_retains_consecutive_full_periods_without_a_consumer() {
            let (tx, mut rx) = mpsc::channel(CAPTURE_QUEUE_PACKETS);
            let context = CaptureContext {
                samples: tx,
                ready: Mutex::new(None),
                closed: Mutex::new(None),
            };
            for (i, chunk) in [1i16, 2].into_iter().enumerate() {
                for frames in [PACKET_FRAMES; 17].into_iter().chain([64]) {
                    let mut packet = [chunk; PACKET_FRAMES * CHANNELS];
                    for frame in packet.chunks_exact_mut(CHANNELS) {
                        frame[1] = -chunk;
                    }
                    unsafe {
                        samples(
                            (&context as *const CaptureContext).cast(),
                            packet.as_ptr(),
                            frames,
                        )
                    };
                }
                assert_eq!(rx.len(), (i + 1) * 18);
            }
            for expected in [1i16, 2] {
                for frames in [PACKET_FRAMES; 17].into_iter().chain([64]) {
                    let packet = rx.try_recv().unwrap();
                    assert_eq!(packet.len(), frames * CHANNELS * size_of::<i16>());
                    let [l0, l1] = expected.to_le_bytes();
                    let [r0, r1] = (-expected).to_le_bytes();
                    assert!(packet.chunks_exact(4).all(|v| v == [l0, l1, r0, r1]));
                }
            }
        }
    }

    #[tauri::command]
    pub fn native_speaker_stop(
        window: WebviewWindow,
        views: State<'_, NativeViews>,
        state: State<'_, SpeakerState>,
    ) {
        let scope = views.scope(window.label());
        if let Some(active) = state
            .0
            .lock()
            .unwrap()
            .as_ref()
            .filter(|active| active.owner == scope.id())
        {
            active.cancel.send_replace(true);
        }
    }
}

#[cfg(target_os = "macos")]
pub use macos::*;

#[cfg(not(target_os = "macos"))]
#[derive(Default)]
pub struct SpeakerState;

#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub fn native_speaker_start() -> Result<(), String> {
    Err("Sharing Mac system audio is not available on this platform".into())
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub fn native_speaker_stop() {}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub fn native_speaker_status() -> Result<(), String> {
    Err("UNSUPPORTED".into())
}
