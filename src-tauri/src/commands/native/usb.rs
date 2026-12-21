use super::callbacks::DeviceRoute;
#[cfg(target_os = "macos")]
use super::views::NativeViews;
use crate::host::usb::{self, Port};
use plain_libs::utils::uuid::Uuid;
use plain_rs::infrastructure::host::request_scope::NativeRequestScope;
use plain_server::server::ContentServer;
use serde::Serialize;
use std::{
    io::ErrorKind,
    sync::{Arc, Mutex},
};
#[cfg(target_os = "macos")]
use tauri::{State, WebviewWindow};
use tokio::sync::watch;

#[derive(Clone, Default)]
pub struct UsbSessions {
    lease: Arc<Mutex<Option<Lease>>>,
    route: Arc<Mutex<DeviceRoute>>,
    selection: Arc<Mutex<usb::Selection>>,
}

struct Lease {
    #[cfg(any(test, target_os = "macos"))]
    owner: String,
    generation: Uuid,
    stop: watch::Sender<bool>,
}

impl UsbSessions {
    pub(crate) fn new(route: Arc<Mutex<DeviceRoute>>) -> Self {
        Self {
            route,
            ..Self::default()
        }
    }

    async fn next_attachment(&self) -> Result<Option<u64>, &'static str> {
        usb::ATTACHED.notified().await;
        if self.lease.lock().unwrap().is_some() {
            return Ok(None);
        }
        let devices = tokio::task::spawn_blocking(usb::devices)
            .await
            .map_err(|_| "usb_worker_failed")??;
        Ok(self.selection.lock().unwrap().next(&devices))
    }

    fn reserve(
        &self,
        scope: &NativeRequestScope,
    ) -> Result<(Uuid, watch::Receiver<bool>), &'static str> {
        let mut lease = self.lease.lock().unwrap();
        if scope.is_closed() {
            return Err("usb_canceled");
        }
        if lease.is_some() {
            return Err("usb_already_in_use");
        }
        let generation = Uuid::new_v4();
        let (stop, canceled) = watch::channel(false);
        *lease = Some(Lease {
            #[cfg(any(test, target_os = "macos"))]
            owner: scope.id().into(),
            generation,
            stop,
        });
        Ok((generation, canceled))
    }

    fn cancel(&self, matches: impl FnOnce(&Lease) -> bool) -> bool {
        let state = self.lease.lock().unwrap();
        let Some(entry) = state.as_ref().filter(|entry| matches(entry)) else {
            return false;
        };
        entry.stop.send_replace(true);
        true
    }

    fn finished(&self, generation: Uuid, connected: Option<u64>) {
        let mut state = self.lease.lock().unwrap();
        if let Some(lease) = state.take_if(|lease| lease.generation == generation) {
            if let Some(id) = connected.filter(|_| !*lease.stop.borrow()) {
                self.selection.lock().unwrap().lost(id);
            }
            usb::ATTACHED.notify_one();
        }
    }
}

#[derive(Serialize)]
pub struct UsbDevice {
    id: String,
    name: String,
}

