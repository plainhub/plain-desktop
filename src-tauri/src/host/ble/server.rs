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
    pub(super) fn from_uuid(uuid: &str) -> Option<Self> {
        if uuid.eq_ignore_ascii_case(ble::NEARBY_CHAR_UUID) {
            Some(Self::Nearby)
        } else if uuid.eq_ignore_ascii_case(ble::HTTP_CHAR_UUID) {
            Some(Self::Http)
        } else {
            None
        }
    }

    pub(super) fn uuid(self) -> &'static str {
        match self {
            Self::Nearby => ble::NEARBY_CHAR_UUID,
            Self::Http => ble::HTTP_CHAR_UUID,
        }
    }
}

enum Message {
    Request(u32, Vec<u8>),
    Notification(u32, Vec<u8>),
}

struct Subscriber {
    assembly: ble::Assembler,
    request_id: Option<u32>,
    messages: mpsc::Sender<Message>,
    task: AbortHandle,
}

impl Drop for Subscriber {
    fn drop(&mut self) {
        self.task.abort();
    }
}

pub(super) struct Server {
    core: NativeManagement,
    runtime: Handle,
    subscribers: Mutex<HashMap<(String, Characteristic), Subscriber>>,
}

impl Server {
    pub(super) fn new(core: NativeManagement) -> Self {
        Self {
            core,
            runtime: Handle::current(),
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
        if limit <= ble::HEADER {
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
                    Message::Request(id, request) => {
                        match core
                            .ble_incoming(remote.clone(), characteristic.uuid().into(), request)
                            .await
                        {
                            Ok(response) => (id, response),
                            Err(error) => {
                                log::debug!("Incoming Bluetooth request failed: {error}");
                                continue;
                            }
                        }
                    }
                    Message::Notification(id, message) => (id, message),
                };
                for sequence in 0.. {
                    let frame = match ble::frame(&bytes, id, true, sequence, limit) {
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
        if info >> 32 != 0 {
            subscriber.assembly = ble::Assembler::default();
            return false;
        }
        if let Some(message) = message {
            let id = info as u32;
            if subscriber
                .messages
                .try_send(Message::Request(id, message))
                .is_err()
            {
                return false;
            }
            subscriber.request_id = Some(id);
        }
        true
    }

    pub(super) fn pairing_notification(&self, address: &str, body: &str) -> Result<bool, String> {
        let message = ble::message(&[], body.as_bytes()).map_err(|error| error.to_string())?;
        let subscribers = self.subscribers.lock().unwrap();
        Ok(subscribers
            .get(&(address.to_owned(), Characteristic::Nearby))
            .is_some_and(|subscriber| {
                subscriber.request_id.is_some_and(|id| {
                    subscriber
                        .messages
                        .try_send(Message::Notification(id, message))
                        .is_ok()
                })
            }))
    }

    pub(super) fn unsubscribe(&self, address: &str, characteristic: Characteristic) {
        self.subscribers
            .lock()
            .unwrap()
            .remove(&(address.to_owned(), characteristic));
    }

    pub(super) fn clear(&self) {
        self.subscribers.lock().unwrap().clear();
    }
}

#[cfg(test)]
#[path = "../../../tests/unit/host/ble/server.rs"]
mod tests;
