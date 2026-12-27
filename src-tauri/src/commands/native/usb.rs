use super::callbacks::DeviceRoute;
use super::views::NativeViews;
use crate::host::usb;
use plain_libs::utils::uuid::Uuid;
use plain_rs::infrastructure::host::request_scope::NativeRequestScope;
use plain_server::server::ContentServer;
mod connection;
pub mod discovery;
use connection::connect_for_scope;
pub(crate) use connection::watch_devices;
use discovery::UsbDevice;
use std::sync::{Arc, Mutex};
use tauri::{State, WebviewWindow};
use tokio::sync::watch;

#[derive(Clone, Default)]
pub struct UsbSessions {
    lease: Arc<Mutex<Option<Lease>>>,
    route: Arc<Mutex<DeviceRoute>>,
    catalog: Arc<discovery::Catalog>,
    selection: Arc<Mutex<usb::Selection>>,
}

struct Lease {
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
        let lease = self.lease.lock().unwrap();
        if lease.is_some() {
            return Ok(None);
        }
        let next = self.selection.lock().unwrap().next(&devices);
        self.catalog.update(&devices, next.is_some());
        Ok(next)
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
            owner: scope.id().into(),
            generation,
            stop,
        });
        self.catalog.hide();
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
    if !usb.catalog.was_prompted(&device_id) {
        return Err("usb_device_unavailable".into());
    }
    let id = device_id
        .parse::<u64>()
        .map_err(|_| "usb_device_unavailable")?;
    connect_for_scope(usb.inner().clone(), core.inner().clone(), scope, id, true)
        .await
        .map_err(str::to_owned)
}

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
