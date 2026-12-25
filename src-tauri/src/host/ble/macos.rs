use super::server::Characteristic;
use super::{advertised, advertising_available, radio, scan_active, scan_status};
use plain_rs::infrastructure::protocols::ble;
use std::{
    collections::HashMap,
    ffi::{CStr, CString, c_char},
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};
use tokio::sync::{mpsc, oneshot, watch};

unsafe extern "C" {
    fn plain_macos_ble_start(
        scan: bool,
        state: extern "C" fn(isize),
        advertisement: extern "C" fn(*const c_char, *const c_char) -> bool,
        frame: extern "C" fn(u64, *const u8, usize),
        completion: extern "C" fn(u64, usize),
        available: extern "C" fn(bool),
        peripheral: extern "C" fn(u64, *const u8, usize),
        opened: extern "C" fn(*const c_char) -> u64,
    );
    fn plain_macos_ble_stop();
    fn plain_macos_ble_shutdown();
    fn plain_macos_ble_connect(
        operation: u64,
        identifier: *const c_char,
        service: *const c_char,
        psm: *const c_char,
        data: *const c_char,
    );
    fn plain_macos_ble_notify(
        address: *const c_char,
        uuid: *const c_char,
        bytes: *const u8,
        size: usize,
    ) -> std::ffi::c_int;
    fn plain_macos_ble_write_limit() -> usize;
    fn plain_macos_ble_set_gatt(
        subscribe: extern "C" fn(*const c_char, *const c_char, usize) -> bool,
        write: extern "C" fn(*const c_char, *const c_char, *const u8, usize) -> bool,
        unsubscribe: extern "C" fn(*const c_char, *const c_char),
        ready: extern "C" fn(),
    );
    fn plain_macos_ble_write(operation: u64, bytes: *const u8, size: usize);
    fn plain_macos_ble_send(
        operation: u64,
        address: *const c_char,
        generation: u64,
        bytes: *const u8,
        size: usize,
    );
    fn plain_macos_ble_disconnect(connection: u64);
    fn plain_macos_ble_advertise(operation: u64, service: *const c_char, psm: *const c_char);
}

#[derive(Default)]
pub(super) struct Radio {
    next_operation: AtomicU64,
    operations: Mutex<HashMap<u64, oneshot::Sender<usize>>>,
    central: Mutex<Option<(u64, mpsc::Sender<Vec<u8>>)>>,
    notifications_ready: watch::Sender<()>,
}

impl Radio {
    pub(super) fn start_scan(&self) -> Result<(), String> {
        self.start(true)
    }

