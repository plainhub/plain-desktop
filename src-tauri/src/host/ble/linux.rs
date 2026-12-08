#[path = "linux/gatt.rs"]
mod gatt;
#[path = "linux/l2cap.rs"]
mod l2cap;

use super::{advertised, advertising_available, radio, scan_active, scan_status};
use gtk::{
    gio::{self, prelude::*},
    glib::{
        self, Variant,
        variant::{Handle as FdIndex, ObjectPath, ToVariant},
    },
};
use std::{
    collections::{BTreeMap, HashMap},
    future::Future,
    os::fd::{FromRawFd, OwnedFd},
    sync::Mutex,
};
use tokio::{
    io::unix::AsyncFd,
    sync::{mpsc, oneshot},
};

const ADAPTER: &str = "org.bluez.Adapter1";
const DEVICE: &str = "org.bluez.Device1";
const GATT_SERVICE: &str = "org.bluez.GattService1";
const GATT_CHAR: &str = "org.bluez.GattCharacteristic1";
const GATT_MANAGER: &str = "org.bluez.GattManager1";
const ADV_MANAGER: &str = "org.bluez.LEAdvertisingManager1";
const OBJECT_MANAGER: &str = "org.freedesktop.DBus.ObjectManager";
const PROPERTIES: &str = "org.freedesktop.DBus.Properties";

type Properties = HashMap<String, Variant>;
type Interfaces = HashMap<String, Properties>;
type Objects = BTreeMap<ObjectPath, Interfaces>;

#[derive(Clone)]
struct Adapter {
    bus: gio::DBusConnection,
    owner: String,
    path: ObjectPath,
}

impl Adapter {
    fn same(&self, other: &Self) -> bool {
        self.owner == other.owner && self.path == other.path
    }

    async fn objects(&self) -> Result<Objects, String> {
        objects(&self.bus, &self.owner).await
    }

    async fn call(
        &self,
        path: &str,
        interface: &str,
        method: &str,
        params: Option<&Variant>,
    ) -> Result<Variant, String> {
        call(&self.bus, &self.owner, path, interface, method, params).await
    }
}

#[derive(Default)]
pub(super) struct Radio {
    observer: Mutex<Option<mpsc::UnboundedSender<Event>>>,
    adapter: Mutex<Option<Adapter>>,
    advertising: tokio::sync::Mutex<Option<gatt::Advertisement>>,
}

enum Event {
    ChangedOwner(Option<String>),
    ChangedAdapter,
    Scan,
    Shutdown,
}

impl Radio {
    pub(super) fn start_scan(&self) -> Result<(), String> {
        if !scan_active() {
            return Ok(());
        }
        let mut observer = self.observer.lock().unwrap();
        if let Some(sender) = observer.as_ref() {
            return sender.send(Event::Scan).map_err(|error| error.to_string());
        }
        let (sender, events) = mpsc::unbounded_channel();
        let signals = sender.clone();
        on_main(move || observe(signals, events))?;
        *observer = Some(sender);
        Ok(())
    }

    pub(super) fn stop_scan(&self) {
        if let Some(observer) = self.observer.lock().unwrap().as_ref() {
            if let Err(error) = observer.send(Event::Scan) {
                log::debug!("Closing Linux Bluetooth scan failed: {error}");
            }
        }
    }

    pub(super) fn shutdown(&self) {
        if let Some(observer) = self.observer.lock().unwrap().take() {
            let _ = observer.send(Event::Shutdown);
        }
        tauri::async_runtime::spawn(async {
            radio().platform.advertising.lock().await.take();
        });
    }

    pub(super) async fn advertise(&self, request: &super::Advertising) -> Result<(), String> {
        let mut advertising = self.advertising.lock().await;
        if let Some(current) = advertising.take() {
            dbus(move || current.stop()).await?;
        }
        if let Some(service) = request.service_uuid.clone() {
            let revision = request.revision;
            let target = self
                .adapter
                .lock()
                .unwrap()
                .clone()
                .ok_or("Bluetooth adapter unavailable")?;
            *advertising =
                Some(dbus(move || gatt::Advertisement::start(target, service, revision)).await?);
        }
        Ok(())
    }

