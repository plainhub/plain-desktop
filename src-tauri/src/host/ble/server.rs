use plain_rs::infrastructure::protocols::ble;
use plain_server::native::management::NativeManagement;
use std::{
    collections::HashMap,
    future::Future,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
};
use tokio::{
    runtime::Handle,
    sync::{Notify, mpsc, oneshot},
    task::AbortHandle,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(super) enum Characteristic {
    Nearby,
    Http,
}

impl Characteristic {
    pub(super) fn from_channel(channel: ble::Channel) -> Self {
        match channel {
            ble::Channel::Nearby => Self::Nearby,
            ble::Channel::Http => Self::Http,
        }
    }

    pub(super) fn channel(self) -> ble::Channel {
        match self {
            Self::Nearby => ble::Channel::Nearby,
            Self::Http => ble::Channel::Http,
        }
    }

    pub(super) fn uuid(self) -> &'static str {
        match self {
            Self::Nearby => ble::NEARBY_CHAR_UUID,
            Self::Http => ble::HTTP_CHAR_UUID,
        }
    }
}

enum FragmentMessage {
    Request(u32, Vec<u8>),
    Notification(u32, Vec<u8>),
}

struct Subscriber {
    assembly: ble::Assembler,
    request_id: Option<u32>,
    messages: mpsc::Sender<FragmentMessage>,
    task: AbortHandle,
}

impl Drop for Subscriber {
    fn drop(&mut self) {
        self.task.abort();
    }
}

struct Session {
    address: String,
    outbound_target: Option<String>,
    decoder: ble::Decoder,
    incoming: mpsc::Sender<ble::StreamFrame>,
    outgoing: mpsc::Sender<Vec<u8>>,
    nearby_ready: bool,
    duplex: Option<ble::DuplexState>,
    pending: HashMap<u32, oneshot::Sender<Vec<u8>>>,
    task: AbortHandle,
}

type Sessions = Arc<Mutex<HashMap<u64, Session>>>;

struct Pending {
    sessions: Sessions,
    changes: Arc<Notify>,
    connection: u64,
    id: u32,
}

impl Drop for Pending {
    fn drop(&mut self) {
        let mut sessions = self.sessions.lock().unwrap();
        if let Some(session) = sessions.get_mut(&self.connection) {
            session.pending.remove(&self.id);
            if let Some(state) = session.duplex.as_mut() {
                state.cancel(self.id);
            }
        }
        self.changes.notify_one();
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        self.task.abort();
    }
}

pub(super) struct Server {
    core: NativeManagement,
    runtime: Handle,
    sessions: Sessions,
    next_session: AtomicU64,
    changes: Arc<Notify>,
    subscribers: Mutex<HashMap<(String, Characteristic), Subscriber>>,
}

impl Server {
    pub(super) fn new(core: NativeManagement) -> Self {
        Self {
            core,
            runtime: Handle::current(),
            sessions: Sessions::default(),
            next_session: AtomicU64::new(1),
            changes: Arc::new(Notify::new()),
            subscribers: Mutex::default(),
        }
    }

    pub(super) fn subscribe<F>(
        &self,
        address: String,
        characteristic: Characteristic,
        limit: usize,
        notify: impl Fn(Vec<u8>) -> F + Send + 'static,
    ) -> bool
    where
        F: Future<Output = Result<(), String>> + Send,
    {
        let limit = limit.min(512);
        if limit < ble::MIN_FRAME_LIMIT {
            return false;
        }
        let mut subscribers = self.subscribers.lock().unwrap();
        let key = (address, characteristic);
        if subscribers.len() >= 16 && !subscribers.contains_key(&key) {
            return false;
        }
        let core = self.core.clone();
        let remote = key.0.clone();
        let (messages, mut incoming) = mpsc::channel(2);
        let task = self.runtime.spawn(async move {
            while let Some(message) = incoming.recv().await {
                let (id, bytes) = match message {
                    FragmentMessage::Request(id, request) => {
                        match core
                            .ble_incoming(
                                remote.clone(),
                                characteristic.channel().name().into(),
                                request,
                            )
                            .await
                        {
                            Ok(result) => (id, result.response),
                            Err(error) => {
                                log::debug!("Incoming Bluetooth request failed: {error}");
                                continue;
                            }
                        }
                    }
                    FragmentMessage::Notification(id, message) => (id, message),
                };
                for sequence in 0.. {
                    let frame = match ble::frame(&bytes, id, sequence, limit) {
                        Ok(Some(frame)) => frame,
                        Ok(None) => break,
                        Err(error) => {
                            log::debug!("Encoding Bluetooth response failed: {error}");
                            break;
                        }
                    };
                    if let Err(error) = notify(frame).await {
                        log::debug!("Sending Bluetooth response failed: {error}");
                        break;
                    }
                }
            }
        });
        subscribers.insert(
            key,
            Subscriber {
                assembly: ble::Assembler::default(),
                request_id: None,
                messages,
                task: task.abort_handle(),
            },
        );
        true
    }