    pub(super) fn start(&self, scan: bool) -> Result<(), String> {
        on_main(move || {
            if !scan || scan_active() {
                unsafe {
                    plain_macos_ble_start(
                        scan,
                        state_changed,
                        sighting,
                        received,
                        completed,
                        advertising_available_c,
                        peripheral_bytes,
                        channel_opened,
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
        channel: ble::Channel,
        incoming: mpsc::Sender<Vec<u8>>,
    ) -> Result<Connection, String> {
        let peer = CString::new(peer).map_err(|error| error.to_string())?;
        let service = CString::new(service).map_err(|error| error.to_string())?;
        let psm = CString::new(ble::PSM_CHAR_UUID).unwrap();
        let data = CString::new(Characteristic::from_channel(channel).uuid()).unwrap();
        let id = self.operation();
        *self.central.lock().unwrap() = Some((id, incoming));
        on_main(|| unsafe {
            plain_macos_ble_set_gatt(gatt_subscribe, gatt_write, gatt_unsubscribe, gatt_ready)
        })?;
        let mut connection = Connection {
            radio: self,
            id,
            fragmented: false,
            limit: 512,
        };
        connection.fragmented = self
            .perform(id, move |operation| unsafe {
                plain_macos_ble_connect(
                    operation,
                    peer.as_ptr(),
                    service.as_ptr(),
                    psm.as_ptr(),
                    data.as_ptr(),
                );
            })
            .await?
            == 2;
        if connection.fragmented {
            connection.limit = unsafe { plain_macos_ble_write_limit() };
        }
        Ok(connection)
    }

    pub(super) async fn advertise(&self, request: &super::Advertising) -> Result<(), String> {
        let service = request
            .service_uuid
            .as_deref()
            .map(CString::new)
            .transpose()
            .map_err(|error| error.to_string())?;
        let psm = CString::new(ble::PSM_CHAR_UUID).unwrap();
        on_main(|| unsafe {
            plain_macos_ble_set_gatt(gatt_subscribe, gatt_write, gatt_unsubscribe, gatt_ready)
        })?;
        self.perform(self.operation(), move |operation| unsafe {
            plain_macos_ble_advertise(
                operation,
                service
                    .as_ref()
                    .map_or(std::ptr::null(), |value| value.as_ptr()),
                psm.as_ptr(),
            );
        })
        .await?;
        Ok(())
    }
}

pub(super) struct Connection {
    radio: &'static Radio,
    id: u64,
    fragmented: bool,
    limit: usize,
}

impl Connection {
    pub(super) fn fragmented(&self) -> bool {
        self.fragmented
    }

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
        let mut central = self.radio.central.lock().unwrap();
        if central.as_ref().is_some_and(|(id, _)| *id == self.id) {
            central.take();
        }
        drop(central);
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
                || sender
                    .try_send(if size == 0 {
                        Vec::new()
                    } else {
                        unsafe { std::slice::from_raw_parts(bytes, size) }.to_vec()
                    })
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

extern "C" fn peripheral_bytes(generation: u64, bytes: *const u8, size: usize) {
    if size == 0 {
        radio().server.detach(generation);
        return;
    }
    radio().server.push(generation, unsafe {
        std::slice::from_raw_parts(bytes, size)
    });
}

fn characteristic_from_uuid(uuid: &str) -> Option<Characteristic> {
    if uuid.eq_ignore_ascii_case(ble::NEARBY_CHAR_UUID) {
        Some(Characteristic::Nearby)
    } else if uuid.eq_ignore_ascii_case(ble::HTTP_CHAR_UUID) {
        Some(Characteristic::Http)
    } else {
        None
    }
}

extern "C" fn gatt_subscribe(address: *const c_char, uuid: *const c_char, limit: usize) -> bool {
    let (Ok(address), Ok(uuid)) = (
        (unsafe { CStr::from_ptr(address) }).to_str(),
        (unsafe { CStr::from_ptr(uuid) }).to_str(),
    ) else {
        return false;
    };
    let Some(characteristic) = characteristic_from_uuid(uuid) else {
        return false;
    };
    let address = address.to_owned();
    let uuid = uuid.to_owned();
    radio()
        .server
        .subscribe(address.clone(), characteristic, limit, move |frame| {
            let address = address.clone();
            let uuid = uuid.clone();
            async move {
                let address = CString::new(address).map_err(|error| error.to_string())?;
                let uuid = CString::new(uuid).map_err(|error| error.to_string())?;
                let mut ready = radio().platform.notifications_ready.subscribe();
                tokio::time::timeout(Duration::from_secs(6), async {
                    loop {
                        ready.borrow_and_update();
                        match unsafe {
                            plain_macos_ble_notify(
                                address.as_ptr(),
                                uuid.as_ptr(),
                                frame.as_ptr(),
                                frame.len(),
                            )
                        } {
                            1 => return Ok(()),
                            0 => ready.changed().await.map_err(|error| error.to_string())?,
                            _ => return Err("Bluetooth subscriber disconnected".into()),
                        }
                    }
                })
                .await
                .map_err(|_| "Bluetooth notification timed out".to_owned())?
            }
        })
}

extern "C" fn gatt_ready() {
    radio().platform.notifications_ready.send_replace(());
}

extern "C" fn gatt_unsubscribe(address: *const c_char, uuid: *const c_char) {
    let (Ok(address), Ok(uuid)) = (
        (unsafe { CStr::from_ptr(address) }).to_str(),
        (unsafe { CStr::from_ptr(uuid) }).to_str(),
    ) else {
        return;
    };
    if let Some(characteristic) = characteristic_from_uuid(uuid) {
        radio().server.unsubscribe(address, characteristic);
    }
}

extern "C" fn gatt_write(
    address: *const c_char,
    uuid: *const c_char,
    bytes: *const u8,
    size: usize,
) -> bool {
    if address.is_null() || uuid.is_null() || bytes.is_null() || size == 0 || size > 512 {
        return false;
    }
    let (Ok(address), Ok(uuid)) = (
        (unsafe { CStr::from_ptr(address) }).to_str(),
        (unsafe { CStr::from_ptr(uuid) }).to_str(),
    ) else {
        return false;
    };
    let Some(characteristic) = characteristic_from_uuid(uuid) else {
        return false;
    };
    let frame = unsafe { std::slice::from_raw_parts(bytes, size) };
    radio().server.write(address, characteristic, frame)
}

extern "C" fn channel_opened(address: *const c_char) -> u64 {
    let Ok(address) = (unsafe { CStr::from_ptr(address) }).to_str() else {
        return 0;
    };
    let address = address.to_owned();
    let (outgoing, mut outbound) = mpsc::channel::<Vec<u8>>(4);
    let Some(generation) = radio().server.attach(address.clone(), outgoing) else {
        return 0;
    };
    tauri::async_runtime::spawn(async move {
        while let Some(bytes) = outbound.recv().await {
            let platform = &radio().platform;
            let target = address.clone();
            if platform
                .perform(platform.operation(), move |operation| unsafe {
                    let address = CString::new(target).expect("Bluetooth address is a C string");
                    plain_macos_ble_send(
                        operation,
                        address.as_ptr(),
                        generation,
                        bytes.as_ptr(),
                        bytes.len(),
                    );
                })
                .await
                .is_err()
            {
                break;
            }
        }
        radio().server.detach(generation);
        if let Ok(address) = CString::new(address) {
            let _ = on_main(move || unsafe {
                plain_macos_ble_send(0, address.as_ptr(), generation, std::ptr::null(), 0);
            });
        }
    });
    generation
}

#[cfg(test)]
#[path = "../../../tests/unit/host/ble/macos_lifecycle.rs"]
mod tests;