    pub(super) async fn connect(
        &'static self,
        peer: String,
        service: String,
        channel: plain_rs::infrastructure::protocols::ble::Channel,
        incoming: mpsc::Sender<Vec<u8>>,
    ) -> Result<Connection, String> {
        let target = self
            .adapter
            .lock()
            .unwrap()
            .clone()
            .ok_or("Bluetooth adapter unavailable")?;
        let (mut connection, descriptor) =
            dbus(move || Connection::open(target, peer, service, channel)).await?;
        if let Some(socket) = connection.socket.clone() {
            connection.reader = Some(tokio::spawn(async move {
                let mut buffer = socket.read_buffer();
                loop {
                    match socket.read(&mut buffer).await {
                        Ok(0) | Err(_) => break,
                        Ok(size) => {
                            if incoming.send(buffer[..size].to_vec()).await.is_err() {
                                break;
                            }
                        }
                    }
                }
            }));
        } else if let Some(descriptor) = descriptor {
            let descriptor =
                unsafe { AsyncFd::register(descriptor) }.map_err(|error| error.to_string())?;
            connection.reader = Some(tokio::spawn(async move {
                if let Err(error) = receive(descriptor, incoming).await {
                    log::debug!("Reading Linux Bluetooth notifications failed: {error}");
                }
            }));
        }
        Ok(connection)
    }
}