    pub(super) fn write(
        &self,
        address: &str,
        characteristic: Characteristic,
        frame: &[u8],
    ) -> bool {
        let mut subscribers = self.subscribers.lock().unwrap();
        let Some(subscriber) = subscribers.get_mut(&(address.to_owned(), characteristic)) else {
            return false;
        };
        let message = subscriber.assembly.push(frame);
        let info = subscriber.assembly.info();
        let Ok(message) = message else {
            return false;
        };
        if let Some(message) = message {
            let id = info as u32;
            if subscriber
                .messages
                .try_send(FragmentMessage::Request(id, message))
                .is_err()
            {
                return false;
            }
            subscriber.request_id = Some(id);
        }
        true
    }

    pub(super) fn unsubscribe(&self, address: &str, characteristic: Characteristic) {
        self.subscribers
            .lock()
            .unwrap()
            .remove(&(address.to_owned(), characteristic));
    }

    pub(super) fn attach(&self, address: String, outgoing: mpsc::Sender<Vec<u8>>) -> Option<u64> {
        self.attach_stream(address, outgoing, None, ble::Decoder::default())
            .ok()
    }

    pub(super) fn attach_outbound(
        &self,
        address: String,
        peer: String,
        outgoing: mpsc::Sender<Vec<u8>>,
        decoder: ble::Decoder,
    ) -> Result<u64, String> {
        self.attach_stream(address, outgoing, Some(peer), decoder)
    }

