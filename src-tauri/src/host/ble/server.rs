use plain_rs::infrastructure::protocols::ble;
use plain_server::native::management::NativeManagement;
use std::{collections::HashMap, future::Future, sync::Mutex};
use tokio::{runtime::Handle, sync::mpsc, task::AbortHandle};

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
    decoder: ble::Decoder,
    incoming: mpsc::Sender<(ble::Channel, Vec<u8>)>,
    outgoing: mpsc::Sender<Vec<u8>>,
    nearby_ready: bool,
    task: AbortHandle,
}

impl Drop for Session {
    fn drop(&mut self) {
        self.task.abort();
    }
}

pub(super) struct Server {
    core: NativeManagement,
    runtime: Handle,
    sessions: Mutex<HashMap<String, Session>>,
    subscribers: Mutex<HashMap<(String, Characteristic), Subscriber>>,
}

impl Server {
    pub(super) fn new(core: NativeManagement) -> Self {
        Self {
            core,
            runtime: Handle::current(),
            sessions: Mutex::default(),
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
                            Ok(response) => (id, response),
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

    pub(super) fn attach(&self, address: String, outgoing: mpsc::Sender<Vec<u8>>) -> bool {
        let mut sessions = self.sessions.lock().unwrap();
        if sessions.len() >= 16 && !sessions.contains_key(&address) {
            return false;
        }
        let core = self.core.clone();
        let remote = address.clone();
        let (incoming, mut messages) = mpsc::channel::<(ble::Channel, Vec<u8>)>(2);
        let writer = outgoing.clone();
        let task = self.runtime.spawn(async move {
            while let Some((channel, bytes)) = messages.recv().await {
                let Ok(response) = core
                    .ble_incoming(remote.clone(), channel.name().into(), bytes)
                    .await
                else {
                    continue;
                };
                let Ok(encoded) = ble::encode(channel, &response) else {
                    continue;
                };
                if writer.send(encoded).await.is_err() {
                    break;
                }
            }
        });
        sessions.insert(
            address,
            Session {
                decoder: ble::Decoder::default(),
                incoming,
                outgoing,
                nearby_ready: false,
                task: task.abort_handle(),
            },
        );
        true
    }

    #[cfg(any(target_os = "macos", test))]
    pub(super) fn push(&self, address: &str, bytes: &[u8]) -> bool {
        self.push_from(address, None, bytes)
    }

    pub(super) fn push_from(
        &self,
        address: &str,
        source: Option<&mpsc::Sender<Vec<u8>>>,
        bytes: &[u8],
    ) -> bool {
        let mut sessions = self.sessions.lock().unwrap();
        let parsed = {
            let Some(session) = sessions.get_mut(address) else {
                return false;
            };
            if source.is_some_and(|sender| !session.outgoing.same_channel(sender)) {
                return false;
            }
            match session.decoder.push(bytes) {
                Ok(messages) => Ok(messages),
                Err(error) => {
                    log::debug!("Reading Bluetooth message failed: {error}");
                    Err(())
                }
            }
        };
        let messages = match parsed {
            Ok(messages) => messages,
            Err(()) => {
                sessions.remove(address);
                return false;
            }
        };
        let mut failed = false;
        if let Some(session) = sessions.get_mut(address) {
            for message in messages {
                let nearby = message.0 == ble::Channel::Nearby;
                if session.incoming.try_send(message).is_err() {
                    failed = true;
                    break;
                }
                session.nearby_ready |= nearby;
            }
        }
        if failed {
            sessions.remove(address);
            return false;
        }
        true
    }

    pub(super) fn pairing_notification(&self, address: &str, body: &str) -> Result<bool, String> {
        let message =
            ble::nearby_message(&[], body.as_bytes()).map_err(|error| error.to_string())?;
        let sessions = self.sessions.lock().unwrap();
        if let Some(session) = sessions.get(address).filter(|session| session.nearby_ready) {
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

    #[cfg(any(target_os = "macos", test))]
    pub(super) fn detach(&self, address: &str) {
        self.sessions.lock().unwrap().remove(address);
    }

    #[cfg(any(target_os = "linux", test))]
    pub(super) fn detach_from(&self, address: &str, source: &mpsc::Sender<Vec<u8>>) {
        let mut sessions = self.sessions.lock().unwrap();
        if sessions
            .get(address)
            .is_some_and(|session| session.outgoing.same_channel(source))
        {
            sessions.remove(address);
        }
    }

    pub(super) fn clear(&self) {
        self.sessions.lock().unwrap().clear();
        self.subscribers.lock().unwrap().clear();
    }
}

#[cfg(test)]
#[path = "../../../tests/unit/host/ble/server.rs"]
mod tests;