async fn observe(sender: mpsc::UnboundedSender<Event>, mut events: mpsc::UnboundedReceiver<Event>) {
    let bus = match gio::bus_get_future(gio::BusType::System).await {
        Ok(bus) => bus,
        Err(error) => {
            log::debug!("Opening the system Bluetooth bus failed: {error}");
            scan_status("unsupported");
            return;
        }
    };
    let signal_sender = sender.clone();
    let mut sighting = Sightings::default();
    let cache = sighting.devices.clone();
    let signals = bus.signal_subscribe(
        Some("org.bluez"),
        None,
        None,
        None,
        None,
        gio::DBusSignalFlags::NONE,
        move |_, owner, path, interface, signal, params| {
            let refresh = match (interface, signal) {
                (OBJECT_MANAGER, "InterfacesAdded") => {
                    if let Some((path, interfaces)) = params.get::<(ObjectPath, Interfaces)>() {
                        if let Some(device) = interfaces.get(DEVICE) {
                            cache
                                .lock()
                                .unwrap()
                                .entry(path.to_string())
                                .or_default()
                                .extend(device.clone());
                            report_sighting(owner, &path, device);
                        }
                        [ADAPTER, GATT_MANAGER, ADV_MANAGER]
                            .iter()
                            .any(|name| interfaces.contains_key(*name))
                    } else {
                        false
                    }
                }
                (OBJECT_MANAGER, "InterfacesRemoved") => {
                    if let Some((path, interfaces)) = params.get::<(ObjectPath, Vec<String>)>() {
                        if interfaces.iter().any(|name| name == DEVICE) {
                            cache.lock().unwrap().remove(path.as_str());
                        }
                        interfaces.iter().any(|name| {
                            matches!(name.as_str(), ADAPTER | GATT_MANAGER | ADV_MANAGER)
                        })
                    } else {
                        false
                    }
                }
                (PROPERTIES, "PropertiesChanged") => {
                    if let Some((interface, values, invalidated)) =
                        params.get::<(String, Properties, Vec<String>)>()
                    {
                        if interface == DEVICE
                            && (values.contains_key("UUIDs") || values.contains_key("RSSI"))
                        {
                            let mut cache = cache.lock().unwrap();
                            let device = cache.entry(path.to_owned()).or_default();
                            for key in invalidated {
                                device.remove(&key);
                            }
                            device.extend(values);
                            report_sighting(owner, path, device);
                            false
                        } else {
                            interface == ADAPTER && values.contains_key("Powered")
                        }
                    } else {
                        false
                    }
                }
                _ => false,
            };
            if refresh {
                let _ = signal_sender.send(Event::ChangedAdapter);
            }
        },
    );
    let appeared = sender.clone();
    let watcher = gio::bus_watch_name_on_connection(
        &bus,
        "org.bluez",
        gio::BusNameWatcherFlags::NONE,
        move |_, _, owner| {
            let _ = appeared.send(Event::ChangedOwner(Some(owner.to_owned())));
        },
        move |_, _| {
            let _ = sender.send(Event::ChangedOwner(None));
        },
    );
    let mut owner = None;
    let mut scanning: Option<Adapter> = None;
    while let Some(event) = events.recv().await {
        let refresh = match event {
            Event::Shutdown => break,
            Event::ChangedOwner(next) => {
                owner = next;
                sighting.devices.lock().unwrap().clear();
                true
            }
            Event::ChangedAdapter => true,
            Event::Scan => sighting.selected.is_none(),
        };
        if refresh {
            let (adapter, can_advertise, status) =
                selection(&bus, owner.as_deref(), &sighting).await;
            let changed = match (&sighting.selected, &adapter) {
                (Some(current), Some(next)) => !current.same(next),
                (None, None) => false,
                _ => true,
            };
            if changed && sighting.selected.is_some() {
                advertising_available(false);
            }
            if changed || sighting.can_advertise != can_advertise {
                *radio().platform.adapter.lock().unwrap() = adapter.clone();
                advertising_available(can_advertise);
            }
            sighting.selected = adapter;
            sighting.can_advertise = can_advertise;
            if sighting.selected.is_none() {
                scan_status(status);
            }
        }
        let next = sighting.selected.as_ref().filter(|_| scan_active());
        if scanning
            .as_ref()
            .is_some_and(|current| next.is_none_or(|next| !current.same(next)))
        {
            stop_discovery(scanning.take().unwrap()).await;
        }
        if let Some(next) = next.filter(|_| scanning.is_none()) {
            match start_discovery(next).await {
                Ok(()) => {
                    scanning = Some(next.clone());
                    if scan_active() {
                        scan_status("scanning");
                    }
                }
                Err(error) => {
                    log::debug!("Starting Linux Bluetooth scan failed: {error}");
                    scan_status("unsupported");
                }
            }
        } else if sighting.selected.is_some() {
            scan_status("scanning");
        }
    }
    if let Some(scanning) = scanning {
        stop_discovery(scanning).await;
    }
    gio::bus_unwatch_name(watcher);
    bus.signal_unsubscribe(signals);
}

#[derive(Default)]
struct Sightings {
    selected: Option<Adapter>,
    can_advertise: bool,
    devices: std::sync::Arc<Mutex<HashMap<String, Properties>>>,
}

fn report_sighting(owner: &str, path: &str, properties: &Properties) {
    let adapter = radio().platform.adapter.lock().unwrap().clone();
    if adapter.is_some_and(|adapter| {
        adapter.owner == owner
            && path
                .strip_prefix(adapter.path.as_str())
                .is_some_and(|tail| tail.starts_with("/dev_"))
    }) {
        if let Some(uuids) = properties
            .get("UUIDs")
            .and_then(Variant::get::<Vec<String>>)
        {
            for uuid in uuids {
                advertised(path.to_owned(), &uuid);
            }
        }
    }
}