    fn attach_stream(
        &self,
        address: String,
        outgoing: mpsc::Sender<Vec<u8>>,
        outbound_target: Option<String>,
        decoder: ble::Decoder,
    ) -> Result<u64, String> {
        let mut sessions = self.sessions.lock().unwrap();
        if outbound_target.is_some() {
            if sessions
                .values()
                .any(|session| session.outbound_target.is_some())
            {
                return Err("A Bluetooth central connection is active".into());
            }
        } else {
            if sessions.values().any(|session| {
                session.outbound_target.is_none()
                    && session.address == address
                    && session
                        .duplex
                        .as_ref()
                        .is_some_and(|state| state.verified_peer().is_some())
            }) {
                return Err("An authenticated Bluetooth stream is active".into());
            }
            sessions.retain(|_, session| {
                session.outbound_target.is_some() || session.address != address
            });
        }
        if sessions.len() >= 16 {
            return Err("Bluetooth stream capacity exceeded".into());
        }

        let generation = self
            .next_session
            .try_update(Ordering::Relaxed, Ordering::Relaxed, |value| {
                value.checked_add(1)
            })
            .map_err(|_| "Bluetooth stream IDs exhausted")?;
        let duplex = outbound_target
            .as_deref()
            .map(|peer| {
                let mut state = ble::DuplexState::default();
                state.expect_peer(peer).map_err(|error| error.to_string())?;
                Ok::<_, String>(state)
            })
            .transpose()?;
        let core = self.core.clone();
        let remote = address.clone();
        let registry = self.sessions.clone();
        let changes = self.changes.clone();
        let (incoming, mut messages) = mpsc::channel::<ble::StreamFrame>(16);
        let task = self.runtime.spawn(async move {
            while let Some(frame) = messages.recv().await {
                let (channel, bytes, exchange) = match frame {
                    ble::StreamFrame::Legacy(channel, bytes) => (channel, bytes, None),
                    ble::StreamFrame::Duplex(frame) => {
                        (ble::Channel::Http, frame.payload, Some(frame.id))
                    }
                };
                let result = core
                    .ble_incoming(remote.clone(), channel.name().into(), bytes)
                    .await;
                let result = match result {
                    Ok(result) => result,
                    Err(error) => {
                        log::debug!("Incoming Bluetooth request failed: {error}");
                        if exchange.is_some() {
                            registry.lock().unwrap().remove(&generation);
                            changes.notify_one();
                            break;
                        }
                        continue;
                    }
                };
                let writer = registry
                    .lock()
                    .unwrap()
                    .get(&generation)
                    .map(|session| session.outgoing.clone());
                let Some(writer) = writer else { break };
                let Ok(permit) = writer.reserve_owned().await else {
                    registry.lock().unwrap().remove(&generation);
                    changes.notify_one();
                    break;
                };
                let mut sessions = registry.lock().unwrap();
                let Some(session) = sessions.get_mut(&generation) else {
                    break;
                };
                let encoded = if let Some(id) = exchange {
                    let state = session.duplex.as_mut().expect("Duplex request accepted");
                    if let Some(peer) = result.authenticated_peer_id.as_deref() {
                        if let Err(error) = state.bind_peer(peer) {
                            log::debug!("Bluetooth session association failed: {error}");
                            sessions.remove(&generation);
                            changes.notify_one();
                            break;
                        }
                    }
                    state.reply(id, &result.response)
                } else {
                    ble::encode(channel, &result.response)
                };
                let Ok(encoded) = encoded else {
                    sessions.remove(&generation);
                    changes.notify_one();
                    break;
                };
                permit.send(encoded);
                changes.notify_one();
            }
        });
        sessions.insert(
            generation,
            Session {
                address,
                outbound_target,
                decoder,
                incoming,
                outgoing,
                nearby_ready: false,
                duplex,
                pending: HashMap::new(),
                task: task.abort_handle(),
            },
        );
        self.changes.notify_one();
        Ok(generation)
    }

    pub(super) fn push(&self, generation: u64, bytes: &[u8]) -> bool {
        let mut sessions = self.sessions.lock().unwrap();
        let Some(session) = sessions.get_mut(&generation) else {
            return false;
        };
        let messages = match session.decoder.push(bytes) {
            Ok(messages) => messages,
            Err(error) => {
                log::debug!("Reading Bluetooth message failed: {error}");
                sessions.remove(&generation);
                self.changes.notify_one();
                return false;
            }
        };
        for message in messages {
            let message = match message {
                ble::StreamFrame::Legacy(channel, payload) => {
                    if channel == ble::Channel::Http && session.duplex.is_some() {
                        sessions.remove(&generation);
                        self.changes.notify_one();
                        return false;
                    }
                    session.nearby_ready |= channel == ble::Channel::Nearby;
                    ble::StreamFrame::Legacy(channel, payload)
                }
                ble::StreamFrame::Duplex(frame) => {
                    // An accepted stream upgrades only upon an explicit duplex request.
                    if frame.direction == ble::DuplexDirection::Response && session.duplex.is_none()
                    {
                        continue;
                    }
                    let state = session.duplex.get_or_insert_with(Default::default);
                    if !state.accept(&frame) {
                        continue;
                    }
                    if frame.direction == ble::DuplexDirection::Response {
                        if let Some(waiter) = session.pending.remove(&frame.id) {
                            let _ = waiter.send(frame.payload);
                        }
                        self.changes.notify_one();
                        continue;
                    }
                    ble::StreamFrame::Duplex(frame)
                }
            };
            if session.incoming.try_send(message).is_err() {
                sessions.remove(&generation);
                self.changes.notify_one();
                return false;
            }
        }
        true
    }

    pub(super) fn connection(&self, peer: &str) -> Option<u64> {
        let sessions = self.sessions.lock().unwrap();
        sessions
            .iter()
            .filter_map(|(id, session)| {
                (session.duplex.as_ref()?.verified_peer() == Some(peer)).then_some(*id)
            })
            .min()
            .or_else(|| {
                sessions.iter().find_map(|(id, session)| {
                    (session.outbound_target.as_deref() == Some(peer)).then_some(*id)
                })
            })
    }

