use super::server::Characteristic;
use super::{advertised, advertising_available, radio, scan_active, scan_status};
use std::{
    collections::HashMap,
    ffi::{CStr, CString, c_char},
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};
use tokio::sync::{mpsc, oneshot};

unsafe extern "C" {
    fn plain_macos_ble_start(
        state: extern "C" fn(isize),
        advertisement: extern "C" fn(*const c_char, *const c_char) -> bool,
        frame: extern "C" fn(u64, *const u8, usize),
        completion: extern "C" fn(u64, usize),
        available: extern "C" fn(bool),
        subscription: extern "C" fn(u64, *const c_char, *const c_char, usize) -> bool,
        write: extern "C" fn(*const c_char, *const c_char, *const u8, usize) -> bool,
    );
    fn plain_macos_ble_stop();
    fn plain_macos_ble_shutdown();
    fn plain_macos_ble_connect(
        operation: u64,
        identifier: *const c_char,
        service: *const c_char,
        characteristic: *const c_char,
    );
    fn plain_macos_ble_write(operation: u64, bytes: *const u8, size: usize);
    fn plain_macos_ble_disconnect(connection: u64);
    fn plain_macos_ble_advertise(
        operation: u64,
        service: *const c_char,
        nearby: *const c_char,
        http: *const c_char,
    );
    fn plain_macos_ble_notify(operation: u64, subscription: u64, bytes: *const u8, size: usize);
}

#[derive(Default)]
pub(super) struct Radio {
    next_operation: AtomicU64,
    operations: Mutex<HashMap<u64, oneshot::Sender<usize>>>,
    central: Mutex<Option<(u64, mpsc::Sender<Vec<u8>>)>>,
}

impl Radio {
    pub(super) fn start_scan(&self) -> Result<(), String> {
        on_main(|| {
            if scan_active() {
                unsafe {
                    plain_macos_ble_start(
                        state_changed,
                        sighting,
                        received,
                        completed,
                        advertising_available_c,
                        subscribed,
                        written,
                    );
                }
            }
        })
    }

    pub(super) fn stop_scan(&self) {
        if let Err(error) = on_main(|| {
            if !scan_active() {
                unsafe { plain_macos_ble_stop() };
            }
        }) {
            log::warn!("Closing Bluetooth scan failed: {error}");
        }
    }

    pub(super) fn shutdown(&self) {
        if let Err(error) = on_main(|| unsafe { plain_macos_ble_shutdown() }) {
            log::warn!("Closing Bluetooth radio failed: {error}");
        }
    }

    fn operation(&self) -> u64 {
        self.next_operation.fetch_add(1, Ordering::Relaxed) + 1
    }

    async fn perform(
        &self,
        id: u64,
        action: impl FnOnce(u64) + Send + 'static,
    ) -> Result<usize, String> {
        struct Pending<'a>(&'a Radio, u64);
        impl Drop for Pending<'_> {
            fn drop(&mut self) {
                self.0.operations.lock().unwrap().remove(&self.1);
            }
        }
        let (reply, result) = oneshot::channel();
        self.operations.lock().unwrap().insert(id, reply);
        let _pending = Pending(self, id);
        on_main(move || {
            let pending = radio()
                .platform
                .operations
                .lock()
                .unwrap()
                .contains_key(&id);
            if pending {
                action(id);
            }
        })?;
        match tokio::time::timeout(Duration::from_secs(6), result).await {
            Ok(Ok(value)) if value != 0 => Ok(value),
            _ => Err("Bluetooth operation failed or timed out".into()),
        }
    }

    pub(super) async fn connect(
        &'static self,
        peer: String,
        service: String,
        characteristic: &'static str,
        frames: mpsc::Sender<Vec<u8>>,
    ) -> Result<Connection, String> {
        let peer = CString::new(peer).map_err(|error| error.to_string())?;
        let service = CString::new(service).map_err(|error| error.to_string())?;
        let characteristic = CString::new(characteristic).unwrap();
        let id = self.operation();
        *self.central.lock().unwrap() = Some((id, frames));
        let mut connection = Connection {
            radio: self,
            id,
            limit: 0,
        };
        connection.limit = self
            .perform(id, move |operation| unsafe {
                plain_macos_ble_connect(
                    operation,
                    peer.as_ptr(),
                    service.as_ptr(),
                    characteristic.as_ptr(),
                );
            })
            .await?
            .min(512);
        Ok(connection)
    }

    pub(super) async fn advertise(&self, request: &super::Advertising) -> Result<(), String> {
        let service = request
            .service_uuid
            .as_deref()
            .map(CString::new)
            .transpose()
            .map_err(|error| error.to_string())?;
        let nearby = CString::new(Characteristic::Nearby.uuid()).unwrap();
        let http = CString::new(Characteristic::Http.uuid()).unwrap();
        self.perform(self.operation(), move |operation| unsafe {
            plain_macos_ble_advertise(
                operation,
                service
                    .as_ref()
                    .map_or(std::ptr::null(), |value| value.as_ptr()),
                nearby.as_ptr(),
                http.as_ptr(),
            );
        })
        .await?;
        Ok(())
    }
}