async fn selection(
    bus: &gio::DBusConnection,
    owner: Option<&str>,
    sighting: &Sightings,
) -> (Option<Adapter>, bool, &'static str) {
    let Some(owner) = owner else {
        return (None, false, "unsupported");
    };
    let objects = match objects(bus, owner).await {
        Ok(objects) => objects,
        Err(error) => {
            log::debug!("Reading Linux Bluetooth adapters failed: {error}");
            return (None, false, "unsupported");
        }
    };
    let mut devices = sighting.devices.lock().unwrap();
    for (path, interfaces) in &objects {
        if let Some(properties) = interfaces.get(DEVICE) {
            devices.insert(path.to_string(), properties.clone());
        }
    }
    let adapters = objects
        .iter()
        .filter(|(_, interfaces)| interfaces.contains_key(ADAPTER));
    let selected = adapters
        .clone()
        .filter(|(_, interfaces)| boolean(&interfaces[ADAPTER], "Powered"))
        .max_by_key(|(_, interfaces)| u8::from(peripheral(interfaces)));
    match selected {
        Some((path, interfaces)) => (
            Some(Adapter {
                bus: bus.clone(),
                owner: owner.to_owned(),
                path: path.clone(),
            }),
            peripheral(interfaces),
            "scanning",
        ),
        None if adapters.count() > 0 => (None, false, "off"),
        None => (None, false, "unsupported"),
    }
}

fn peripheral(interfaces: &Interfaces) -> bool {
    interfaces.contains_key(GATT_MANAGER) && interfaces.contains_key(ADV_MANAGER)
}

async fn start_discovery(adapter: &Adapter) -> Result<(), String> {
    let filter = Properties::from([
        ("Transport".into(), "le".to_variant()),
        ("DuplicateData".into(), true.to_variant()),
    ]);
    adapter
        .call(
            &adapter.path,
            ADAPTER,
            "SetDiscoveryFilter",
            Some(&(filter,).to_variant()),
        )
        .await?;
    adapter
        .call(&adapter.path, ADAPTER, "StartDiscovery", None)
        .await?;
    Ok(())
}

async fn stop_discovery(adapter: Adapter) {
    if let Err(error) = adapter
        .call(&adapter.path, ADAPTER, "StopDiscovery", None)
        .await
    {
        log::debug!("Closing Linux Bluetooth scan failed: {error}");
    }
}

pub(super) struct Connection {
    adapter: Adapter,
    peer: String,
    characteristic: String,
    socket: Option<std::sync::Arc<l2cap::Socket>>,
    owns_connection: bool,
    limit: usize,
    reader: Option<tokio::task::JoinHandle<()>>,
}

impl Connection {
    async fn open(
        adapter: Adapter,
        peer: String,
        service: String,
        channel: plain_rs::infrastructure::protocols::ble::Channel,
    ) -> Result<(Self, Option<OwnedFd>), String> {
        let before = properties(&adapter, &peer, DEVICE).await?;
        let mut connection = Self {
            adapter,
            peer,
            characteristic: String::new(),
            socket: None,
            owns_connection: !boolean(&before, "Connected"),
            limit: 0,
            reader: None,
        };
        let adapter = &connection.adapter;
        let peer = &connection.peer;
        if connection.owns_connection {
            adapter.call(peer, DEVICE, "Connect", None).await?;
        }
        wait_for_services(adapter, peer).await?;
        let objects = adapter.objects().await?;
        let service = objects
            .iter()
            .find(|(path, interfaces)| {
                path.strip_prefix(peer)
                    .is_some_and(|tail| tail.starts_with('/'))
                    && interfaces
                        .get(GATT_SERVICE)
                        .and_then(|properties| properties.get("UUID"))
                        .and_then(Variant::str)
                        .is_some_and(|uuid| uuid.eq_ignore_ascii_case(&service))
            })
            .ok_or("Bluetooth GATT service missing")?
            .0;
        use plain_rs::infrastructure::protocols::ble::PSM_CHAR_UUID;
        if let Some(psm_path) = find_characteristic(&objects, service, PSM_CHAR_UUID) {
            let psm = adapter
                .call(
                    psm_path,
                    GATT_CHAR,
                    "ReadValue",
                    Some(&(Properties::new(),).to_variant()),
                )
                .await
                .ok()
                .and_then(|value| value.get::<(Vec<u8>,)>())
                .and_then(|(bytes,)| bytes.try_into().ok())
                .map(u16::from_le_bytes)
                .filter(|psm| *psm != 0);
            if let Some(psm) = psm {
                let facts = properties(adapter, peer, DEVICE).await?;
                if let Some(address) = facts.get("Address").and_then(Variant::str) {
                    let address = address.to_owned();
                    let random = facts.get("AddressType").and_then(Variant::str) == Some("random");
                    let attempt = tauri::async_runtime::spawn(async move {
                        tokio::time::timeout(
                            std::time::Duration::from_secs(3),
                            l2cap::Socket::connect(&address, random, psm),
                        )
                        .await
                    })
                    .await;
                    match attempt {
                        Ok(Ok(Ok(socket))) => {
                            connection.socket = Some(socket);
                            return Ok((connection, None));
                        }
                        _ => log::debug!("L2CAP connection unavailable, using GATT"),
                    }
                }
            }
        }
        let data = super::server::Characteristic::from_channel(channel).uuid();
        let characteristic = find_characteristic(&objects, service, data)
            .ok_or("Bluetooth data characteristic missing")?;
        let (result, descriptors) = adapter
            .bus
            .call_with_unix_fd_list_future(
                Some(&adapter.owner),
                characteristic,
                GATT_CHAR,
                "AcquireNotify",
                Some(&(Properties::new(),).to_variant()),
                None,
                gio::DBusCallFlags::NONE,
                6000,
                None::<&gio::UnixFDList>,
            )
            .await
            .map_err(|error| error.to_string())?;
        let (index, mtu) = result
            .get::<(FdIndex, u16)>()
            .ok_or("Invalid Bluetooth notification descriptor")?;
        let fd = descriptors
            .get(index.0)
            .map_err(|error| error.to_string())?;
        let fd = unsafe { OwnedFd::from_raw_fd(fd) };
        let flags = rustix::fs::fcntl_getfl(&fd).map_err(|error| error.to_string())?;
        rustix::fs::fcntl_setfl(&fd, flags | rustix::fs::OFlags::NONBLOCK)
            .map_err(|error| error.to_string())?;
        connection.characteristic = characteristic.to_string();
        connection.limit = usize::from(mtu).saturating_sub(3).min(512);
        Ok((connection, Some(fd)))
    }