    pub(super) fn confirm(&self, generation: u64, peer: &str) -> Result<(), String> {
        let mut sessions = self.sessions.lock().unwrap();
        let session = sessions
            .get_mut(&generation)
            .ok_or("Bluetooth stream replaced")?;
        let state = session
            .duplex
            .as_mut()
            .ok_or("Bluetooth stream is not duplex")?;
        if session.outbound_target.as_deref() != Some(peer) && state.verified_peer() != Some(peer) {
            return Err("Bluetooth stream peer mismatch".into());
        }
        state.bind_peer(peer).map_err(|error| error.to_string())?;
        self.changes.notify_one();
        Ok(())
    }

    pub(super) async fn exchange(
        &self,
        generation: u64,
        peer: &str,
        payload: &[u8],
        require_verified: bool,
    ) -> Result<Vec<u8>, String> {
        let writer = self
            .sessions
            .lock()
            .unwrap()
            .get(&generation)
            .ok_or("Bluetooth stream replaced")?
            .outgoing
            .clone();
        let permit = writer
            .reserve_owned()
            .await
            .map_err(|_| "Bluetooth stream writer unavailable")?;
        let (id, response) = {
            let mut sessions = self.sessions.lock().unwrap();
            let session = sessions
                .get_mut(&generation)
                .ok_or("Bluetooth stream replaced")?;
            let state = session
                .duplex
                .as_mut()
                .ok_or("Bluetooth stream is not duplex")?;
            if state.verified_peer() != Some(peer)
                && (require_verified || session.outbound_target.as_deref() != Some(peer))
            {
                return Err("Bluetooth stream peer mismatch".into());
            }
            // IDs and enqueues share one lock, including when several callers reserve capacity.
            let (id, encoded) = state.request(payload).map_err(|error| error.to_string())?;
            let (sender, receiver) = oneshot::channel();
            session.pending.insert(id, sender);
            permit.send(encoded);
            (id, receiver)
        };
        let _pending = Pending {
            sessions: self.sessions.clone(),
            changes: self.changes.clone(),
            connection: generation,
            id,
        };
        response
            .await
            .map_err(|_| "Bluetooth device disconnected".into())
    }

    pub(super) async fn retire_outbound(&self) {
        loop {
            {
                let mut sessions = self.sessions.lock().unwrap();
                let Some((id, session)) = sessions
                    .iter()
                    .find(|(_, session)| session.outbound_target.is_some())
                else {
                    return;
                };
                if session.duplex.as_ref().is_none_or(|state| state.is_idle()) {
                    let id = *id;
                    sessions.remove(&id);
                    return;
                }
            }
            self.changes.notified().await;
        }
    }

    pub(super) fn pairing_notification(&self, address: &str, body: &str) -> Result<bool, String> {
        let message =
            ble::nearby_message(&[], body.as_bytes()).map_err(|error| error.to_string())?;
        let sessions = self.sessions.lock().unwrap();
        if let Some(session) = sessions.values().find(|session| {
            session.outbound_target.is_none() && session.address == address && session.nearby_ready
        }) {
            let encoded =
                ble::encode(ble::Channel::Nearby, &message).map_err(|error| error.to_string())?;
            return Ok(session.outgoing.try_send(encoded).is_ok());
        }
        drop(sessions);
        let subscribers = self.subscribers.lock().unwrap();
        Ok(subscribers
            .get(&(address.to_owned(), Characteristic::Nearby))
            .is_some_and(|subscriber| {
                subscriber.request_id.is_some_and(|id| {
                    subscriber
                        .messages
                        .try_send(FragmentMessage::Notification(id, message))
                        .is_ok()
                })
            }))
    }

    pub(super) fn detach(&self, generation: u64) {
        self.sessions.lock().unwrap().remove(&generation);
        self.changes.notify_one();
    }

    pub(super) fn clear(&self) {
        self.sessions.lock().unwrap().clear();
        self.changes.notify_one();
        self.subscribers.lock().unwrap().clear();
    }
}

#[cfg(test)]
#[path = "../../../tests/unit/host/ble/server.rs"]
mod tests;
