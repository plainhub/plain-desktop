use super::views::NativeViews;
use crate::host::usb::{self, Port};
use plain_libs::utils::uuid::Uuid;
use plain_rs::infrastructure::host::request_scope::NativeRequestScope;
use serde::Serialize;
use std::sync::{Arc, Mutex};
use tauri::{State, WebviewWindow};
use tokio::sync::watch;

#[derive(Clone, Default)]
pub struct UsbSessions(Arc<Mutex<Option<Lease>>>);

struct Lease {
    owner: String,
    generation: Uuid,
    stop: watch::Sender<bool>,
    connected: Option<ConnectedDevice>,
}

struct ConnectedDevice {
    id: u64,
    _port: Port,
}

impl UsbSessions {
    fn reserve(
        &self,
        scope: &NativeRequestScope,
    ) -> Result<(Uuid, watch::Receiver<bool>), &'static str> {
        let mut lease = self.0.lock().unwrap();
        if scope.is_closed() {
            return Err("usb_canceled");
        }
        if lease.is_some() {
            return Err("usb_already_in_use");
        }
        let generation = Uuid::new_v4();
        let (stop, canceled) = watch::channel(false);
        *lease = Some(Lease {
            owner: scope.id().into(),
            generation,
            stop,
            connected: None,
        });
        Ok((generation, canceled))
    }

    fn establish(&self, generation: Uuid, connected: ConnectedDevice) -> Result<(), &'static str> {
        let mut lease = self.0.lock().unwrap();
        let entry = lease
            .as_mut()
            .filter(|entry| entry.generation == generation && !*entry.stop.borrow())
            .ok_or("usb_canceled")?;
        entry.connected = Some(connected);
        Ok(())
    }

    fn cancel(&self, matches: impl FnOnce(&Lease) -> bool) -> bool {
        let mut state = self.0.lock().unwrap();
        let Some(entry) = state.as_mut().filter(|entry| matches(entry)) else {
            return false;
        };
        entry.stop.send_replace(true);
        // Keep the slot reserved until the native handle is closed. All
        // callers of cancel are on the blocking pool, not the UI thread.
        if entry.connected.is_some() {
            drop(state.take());
        }
        true
    }

    fn failed(&self, generation: Uuid) {
        let mut state = self.0.lock().unwrap();
        if state
            .as_ref()
            .is_some_and(|entry| entry.generation == generation && entry.connected.is_none())
        {
            state.take();
        }
    }

    fn release_unplugged(&self) {
        let attached = self
            .0
            .lock()
            .unwrap()
            .as_ref()
            .and_then(|entry| Some((entry.generation, entry.connected.as_ref()?.id)));
        if let Some((generation, id)) = attached
            && !usb::device_present(id)
        {
            self.cancel(|entry| entry.generation == generation);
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

#[tauri::command]
pub async fn usb_list_devices(
    window: WebviewWindow,
    views: State<'_, NativeViews>,
    usb: State<'_, UsbSessions>,
    scope: String,
) -> Result<Vec<UsbDevice>, String> {
    let scope = views.existing_scope(window.label(), &scope)?;
    let sessions = usb.inner().clone();
    tokio::task::spawn_blocking(move || {
        sessions.release_unplugged();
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

#[tauri::command]
pub async fn usb_connect(
    window: WebviewWindow,
    views: State<'_, NativeViews>,
    usb: State<'_, UsbSessions>,
    scope: String,
    device_id: String,
) -> Result<UsbDevice, String> {
    let scope = views.existing_scope(window.label(), &scope)?;
    let id = device_id
        .parse::<u64>()
        .map_err(|_| "usb_device_unavailable")?;
    let sessions = usb.inner().clone();
    let worker = sessions.clone();
    let worker_scope = scope.clone();
    let (generation, canceled) = tokio::task::spawn_blocking(move || {
        worker.release_unplugged();
        worker.reserve(&worker_scope)
    })
    .await
    .map_err(|_| "usb_worker_failed")??;
    // Also closes when the document is replaced or its window exits, without JS.
    let watcher = sessions.clone();
    let watcher_scope = scope.clone();
    let mut stop = canceled.clone();
    let watcher = tokio::spawn(async move {
        tokio::select! {
            _ = watcher_scope.wait_closed() => {
                let _ = tokio::task::spawn_blocking(move || {
                    watcher.cancel(|lease| lease.generation == generation)
                }).await;
            }
            _ = async { let _ = stop.wait_for(|stopped| *stopped).await; } => {}
        }
    });
    let worker = sessions.clone();
    let result = tokio::task::spawn_blocking(move || {
        let canceled = || scope.is_closed() || *canceled.borrow();
        let (device, port) = Port::connect(id, canceled)?;
        if canceled() {
            return Err("usb_canceled");
        }
        worker.establish(
            generation,
            ConnectedDevice {
                id: device.id,
                _port: port,
            },
        )?;
        Ok(UsbDevice::from(device))
    })
    .await
    .unwrap_or(Err("usb_worker_failed"));
    if result.is_err() {
        watcher.abort();
        sessions.failed(generation);
    }
    result.map_err(str::to_owned)
}

#[tauri::command]
pub async fn usb_disconnect(
    window: WebviewWindow,
    views: State<'_, NativeViews>,
    usb: State<'_, UsbSessions>,
    scope: String,
) -> Result<bool, String> {
    let scope = views.existing_scope(window.label(), &scope)?;
    let sessions = usb.inner().clone();
    tokio::task::spawn_blocking(move || sessions.cancel(|lease| lease.owner == scope.id()))
        .await
        .map_err(|_| "usb_worker_failed".into())
}

#[cfg(test)]
#[path = "../../../tests/unit/commands/native/usb.rs"]
mod tests;
