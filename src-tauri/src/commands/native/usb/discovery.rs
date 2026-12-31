use super::{NativeViews, UsbSessions, usb};
use std::{collections::HashSet, sync::Mutex};
use tauri::{State, WebviewWindow, ipc::Channel};
use tokio::sync::watch;

#[derive(Clone, PartialEq, Eq, serde::Serialize)]
pub struct UsbDevice {
    pub(super) id: String,
    pub(super) name: String,
    mode: usb::Mode,
    pub(super) connected: bool,
}

impl From<&usb::Device> for UsbDevice {
    fn from(device: &usb::Device) -> Self {
        Self {
            id: device.id.to_string(),
            name: device.name.clone(),
            mode: device.mode,
            connected: false,
        }
    }
}

pub(super) struct Catalog {
    devices: watch::Sender<Vec<UsbDevice>>,
    prompted: Mutex<HashSet<String>>,
}

impl Default for Catalog {
    fn default() -> Self {
        Self {
            devices: watch::channel(Vec::new()).0,
            prompted: Mutex::default(),
        }
    }
}

impl Catalog {
    pub(super) fn update(&self, list: &[usb::Device], connected: impl Fn(&usb::Device) -> Option<bool>) {
        let mut prompted = self.prompted.lock().unwrap();
        prompted.retain(|id| list.iter().any(|d| d.id.to_string() == *id));
        let available: Vec<_> = list
            .iter()
            .filter_map(|device| {
                let mut row = UsbDevice::from(device);
                row.connected = connected(device)?;
                Some(row)
            })
            .collect();
        self.devices.send_if_modified(|current| {
            if *current == available {
                return false;
            }
            *current = available;
            true
        });
    }

    pub(super) fn was_prompted(&self, id: &str) -> bool {
        self.prompted.lock().unwrap().contains(id) && self.available(id)
    }

    pub(super) fn hide(&self, id: u64) {
        self.devices.send_if_modified(|devices| {
            let before = devices.len();
            devices.retain(|device| device.id != id.to_string());
            devices.len() != before
        });
    }

    pub(super) fn connected(&self, device: &UsbDevice) {
        self.devices.send_modify(|rows| {
            rows.retain(|row| row.id != device.id);
            rows.push(device.clone());
        });
    }

    pub(super) fn release(&self, id: u64) {
        self.devices.send_if_modified(|rows| {
            let Some(row) = rows.iter_mut().find(|row| row.id == id.to_string() && row.connected) else {
                return false;
            };
            row.connected = false;
            true
        });
    }

    fn available(&self, id: &str) -> bool {
        self.devices.borrow().iter().any(|device| device.id == id && !device.connected)
    }

    fn claim(&self, id: String, manual: bool) -> bool {
        let mut prompted = self.prompted.lock().unwrap();
        self.available(&id) && (prompted.insert(id) || manual)
    }
}

#[tauri::command]
pub async fn usb_claim_prompt(
    window: WebviewWindow,
    views: State<'_, NativeViews>,
    usb: State<'_, UsbSessions>,
    scope: String,
    device_id: String,
    manual: bool,
) -> Result<bool, String> {
    views.existing_scope(window.label(), &scope)?;
    Ok(window.is_focused().unwrap_or(false) && usb.catalog.claim(device_id, manual))
}

#[tauri::command]
pub async fn usb_list_devices(
    window: WebviewWindow,
    views: State<'_, NativeViews>,
    usb: State<'_, UsbSessions>,
    scope: String,
    channel: Channel<Vec<UsbDevice>>,
) -> Result<(), String> {
    let scope = views.existing_scope(window.label(), &scope)?;
    let mut devices = usb.catalog.devices.subscribe();
    tauri::async_runtime::spawn(async move {
        loop {
            let snapshot = devices.borrow_and_update().clone();
            if scope.is_closed() || channel.send(snapshot).is_err() {
                break;
            }
            tokio::select! {
                _ = scope.wait_closed() => break,
                changed = devices.changed() => if changed.is_err() { break },
            }
        }
    });
    Ok(())
}

#[cfg(test)]
#[path = "../../../../tests/unit/commands/native/usb_discovery.rs"]
mod tests;