impl From<usb::Device> for UsbDevice {
    fn from(device: usb::Device) -> Self {
        Self {
            id: device.id.to_string(),
            name: device.name,
        }
    }
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub async fn usb_list_devices(
    window: WebviewWindow,
    views: State<'_, NativeViews>,
    scope: String,
) -> Result<Vec<UsbDevice>, String> {
    let scope = views.existing_scope(window.label(), &scope)?;
    tokio::task::spawn_blocking(move || {
        let devices = usb::devices()?;
        if scope.is_closed() {
            return Err("usb_canceled");
        }
        Ok(devices.into_iter().map(UsbDevice::from).collect())
    })
    .await
    .map_err(|_| "usb_worker_failed")?
    .map_err(str::to_owned)
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub async fn usb_connect(
    window: WebviewWindow,
    views: State<'_, NativeViews>,
    usb: State<'_, UsbSessions>,
    core: State<'_, Arc<ContentServer>>,
    scope: String,
    device_id: String,
) -> Result<UsbDevice, String> {
    let scope = views.existing_scope(window.label(), &scope)?;
    let id = device_id
        .parse::<u64>()
        .map_err(|_| "usb_device_unavailable")?;
    connect_for_scope(usb.inner().clone(), core.inner().clone(), scope, id, true)
        .await
        .map_err(str::to_owned)
}

pub(crate) fn watch_devices(
    sessions: UsbSessions,
    core: Arc<ContentServer>,
    initial: Option<u64>,
) {
    if !usb::watch_interfaces() {
        log::warn!("USB attachment notifications unavailable");
    }
    tauri::async_runtime::spawn(async move {
        let scope = NativeRequestScope::default();
        let mut initial = initial;
        loop {
            let (id, explicit) = match initial.take() {
                Some(id) => (id, true),
                None => match sessions.next_attachment().await {
                    Ok(Some(id)) => (id, false),
                    Ok(None) => continue,
                    Err(error) => {
                        log::warn!("USB enumeration failed: {error}");
                        continue;
                    }
                },
            };
            let result = connect_for_scope(
                sessions.clone(), core.clone(), scope.clone(), id, explicit,
            ).await;
            match result {
                Ok(_) => log::info!("USB transport connected"),
                Err(error) => log::warn!("USB connection failed: {error}"),
            }
        }
    });
}

async fn connect_for_scope(
    sessions: UsbSessions,
    core: Arc<ContentServer>,
    scope: NativeRequestScope,
    id: u64,
    explicit: bool,
) -> Result<UsbDevice, &'static str> {
    let (generation, mut canceled) = sessions.reserve(&scope)?;
    tokio::spawn(async move {
        let watcher = sessions.clone();
        let watcher_scope = scope.clone();
        let mut watcher_stop = canceled.clone();
        let watcher = tokio::spawn(async move {
            tokio::select! {
                _ = watcher_scope.wait_closed() => {
                    watcher.cancel(|lease| lease.generation == generation);
                }
                _ = watcher_stop.wait_for(|stopped| *stopped) => {}
            }
        });
        let result = async {
            let opening = canceled.clone();
            let (device, port) = tokio::task::spawn_blocking(move || {
                Port::connect(id, || scope.is_closed() || *opening.borrow())
            })
            .await
            .map_err(|_| "usb_worker_failed")??;
            sessions.selection.lock().unwrap().opened(&device, explicit);
            let peer = core
                .connect_usb_host(port, canceled.clone())
                .await
                .map_err(|error| {
                    log::debug!("USB link failed: {error}");
                    if *canceled.borrow() {
                        return "usb_canceled";
                    }
                    match error.kind() {
                        ErrorKind::InvalidData => "usb_invalid_reply",
                        ErrorKind::NotConnected => "usb_phone_service_unavailable",
                        ErrorKind::TimedOut => "usb_timeout",
                        _ => "usb_transfer_failed",
                    }
                })?;
            let mut closed = peer.closed();
            let probe = tokio::select! {
                biased;
                _ = canceled.wait_for(|stopped| *stopped) => Err("usb_canceled"),
                result = peer.probe_remote_access() => result,
            };
            if let Err(error) = probe {
                sessions.cancel(|lease| lease.generation == generation);
                let _ = closed.wait_for(|done| *done).await;
                return Err(error);
            }
            let client_id = peer.client_id();
            if plain_rs::infrastructure::transport::connector::virtual_address(client_id)
                .and_then(plain_libs::protocols::network::registered)
                .is_some()
            {
                sessions
                    .route
                    .lock()
                    .unwrap()
                    .update(Some(client_id.to_owned()));
            }
            let connections = sessions.clone();
            tokio::spawn(async move {
                let _ = closed.wait_for(|done| *done).await;
                drop(peer);
                connections.route.lock().unwrap().update(None);
                connections.finished(generation, Some(device.id));
                log::info!("USB transport released");
            });
            Ok(UsbDevice::from(device))
        }
        .await;
        if result.is_err() {
            watcher.abort();
            sessions.finished(generation, None);
        }
        result
    })
    .await
    .unwrap_or(Err("usb_worker_failed"))
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub async fn usb_disconnect(
    window: WebviewWindow,
    views: State<'_, NativeViews>,
    usb: State<'_, UsbSessions>,
    scope: String,
) -> Result<bool, String> {
    let scope = views.existing_scope(window.label(), &scope)?;
    Ok(usb.cancel(|lease| lease.owner == scope.id()))
}

#[cfg(test)]
#[path = "../../../tests/unit/commands/native/usb.rs"]
mod tests;
