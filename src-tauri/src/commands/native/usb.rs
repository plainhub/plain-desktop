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
use std::{collections::HashMap, sync::{Arc, Mutex}};
use tauri::{State, WebviewWindow};
use tokio::sync::watch;

#[derive(Clone, Default)]
pub struct UsbSessions {
    state: Arc<Mutex<UsbState>>,
    route: Arc<Mutex<DeviceRoute>>,
    catalog: Arc<discovery::Catalog>,
}

#[derive(Default)]
struct UsbState {
    leases: HashMap<String, Lease>,
    selection: usb::Selection,
}

struct Lease {
    device_id: u64,
    connected: bool,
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

    fn attachments(&self, devices: Vec<usb::Device>) -> Vec<usb::Device> {
        let mut state = self.state.lock().unwrap();
        let fresh = state.selection.next(&devices);
        self.catalog.update(&devices, |device| {
            if let Some(lease) = state.leases.get(&device.location) {
                (lease.connected && lease.device_id == device.id).then_some(true)
            } else {
                (!fresh.contains(&device.id) && device.can_offer()).then_some(false)
            }
        });
        devices
            .into_iter()
            .filter(|device| {
                if !fresh.contains(&device.id) {
                    return false;
                }
                if let Some(lease) = state.leases.get(&device.location) {
                    // An accessory switch or a fast replug can arrive before the old port closes.
                    if lease.device_id != device.id {
                        state.selection.lost(device.id);
                    }
                    return false;
                }
                true
            })
            .collect()
    }

    fn reserve(
        &self,
        scope: &NativeRequestScope,
        device: &usb::Device,
    ) -> Result<(Uuid, watch::Receiver<bool>), &'static str> {
        let mut state = self.state.lock().unwrap();
        if scope.is_closed() {
            return Err("usb_canceled");
        }
        if state.leases.contains_key(&device.location) {
            return Err("usb_already_in_use");
        }
        let generation = Uuid::new_v4();
        let (stop, canceled) = watch::channel(false);
        state.leases.insert(
            device.location.clone(),
            Lease {
                device_id: device.id,
                connected: false,
                generation,
                stop,
            },
        );
        state.selection.opened(device.id);
        self.catalog.hide(device.id);
        Ok((generation, canceled))
    }

    fn opened(&self, device: &usb::Device) {
        let mut state = self.state.lock().unwrap();
        state.leases.get_mut(&device.location).unwrap().device_id = device.id;
        state.selection.opened(device.id);
    }

    fn cancel(&self, matches: impl Fn(&Lease) -> bool) -> bool {
        let state = self.state.lock().unwrap();
        let Some(entry) = state.leases.values().find(|entry| matches(entry)) else {
            return false;
        };
        entry.stop.send_replace(true);
        true
    }

    fn connected(&self, generation: Uuid, device: &usb::Device) -> Option<UsbDevice> {
        let mut state = self.state.lock().unwrap();
        let lease = state.leases.get_mut(&device.location)?;
        if lease.generation != generation || lease.device_id != device.id || *lease.stop.borrow() {
            return None;
        }
        lease.connected = true;
        let mut row = UsbDevice::from(device);
        row.connected = true;
        self.catalog.connected(&row);
        Some(row)
    }

    fn disconnect(&self, scope: &NativeRequestScope, id: u64) -> Option<watch::Receiver<bool>> {
        let state = self.state.lock().unwrap();
        if scope.is_closed() {
            return None;
        }
        let lease = state.leases.values().find(|lease| lease.connected && lease.device_id == id)?;
        let stopped = lease.stop.subscribe();
        lease.stop.send_replace(true);
        Some(stopped)
    }

    fn finished(&self, generation: Uuid) {
        let mut state = self.state.lock().unwrap();
        let Some((_, lease)) = state
            .leases
            .extract_if(|_, lease| lease.generation == generation)
            .next()
        else {
            return;
        };
        if lease.connected && *lease.stop.borrow() {
            self.catalog.release(lease.device_id);
        } else {
            self.catalog.hide(lease.device_id);
            if lease.connected {
                state.selection.lost(lease.device_id);
            }
        }
        usb::ATTACHED.notify_one();
    }
}

async fn devices() -> Result<Vec<usb::Device>, &'static str> {
    tokio::task::spawn_blocking(usb::devices).await.map_err(|_| "usb_worker_failed")?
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
    let device = devices()
        .await?
        .into_iter()
        .find(|d| d.id == id)
        .ok_or("usb_device_unavailable")?;
    connect_for_scope(usb.inner().clone(), core.inner().clone(), scope, device, true)
        .await
        .map_err(str::to_owned)
}

#[tauri::command]
pub async fn usb_disconnect(
    window: WebviewWindow,
    views: State<'_, NativeViews>,
    usb: State<'_, UsbSessions>,
    scope: String,
    device_id: String,
) -> Result<bool, String> {
    let scope = views.existing_scope(window.label(), &scope)?;
    let id = device_id
        .parse::<u64>()
        .map_err(|_| "usb_device_unavailable")?;
    let Some(mut stopped) = usb.disconnect(&scope, id) else {
        return Ok(false);
    };
    while stopped.changed().await.is_ok() {}
    Ok(true)
}

#[cfg(test)]
#[path = "../../../tests/unit/commands/native/usb.rs"]
mod tests;