    pub(super) fn fragmented(&self) -> bool {
        self.socket.is_none()
    }

    pub(super) fn write_limit(&self) -> usize {
        self.limit
    }

    pub(super) async fn write(&self, frame: Vec<u8>) -> Result<(), String> {
        if let Some(socket) = &self.socket {
            return socket.write_all(&frame).await;
        }
        let adapter = self.adapter.clone();
        let characteristic = self.characteristic.clone();
        dbus(move || async move {
            let options = Properties::from([("type".into(), "request".to_variant())]);
            adapter
                .call(
                    &characteristic,
                    GATT_CHAR,
                    "WriteValue",
                    Some(&(frame, options).to_variant()),
                )
                .await?;
            Ok(())
        })
        .await
    }
}

impl Drop for Connection {
    fn drop(&mut self) {
        if let Some(reader) = self.reader.take() {
            reader.abort();
        }
        if self.owns_connection {
            let adapter = self.adapter.clone();
            let peer = std::mem::take(&mut self.peer);
            let result = on_main(move || async move {
                if let Err(error) = adapter.call(&peer, DEVICE, "Disconnect", None).await {
                    log::debug!("Closing Linux Bluetooth connection failed: {error}");
                }
            });
            if let Err(error) = result {
                log::debug!("Closing Linux Bluetooth connection failed: {error}");
            }
        }
    }
}

fn find_characteristic<'a>(objects: &'a Objects, service: &str, uuid: &str) -> Option<&'a str> {
    objects.iter().find_map(|(path, interfaces)| {
        path.strip_prefix(service)
            .is_some_and(|tail| tail.starts_with('/'))
            .then_some(())
            .and_then(|_| {
                interfaces
                    .get(GATT_CHAR)
                    .and_then(|properties| properties.get("UUID"))
                    .and_then(Variant::str)
                    .filter(|found| found.eq_ignore_ascii_case(uuid))
                    .map(|_| path.as_str())
            })
    })
}

