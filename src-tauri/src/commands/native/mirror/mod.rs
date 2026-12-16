//! One reader per screen session. Only compressed video changes destination.
//! Control and audio retain the existing scoped socket and IPC protocol.
#[cfg(target_os = "macos")]
#[path = "macos.rs"]
mod platform;
#[cfg(target_os = "windows")]
#[path = "windows.rs"]
mod platform;
#[cfg(target_os = "linux")]
#[path = "linux.rs"]
mod platform;
mod stream;

use super::{sockets, views::NativeViews};
use plain_server::server::ContentServer;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    time::Instant,
};
use stream::{Action, Frame, Stream};
use tauri::{State, WebviewWindow, ipc::Channel};

#[derive(Clone, Copy, Deserialize)]
pub struct Rect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}
impl Rect {
    fn valid(self) -> bool {
        [self.x, self.y, self.width, self.height]
            .into_iter()
            .all(|v| v.is_finite() && (0.0..=1.0).contains(&v))
            && self.width > 0.0
            && self.height > 0.0
            && self.x + self.width <= 1.001
            && self.y + self.height <= 1.001
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Command {
    Start { config: Vec<u8> },
    Layout { rect: Option<Rect>, sequence: u32 },
    Playback { paused: bool, audio: bool },
    Stop,
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Signal {
    Ready { width: u32, height: u32 },
    Keyframe,
    Fallback,
}

#[derive(Default)]
pub(crate) struct Screens(Mutex<HashMap<String, (String, Arc<Slot>)>>);
impl Screens {
    pub fn register(&self, scope: &str, handle: &str) {
        self.0
            .lock()
            .unwrap()
            .insert(handle.to_owned(), (scope.to_owned(), Arc::default()));
    }
    pub fn slot(&self, handle: &str) -> Option<Arc<Slot>> {
        self.0
            .lock()
            .unwrap()
            .get(handle)
            .map(|(_, slot)| slot.clone())
    }
    pub fn close(&self, scope: &str, handle: &str) {
        let mut slots = self.0.lock().unwrap();
        if slots.get(handle).is_some_and(|(owner, _)| owner == scope)
            && let Some((_, slot)) = slots.remove(handle)
        {
            slot.close()
        }
    }
    pub fn close_owner(&self, scope: &str) {
        self.0.lock().unwrap().retain(|_, (owner, slot)| {
            if owner != scope {
                return true;
            }
            slot.close();
            false
        });
    }
}

#[derive(Default)]
pub(crate) struct Slot(Mutex<StateInner>);
#[derive(Default)]
struct StateInner {
    closed: bool,
    version: u32,
    player: Option<Player>,
}

impl Slot {
    pub fn active(&self) -> bool {
        self.0.lock().unwrap().player.is_some()
    }
    fn close(&self) {
        let mut state = self.0.lock().unwrap();
        state.closed = true;
        state.player = None;
    }

    pub fn route(&self, bytes: Vec<u8>) -> Option<Vec<u8>> {
        let mut state = self.0.lock().unwrap();
        if state.closed {
            return None;
        }
        let Some(player) = state.player.as_mut() else {
            return Some(bytes);
        };
        match bytes.first() {
            Some(1) => {
                if !player.paused {
                    player.push(bytes)
                }
                None
            }
            Some(2) if player.paused || !player.audio => None,
            _ => Some(bytes),
        }
    }

    fn update(
        &self,
        webview: tauri::webview::PlatformWebview,
        version: u32,
        command: Command,
        events: Option<Channel<Signal>>,
    ) -> Result<(), String> {
        let mut state = self.0.lock().unwrap();
        if state.closed || version < state.version {
            return Err("Expired screen surface".into());
        }
        match command {
            Command::Start { config } => {
                if version <= state.version || stream::parameters(&config).is_none() {
                    return Err("Invalid screen configuration".into());
                }
                state.version = version;
                state.player = None;
                let events = events.ok_or("Missing screen channel")?;
                let view = platform::View::open(webview).ok_or("Native display unavailable")?;
                state.player = Some(Player::start(view, config, events)?);
            }
            Command::Stop => {
                state.version = version;
                state.player = None;
            }
            _ if state.version != version => return Err("Unknown screen surface".into()),
            Command::Layout { rect, sequence } => {
                if let Some(player) = &mut state.player
                    && sequence > player.layout_sequence
                {
                    player.layout_sequence = sequence;
                    player.view.layout(rect.filter(|r| r.valid()))
                }
            }
            Command::Playback { paused, audio } => {
                if let Some(player) = &mut state.player {
                    if player.paused && !paused {
                        player.stream = Stream::default();
                        player.request_key();
                    }
                    player.paused = paused;
                    player.audio = audio;
                }
            }
        }
        Ok(())
    }
}

struct Player {
    view: Arc<platform::View>,
    stream: Stream,
    layout_sequence: u32,
    tx: mpsc::SyncSender<Frame>,
    stopped: Arc<AtomicBool>,
    events: Channel<Signal>,
    paused: bool,
    audio: bool,
}

impl Player {
    fn start(
        view: platform::View,
        config: Vec<u8>,
        events: Channel<Signal>,
    ) -> Result<Self, String> {
        let view = Arc::new(view);
        let stopped = Arc::new(AtomicBool::new(false));
        let (tx, rx) = mpsc::sync_channel::<Frame>(4);
        let player = Self {
            view: view.clone(),
            stream: Stream::default(),
            layout_sequence: 0,
            tx,
            stopped: stopped.clone(),
            events: events.clone(),
            paused: false,
            audio: false,
        };
        std::thread::Builder::new()
            .name("mirror-decode".into())
            .spawn(move || {
                let run = || -> Option<()> {
                    let mut decoder = platform::Decoder::open(&view, &config)?;
                    let mut size = None;
                    while let Ok(frame) = rx.recv() {
                        if stopped.load(Ordering::Acquire) {
                            break;
                        }
                        let Some((width, height)) = decoder.push(&frame)? else {
                            continue;
                        };
                        if width == 0 || height == 0 || width > 8192 || height > 8192 {
                            return None;
                        }
                        let (width, height) = if frame.turns() % 2 == 1 {
                            (height, width)
                        } else {
                            (width, height)
                        };
                        if size != Some((width, height)) {
                            size = Some((width, height));
                            events.send(Signal::Ready { width, height }).ok()?;
                        }
                    }
                    Some(())
                };
                if run().is_none() && !stopped.load(Ordering::Acquire) {
                    let _ = events.send(Signal::Fallback);
                }
            })
            .map_err(|e| e.to_string())?;
        Ok(player)
    }
    fn request_key(&mut self) {
        if matches!(self.stream.recover(Instant::now()), Action::RequestKey) {
            let _ = self.events.send(Signal::Keyframe);
        }
    }
    fn push(&mut self, bytes: Vec<u8>) {
        match self.stream.accept(bytes, Instant::now()) {
            Action::Decode(frame) => match self.tx.try_send(frame) {
                Ok(()) => {}
                Err(mpsc::TrySendError::Full(_)) => self.request_key(),
                Err(mpsc::TrySendError::Disconnected(_)) => {}
            },
            Action::RequestKey => {
                let _ = self.events.send(Signal::Keyframe);
            }
            Action::Unsupported => {
                self.paused = true;
                let _ = self.events.send(Signal::Fallback);
            }
            Action::Skip => {}
        }
    }
}

impl Drop for Player {
    fn drop(&mut self) {
        self.stopped.store(true, Ordering::Release);
        self.view.detach();
    }
}

#[tauri::command]
pub async fn native_mirror_surface(
    window: WebviewWindow,
    views: State<'_, NativeViews>,
    core: State<'_, Arc<ContentServer>>,
    scope: String,
    handle: String,
    version: u32,
    command: Command,
    events: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<(), String> {
    let _session = sockets::session(&window, &views, &core, &scope, &handle)?;
    let slot = views
        .screens
        .slot(&handle)
        .ok_or("Screen session required")?;
    let events = events.map(|id| id.channel_on(window.as_ref().clone()));
    let (tx, rx) = tokio::sync::oneshot::channel();
    window
        .with_webview(move |webview| {
            let _ = tx.send(slot.update(webview, version, command, events));
        })
        .map_err(|e| e.to_string())?;
    rx.await.map_err(|_| "Screen view closed".to_string())?
}

#[cfg(test)]
#[path = "../../../../tests/unit/commands/native/mirror/surfaces.rs"]
mod tests;
