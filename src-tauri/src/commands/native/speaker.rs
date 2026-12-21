use super::views::NativeViews;
use plain_server::server::ContentServer;
#[cfg(target_os = "macos")]
use std::ffi::{CStr, c_char, c_void};
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, State, WebviewWindow};
use tokio::sync::{mpsc, oneshot, watch};
#[cfg(any(target_os = "macos", target_os = "linux", test))]
mod routing;
#[cfg(target_os = "linux")]
pub(super) use routing::{SINK_NAME, SOURCE_NAME, connect_microphone};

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
    #[cfg(target_os = "windows")]
    source: Arc<Mutex<Option<String>>>,
    owner: String,
    cancel: watch::Sender<bool>,
}

pub(super) struct CaptureContext {
    #[cfg(target_os = "windows")]
    pub(super) source: Arc<Mutex<Option<String>>>,
    samples: mpsc::Sender<Vec<u8>>,
    ready: Mutex<Option<oneshot::Sender<()>>>,
    closed: Mutex<Option<oneshot::Sender<String>>>,
}

#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn plain_speaker_macos_state() -> u8;
    fn plain_speaker_capture_start(
        context: *mut c_void,
        samples: unsafe extern "C" fn(*const c_void, *const i16, usize, f32),
        ready: unsafe extern "C" fn(*const c_void),
        close: unsafe extern "C" fn(*const c_void, *const c_char),
        release: unsafe extern "C" fn(*mut c_void),
    ) -> *mut c_void;
    fn plain_speaker_capture_stop(handle: *mut c_void);
}

#[cfg(target_os = "macos")]
unsafe extern "C" fn samples(context: *const c_void, data: *const i16, count: usize, gain: f32) {
    if !(1..=PACKET_FRAMES).contains(&count) || data.is_null() {
        return;
    }
    let context = unsafe { &*context.cast::<CaptureContext>() };
    let bytes = unsafe {
        std::slice::from_raw_parts(data.cast::<u8>(), count * CHANNELS * size_of::<i16>())
    };
    context.deliver(bytes, gain);
}

#[cfg(target_os = "macos")]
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

#[cfg(target_os = "macos")]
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

#[cfg(target_os = "macos")]
unsafe extern "C" fn release(context: *mut c_void) {
    drop(unsafe { Box::from_raw(context.cast::<CaptureContext>()) });
}

#[cfg(target_os = "macos")]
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
    #[cfg(target_os = "windows")]
    source: Option<String>,
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub async fn native_speaker_status() -> Result<SpeakerOutputStatus, String> {
    let state = tokio::task::spawn_blocking(|| {
        #[cfg(test)]
        tests::record_probe_thread();
        unsafe { plain_speaker_macos_state() }
    })
    .await
    .map_err(|error| error.to_string())?;
    if state & 1 == 0 {
        return Err("UNSUPPORTED".into());
    }
    Ok(SpeakerOutputStatus {
        available: state & 2 != 0,
        selected: state & 4 != 0,
    })
}

impl CaptureContext {
    pub(super) fn deliver(&self, bytes: &[u8], gain: f32) {
        for packet in bytes.chunks(PACKET_FRAMES * CHANNELS * size_of::<i16>()) {
            if let Ok(permit) = self.samples.try_reserve() {
                let mut pcm = packet.to_vec();
                if gain != 1.0 {
                    let gain = gain.clamp(0.0, 1.0);
                    for sample in pcm.chunks_exact_mut(2) {
                        let value = i16::from_le_bytes([sample[0], sample[1]]);
                        sample
                            .copy_from_slice(&((value as f32 * gain).round() as i16).to_le_bytes());
                    }
                }
                permit.send(pcm);
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    pub(super) fn ready(&self) {
        if let Some(ready) = self.ready.lock().unwrap().take() {
            let _ = ready.send(());
        }
    }
    #[cfg(not(target_os = "macos"))]
    pub(super) fn stopped(&self) -> bool {
        self.samples.is_closed()
    }
}
#[cfg(target_os = "linux")]
use super::linux_hardware as audio;
#[cfg(target_os = "windows")]
use super::windows_hardware as audio;
#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub fn native_speaker_status(
    state: State<'_, SpeakerState>,
) -> Result<SpeakerOutputStatus, String> {
    let active = state.active();
    Ok(SpeakerOutputStatus {
        available: active || audio::available(),
        selected: active && audio::selected(),
        #[cfg(target_os = "windows")]
        source: state
            .0
            .lock()
            .unwrap()
            .as_ref()
            .and_then(|a| a.source.lock().unwrap().clone()),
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
    #[cfg(not(target_os = "macos"))]
    let _ = app;
    let speaker = core.native_hardware()?;
    let scope = views.scope(window.label());
    let state = state.inner().clone();
    #[cfg(target_os = "windows")]
    let source = Arc::default();
    let (cancel, mut canceled) = watch::channel(false);
    {
        let mut current = state.0.lock().unwrap();
        if current.is_some() {
            return Err("Another window is already sharing audio".into());
        }
        *current = Some(Active {
            #[cfg(target_os = "windows")]
            source: Arc::clone(&source),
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
            #[cfg(target_os = "windows")]
            source,
            samples,
            ready: Mutex::new(Some(ready)),
            closed: Mutex::new(Some(closed)),
        };
        #[cfg(target_os = "macos")]
        let mut handle = None;
        let outcome = async {
            #[cfg(target_os = "macos")]
            {
                handle = start_capture(&app, context)?.await.map_err(|_| "Audio capture unavailable")?;
                if handle.is_none() { return Err("Sharing system audio requires macOS 14.2 or later".into()); }
            }
            #[cfg(not(target_os = "macos"))]
            {
                let context = Arc::new(context);
                std::thread::Builder::new().name("phone-speaker".into()).spawn(move || {
                    if let Err(error) = audio::capture(&context) {
                        if let Some(closed) = context.closed.lock().unwrap().take() {
                            let _ = closed.send(error);
                        }
                    }
                }).map_err(|e| e.to_string())?;
            }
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
                // Only change playback once the remote device has accepted the stream.
                #[cfg(any(target_os = "macos", target_os = "linux"))]
                let _route = routing::connect();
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
        #[cfg(target_os = "macos")]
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

#[cfg(test)]
#[path = "../../../tests/unit/commands/native/speaker.rs"]
mod tests;