async fn wait_for_services(adapter: &Adapter, peer: &str) -> Result<(), String> {
    let (ready, wait) = oneshot::channel();
    let ready = Mutex::new(Some(ready));
    struct Subscription<'a>(&'a gio::DBusConnection, Option<gio::SignalSubscriptionId>);
    impl Drop for Subscription<'_> {
        fn drop(&mut self) {
            self.0.signal_unsubscribe(self.1.take().unwrap());
        }
    }
    let signal = adapter.bus.signal_subscribe(
        Some(&adapter.owner),
        Some(PROPERTIES),
        Some("PropertiesChanged"),
        Some(peer),
        Some(DEVICE),
        gio::DBusSignalFlags::NONE,
        move |_, _, _, _, _, params| {
            if let Some((_, values, _)) = params.get::<(String, Properties, Vec<String>)>() {
                if boolean(&values, "ServicesResolved") {
                    if let Some(ready) = ready.lock().unwrap().take() {
                        let _ = ready.send(());
                    }
                }
            }
        },
    );
    let _subscription = Subscription(&adapter.bus, Some(signal));
    if !boolean(
        &properties(adapter, peer, DEVICE).await?,
        "ServicesResolved",
    ) {
        wait.await
            .map_err(|_| "Bluetooth service discovery stopped")?;
    }
    Ok(())
}

async fn receive(
    descriptor: AsyncFd<OwnedFd>,
    frames: mpsc::Sender<Vec<u8>>,
) -> std::io::Result<()> {
    let mut bytes = [0; 512];
    loop {
        let size = descriptor
            .async_io(tokio::io::Interest::READABLE, |fd| {
                rustix::io::read(fd, &mut bytes).map_err(Into::into)
            })
            .await?;
        if size == 0 || frames.send(bytes[..size].to_vec()).await.is_err() {
            return Ok(());
        }
    }
}

fn boolean(properties: &Properties, name: &str) -> bool {
    properties.get(name).and_then(Variant::get::<bool>) == Some(true)
}

async fn properties(adapter: &Adapter, path: &str, interface: &str) -> Result<Properties, String> {
    let raw = adapter
        .call(path, PROPERTIES, "GetAll", Some(&(interface,).to_variant()))
        .await?;
    raw.get::<(Properties,)>()
        .map(|(properties,)| properties)
        .ok_or("Invalid Bluetooth properties".into())
}

async fn objects(bus: &gio::DBusConnection, owner: &str) -> Result<Objects, String> {
    let raw = call(bus, owner, "/", OBJECT_MANAGER, "GetManagedObjects", None).await?;
    raw.get::<(Objects,)>()
        .map(|(objects,)| objects)
        .ok_or("Invalid Bluetooth object list".into())
}

async fn call(
    bus: &gio::DBusConnection,
    owner: &str,
    path: &str,
    interface: &str,
    method: &str,
    params: Option<&Variant>,
) -> Result<Variant, String> {
    bus.call_future(
        Some(owner),
        path,
        interface,
        method,
        params,
        None,
        gio::DBusCallFlags::NONE,
        9000,
    )
    .await
    .map_err(|error| error.to_string())
}

fn on_main<F: Future<Output = ()> + 'static>(
    make: impl FnOnce() -> F + Send + 'static,
) -> Result<(), String> {
    radio()
        .app
        .run_on_main_thread(move || {
            glib::MainContext::default().spawn_local(make());
        })
        .map_err(|error| error.to_string())
}

async fn dbus<T: Send + 'static, F: Future<Output = Result<T, String>> + 'static>(
    make: impl FnOnce() -> F + Send + 'static,
) -> Result<T, String> {
    let (mut reply, result) = oneshot::channel();
    on_main(move || async move {
        tokio::select! {
            biased;
            _ = reply.closed() => {},
            result = make() => { let _ = reply.send(result); },
        }
    })?;
    result.await.map_err(|error| error.to_string())?
}

pub(super) fn open_settings(_window: &tauri::WebviewWindow) -> Result<(), String> {
    Err("Bluetooth access is managed by the Linux system Bluetooth service".into())
}