pub(super) struct Connection {
    radio: &'static Radio,
    id: u64,
    limit: usize,
}

impl Connection {
    pub(super) fn write_limit(&self) -> usize {
        self.limit
    }

    pub(super) async fn write(&self, frame: Vec<u8>) -> Result<(), String> {
        self.radio
            .perform(self.radio.operation(), move |operation| unsafe {
                plain_macos_ble_write(operation, frame.as_ptr(), frame.len());
            })
            .await?;
        Ok(())
    }
}

impl Drop for Connection {
    fn drop(&mut self) {
        self.radio.central.lock().unwrap().take();
        let id = self.id;
        if let Err(error) = on_main(move || unsafe { plain_macos_ble_disconnect(id) }) {
            log::warn!("Closing Bluetooth connection failed: {error}");
        }
    }
}

fn on_main(action: impl FnOnce() + Send + 'static) -> Result<(), String> {
    radio()
        .app
        .run_on_main_thread(action)
        .map_err(|error| error.to_string())
}

pub(super) fn open_settings(window: &tauri::WebviewWindow) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    window
        .opener()
        .open_url(
            "x-apple.systempreferences:com.apple.preference.security?Privacy_Bluetooth",
            None::<&str>,
        )
        .map_err(|error| error.to_string())
}

extern "C" fn state_changed(value: isize) {
    scan_status(match value {
        5 => "scanning",
        4 => "off",
        3 => "denied",
        2 => "unsupported",
        _ => "starting",
    });
}

extern "C" fn advertising_available_c(available: bool) {
    advertising_available(available);
}

extern "C" fn sighting(peer: *const c_char, service: *const c_char) -> bool {
    let (peer, service) = unsafe { (CStr::from_ptr(peer), CStr::from_ptr(service)) };
    match (peer.to_str(), service.to_str()) {
        (Ok(peer), Ok(service)) => advertised(peer.to_owned(), service),
        _ => false,
    }
}

extern "C" fn received(id: u64, bytes: *const u8, size: usize) {
    let mut central = radio().platform.central.lock().unwrap();
    if let Some((current, sender)) = central.as_ref() {
        if *current == id
            && (size == 0
                || size > 512
                || sender
                    .try_send(unsafe { std::slice::from_raw_parts(bytes, size) }.to_vec())
                    .is_err())
        {
            central.take();
        }
    }
}

extern "C" fn completed(id: u64, value: usize) {
    if let Some(reply) = radio().platform.operations.lock().unwrap().remove(&id) {
        let _ = reply.send(value);
    }
}

extern "C" fn subscribed(
    token: u64,
    address: *const c_char,
    uuid: *const c_char,
    limit: usize,
) -> bool {
    let (address, uuid) = unsafe { (CStr::from_ptr(address), CStr::from_ptr(uuid)) };
    let (Ok(address), Ok(uuid)) = (address.to_str(), uuid.to_str()) else {
        return false;
    };
    let Some(characteristic) = Characteristic::from_uuid(uuid) else {
        return false;
    };
    if limit == 0 {
        radio().server.unsubscribe(address, characteristic);
        return true;
    }
    radio().server.subscribe(
        address.to_owned(),
        characteristic,
        limit,
        move |frame| async move {
            let platform = &radio().platform;
            platform
                .perform(platform.operation(), move |operation| unsafe {
                    plain_macos_ble_notify(operation, token, frame.as_ptr(), frame.len());
                })
                .await?;
            Ok(())
        },
    )
}

extern "C" fn written(
    address: *const c_char,
    uuid: *const c_char,
    bytes: *const u8,
    size: usize,
) -> bool {
    let (address, uuid) = unsafe { (CStr::from_ptr(address), CStr::from_ptr(uuid)) };
    let (Ok(address), Ok(uuid)) = (address.to_str(), uuid.to_str()) else {
        return false;
    };
    let Some(characteristic) = Characteristic::from_uuid(uuid) else {
        return false;
    };
    size != 0
        && size <= 512
        && radio().server.write(address, characteristic, unsafe {
            std::slice::from_raw_parts(bytes, size)
        })
}
