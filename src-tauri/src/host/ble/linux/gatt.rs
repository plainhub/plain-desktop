use super::*;
use crate::host::ble::server::Characteristic;
use gtk::glib::translate::{ToGlibPtr, from_glib_full};
use rustix::net::{AddressFamily, SendFlags, SocketFlags, SocketType, send, socketpair};
use std::sync::Arc;

const ADVERTISEMENT: &str = "org.bluez.LEAdvertisement1";
const XML: &str = r#"<node>
 <interface name="org.freedesktop.DBus.ObjectManager">
   <method name="GetManagedObjects"><arg type="a{oa{sa{sv}}}" direction="out"/></method>
 </interface>
 <interface name="org.bluez.GattService1">
   <property name="UUID" type="s" access="read"/>
   <property name="Primary" type="b" access="read"/>
 </interface>
 <interface name="org.bluez.GattCharacteristic1">
   <property name="UUID" type="s" access="read"/>
   <property name="Service" type="o" access="read"/>
   <property name="Flags" type="as" access="read"/>
   <property name="NotifyAcquired" type="b" access="read"/>
   <method name="ReadValue">
     <arg type="a{sv}" direction="in"/><arg type="ay" direction="out"/>
   </method>
   <method name="WriteValue">
     <arg type="ay" direction="in"/><arg type="a{sv}" direction="in"/>
   </method>
   <method name="AcquireNotify">
     <arg type="a{sv}" direction="in"/><arg type="h" direction="out"/><arg type="q" direction="out"/>
   </method>
 </interface>
 <interface name="org.bluez.LEAdvertisement1">
   <property name="Type" type="s" access="read"/>
   <property name="ServiceUUIDs" type="as" access="read"/>
   <method name="Release"/>
 </interface>
</node>"#;

type Subscribers = Arc<Mutex<HashMap<(String, Characteristic), Subscriber>>>;

struct Subscriber {
    socket: Arc<AsyncFd<OwnedFd>>,
    watch: tokio::task::AbortHandle,
}

impl Drop for Subscriber {
    fn drop(&mut self) {
        self.watch.abort();
    }
}

pub(super) struct Advertisement {
    adapter: Adapter,
    application: ObjectPath,
    address: ObjectPath,
    exports: Vec<gio::RegistrationId>,
    subscribers: Subscribers,
    application_requested: bool,
    advertisement_requested: bool,
    listener: Option<tokio::task::AbortHandle>,
}

impl Advertisement {
    pub(super) async fn start(
        adapter: Adapter,
        uuid: String,
        revision: u64,
    ) -> Result<Self, String> {
        let listener = {
            let runtime = tauri::async_runtime::handle();
            let _entered = runtime.inner().enter();
            l2cap::Listener::bind()
        }
        .map_err(|error| log::debug!("L2CAP listener unavailable, using GATT: {error}"))
        .ok();
        let psm = listener
            .as_ref()
            .map(l2cap::Listener::psm)
            .filter(|psm| *psm != 0);
        let listener = listener.filter(|_| psm.is_some()).map(|listener| {
            tauri::async_runtime::spawn(serve_l2cap(listener))
                .inner()
                .abort_handle()
        });
        let application = ObjectPath::try_from(format!("/app/plain/ble_{revision}")).unwrap();
        let service = ObjectPath::try_from(format!("{}/service", application.as_str())).unwrap();
        let address =
            ObjectPath::try_from(format!("{}/advertisement", application.as_str())).unwrap();
        let mut advertisement = Self {
            adapter,
            application,
            address,
            exports: Vec::new(),
            subscribers: Subscribers::default(),
            application_requested: false,
            advertisement_requested: false,
            listener,
        };
        let info = gio::DBusNodeInfo::for_xml(XML).map_err(|error| error.to_string())?;
        let service_properties = Properties::from([
            ("UUID".into(), uuid.to_variant()),
            ("Primary".into(), true.to_variant()),
        ]);
        let mut objects = Objects::from([(
            service.clone(),
            Interfaces::from([(GATT_SERVICE.into(), service_properties.clone())]),
        )]);
        advertisement.export(
            &info,
            &service,
            GATT_SERVICE,
            service_properties,
            |_, _, invocation| {
                invocation.return_dbus_error(
                    "org.bluez.Error.NotSupported",
                    "Unsupported GATT service method",
                );
            },
        )?;
        if let Some(psm) = psm {
            let psm = psm.to_le_bytes().to_vec();
            let path = ObjectPath::try_from(format!("{}/psm", service.as_str())).unwrap();
            let properties = Properties::from([
                (
                    "UUID".into(),
                    plain_rs::infrastructure::protocols::ble::PSM_CHAR_UUID.to_variant(),
                ),
                ("Service".into(), service.to_variant()),
                ("Flags".into(), vec!["read"].to_variant()),
            ]);
            objects.insert(
                path.clone(),
                Interfaces::from([(GATT_CHAR.into(), properties.clone())]),
            );
            advertisement.export(
                &info,
                &path,
                GATT_CHAR,
                properties,
                move |method, params, invocation| {
                    if method != "ReadValue" {
                        invocation.return_dbus_error(
                            "org.bluez.Error.NotSupported",
                            "Unsupported GATT method",
                        );
                        return;
                    }
                    let Some((options,)) = params.get::<(Properties,)>() else {
                        invocation.return_dbus_error(
                            "org.bluez.Error.InvalidArguments",
                            "Invalid GATT read",
                        );
                        return;
                    };
                    if options
                        .get("offset")
                        .and_then(Variant::get::<u16>)
                        .unwrap_or(0)
                        == 0
                    {
                        invocation.return_value(Some(&(psm.clone(),).to_variant()));
                    } else {
                        invocation.return_dbus_error(
                            "org.bluez.Error.InvalidOffset",
                            "Invalid GATT offset",
                        );
                    }
                },
            )?;
        }
        let bus = advertisement.adapter.bus.clone();
        for (suffix, characteristic) in [
            ("nearby", Characteristic::Nearby),
            ("http", Characteristic::Http),
        ] {
            let path = ObjectPath::try_from(format!("{}/{suffix}", service.as_str())).unwrap();
            let properties = Properties::from([
                ("UUID".into(), characteristic.uuid().to_variant()),
                ("Service".into(), service.to_variant()),
                ("Flags".into(), vec!["read", "write", "notify"].to_variant()),
                ("NotifyAcquired".into(), false.to_variant()),
            ]);
            objects.insert(
                path.clone(),
                Interfaces::from([(GATT_CHAR.into(), properties.clone())]),
            );
            let subscribers = advertisement.subscribers.clone();
            advertisement.export(
                &info,
                &path,
                GATT_CHAR,
                properties,
                move |method, params, invocation| {
                    handle_characteristic(&subscribers, characteristic, method, params, invocation);
                },
            )?;
        }
        let managed = (objects,).to_variant();
        let application = advertisement.application.clone();
        advertisement.export(
            &info,
            &application,
            OBJECT_MANAGER,
            Properties::new(),
            move |_, _, invocation| {
                invocation.return_value(Some(&managed));
            },
        )?;
        let address = advertisement.address.clone();
        let advertising = Properties::from([
            ("Type".into(), "peripheral".to_variant()),
            ("ServiceUUIDs".into(), vec![uuid].to_variant()),
        ]);
        let subscribers = advertisement.subscribers.clone();
        advertisement.export(
            &info,
            &address,
            ADVERTISEMENT,
            advertising,
            move |_, _, invocation| {
                clear(&subscribers);
                invocation.return_value(None);
            },
        )?;
        let adapter = &advertisement.adapter;
        advertisement.application_requested = true;
        adapter
            .call(
                &adapter.path,
                GATT_MANAGER,
                "RegisterApplication",
                Some(&(application, Properties::new()).to_variant()),
            )
            .await?;
        advertisement.advertisement_requested = true;
        adapter
            .call(
                &adapter.path,
                ADV_MANAGER,
                "RegisterAdvertisement",
                Some(&(address, Properties::new()).to_variant()),
            )
            .await?;
        Ok(advertisement)
    }

    fn export(
        &mut self,
        node: &gio::DBusNodeInfo,
        path: &str,
        interface: &str,
        properties: Properties,
        handler: impl Fn(&str, Variant, gio::DBusMethodInvocation) + Send + Sync + 'static,
    ) -> Result<(), String> {
        let owner = self.adapter.owner.clone();
        let id = self
            .adapter
            .bus
            .register_object(
                path,
                &node.lookup_interface(interface).unwrap(),
                move |_, caller, _, _, method, params, invocation| {
                    if caller == owner {
                        handler(method, params, invocation);
                    } else {
                        invocation.return_dbus_error(
                            "org.freedesktop.DBus.Error.AccessDenied",
                            "Bluetooth service owner required",
                        );
                    }
                },
                move |_, _, _, _, name| properties[name].clone(),
                |_, _, _, _, _, _| false,
            )
            .map_err(|error| error.to_string())?;
        self.exports.push(id);
        Ok(())
    }

    pub(super) async fn stop(mut self) -> Result<(), String> {
        unregister(
            self.adapter.clone(),
            self.advertisement_requested.then(|| self.address.clone()),
            self.application_requested.then(|| self.application.clone()),
        )
        .await?;
        self.advertisement_requested = false;
        self.application_requested = false;
        Ok(())
    }
}

impl Drop for Advertisement {
    fn drop(&mut self) {
        if let Some(listener) = self.listener.take() {
            listener.abort();
        }
        clear(&self.subscribers);
        for registration in self.exports.drain(..) {
            if let Err(error) = self.adapter.bus.unregister_object(registration) {
                log::debug!("Closing Linux Bluetooth D-Bus export failed: {error}");
            }
        }
        if self.advertisement_requested || self.application_requested {
            let adapter = self.adapter.clone();
            let address = self.advertisement_requested.then(|| self.address.clone());
            let application = self.application_requested.then(|| self.application.clone());
            if let Err(error) = on_main(move || async move {
                if let Err(error) = unregister(adapter, address, application).await {
                    log::debug!("Closing Linux Bluetooth advertisement failed: {error}");
                }
            }) {
                log::debug!("Closing Linux Bluetooth advertisement failed: {error}");
            }
        }
    }
}

async fn unregister(
    adapter: Adapter,
    advertisement: Option<ObjectPath>,
    application: Option<ObjectPath>,
) -> Result<(), String> {
    let mut result = Ok(());
    for (path, interface, method) in [
        (advertisement, ADV_MANAGER, "UnregisterAdvertisement"),
        (application, GATT_MANAGER, "UnregisterApplication"),
    ] {
        if let Some(path) = path {
            let call = adapter
                .bus
                .call_future(
                    Some(&adapter.owner),
                    &adapter.path,
                    interface,
                    method,
                    Some(&(path,).to_variant()),
                    None,
                    gio::DBusCallFlags::NONE,
                    9000,
                )
                .await;
            if let Err(error) = call {
                let name: Option<glib::GString> = unsafe {
                    from_glib_full(gio::ffi::g_dbus_error_get_remote_error(
                        error.to_glib_none().0,
                    ))
                };
                if !matches!(
                    name.as_deref(),
                    Some(
                        "org.bluez.Error.DoesNotExist"
                            | "org.freedesktop.DBus.Error.ServiceUnknown"
                            | "org.freedesktop.DBus.Error.NameHasNoOwner"
                            | "org.freedesktop.DBus.Error.UnknownObject"
                    )
                ) {
                    result = result.and(Err(error.to_string()));
                }
            }
        }
    }
    result
}

async fn serve_l2cap(listener: l2cap::Listener) {
    let mut connections = tokio::task::JoinSet::new();
    loop {
        tokio::select! {
            Some(_) = connections.join_next(), if !connections.is_empty() => {},
            result = listener.accept() => {
                let Ok((socket, address)) = result else { break };
                let (outgoing, mut outbound) = mpsc::channel(4);
                let source = outgoing.downgrade();
                if !radio().server.attach(address.clone(), outgoing) {
                    continue;
                }
                connections.spawn(async move {
                    struct Disconnect(String, mpsc::WeakSender<Vec<u8>>);
                    impl Drop for Disconnect {
                        fn drop(&mut self) {
                            if let Some(source) = self.1.upgrade() {
                                radio().server.detach_from(&self.0, &source);
                            }
                        }
                    }
                    let connection = Disconnect(address, source);
                    let mut buffer = socket.read_buffer();
                    loop {
                        tokio::select! {
                            result = socket.read(&mut buffer) => match result {
                                Ok(size) if size > 0 && connection.1.upgrade().is_some_and(|source| {
                                    radio().server.push_from(&connection.0, Some(&source), &buffer[..size])
                                }) => {},
                                _ => break,
                            },
                            bytes = outbound.recv() => match bytes {
                                Some(bytes) => {
                                    if socket.write_all(&bytes).await.is_err() { break; }
                                }
                                None => break,
                            },
                        }
                    }
                });
            }
        }
    }
}

fn handle_characteristic(
    subscribers: &Subscribers,
    characteristic: Characteristic,
    method: &str,
    params: Variant,
    invocation: gio::DBusMethodInvocation,
) {
    let result = match method {
        "ReadValue" => {
            let Some((options,)) = params.get::<(Properties,)>() else {
                invocation
                    .return_dbus_error("org.bluez.Error.InvalidArguments", "Invalid GATT read");
                return;
            };
            if offset(&options) == 0 {
                invocation.return_value(Some(&(Vec::<u8>::new(),).to_variant()));
            } else {
                invocation
                    .return_dbus_error("org.bluez.Error.InvalidOffset", "Invalid GATT offset");
            }
            return;
        }
        "WriteValue" => {
            if let Some((frame, options)) = params.get::<(Vec<u8>, Properties)>() {
                if offset(&options) != 0 {
                    invocation
                        .return_dbus_error("org.bluez.Error.InvalidOffset", "Invalid GATT offset");
                    return;
                }
                if let Some(address) = device(&options) {
                    if radio().server.write(&address, characteristic, &frame) {
                        invocation.return_value(None);
                        return;
                    }
                }
            }
            Err("Invalid Bluetooth write or missing notification subscription".to_owned())
        }
        "AcquireNotify" => acquire(subscribers, characteristic, params),
        _ => Err("Unsupported Bluetooth characteristic method".to_owned()),
    };
    match result {
        Ok((fd, mtu, list)) => {
            invocation.return_value_with_unix_fd_list(
                Some(&(FdIndex(fd), mtu).to_variant()),
                Some(&list),
            );
        }
        Err(error) => invocation.return_dbus_error("org.bluez.Error.Failed", &error),
    }
}

fn offset(options: &Properties) -> u16 {
    options.get("offset").and_then(Variant::get).unwrap_or(0)
}

fn device(options: &Properties) -> Option<String> {
    options
        .get("device")
        .and_then(Variant::get::<ObjectPath>)
        .map(String::from)
}

fn acquire(
    subscribers: &Subscribers,
    characteristic: Characteristic,
    params: Variant,
) -> Result<(i32, u16, gio::UnixFDList), String> {
    let (options,) = params
        .get::<(Properties,)>()
        .ok_or("Invalid notification options")?;
    let address = device(&options).ok_or("Missing Bluetooth central")?;
    let mtu = options
        .get("mtu")
        .and_then(Variant::get::<u16>)
        .filter(|mtu| *mtu >= 23)
        .ok_or("Missing Bluetooth notification MTU")?;
    let (local, remote) = socketpair(
        AddressFamily::UNIX,
        SocketType::SEQPACKET,
        SocketFlags::CLOEXEC | SocketFlags::NONBLOCK,
        None,
    )
    .map_err(|error| error.to_string())?;
    let list = gio::UnixFDList::new();
    let index = list.append(remote).map_err(|error| error.to_string())?;
    let runtime = tauri::async_runtime::handle();
    let socket = {
        let _entered = runtime.inner().enter();
        // The owned socket remains nonblocking and open until the registration is dropped.
        Arc::new(unsafe { AsyncFd::register(local) }.map_err(|error| error.to_string())?)
    };
    let mut active = subscribers.lock().unwrap();
    let target = socket.clone();
    if !radio().server.subscribe(
        address.clone(),
        characteristic,
        usize::from(mtu) - 3,
        move |frame| {
            let target = target.clone();
            async move {
                let send_frame = target.async_io(tokio::io::Interest::WRITABLE, |socket| {
                    let size = send(socket, &frame, SendFlags::NOSIGNAL)?;
                    if size == frame.len() {
                        Ok(())
                    } else {
                        Err(std::io::ErrorKind::WriteZero.into())
                    }
                });
                tokio::time::timeout(std::time::Duration::from_secs(6), send_frame)
                    .await
                    .map_err(|error| error.to_string())?
                    .map_err(|error| error.to_string())
            }
        },
    ) {
        return Err("Bluetooth notification capacity exceeded".into());
    }
    let subscriptions = Arc::downgrade(subscribers);
    let monitor = socket.clone();
    let key = (address, characteristic);
    let monitor_key = key.clone();
    let watch = tauri::async_runtime::spawn(async move {
        let _ = monitor.readable().await;
        if let Some(subscriptions) = subscriptions.upgrade() {
            let mut subscriptions = subscriptions.lock().unwrap();
            if subscriptions
                .get(&monitor_key)
                .is_some_and(|subscriber| Arc::ptr_eq(&subscriber.socket, &monitor))
            {
                radio().server.unsubscribe(&monitor_key.0, monitor_key.1);
                subscriptions.remove(&monitor_key);
            }
        }
    });
    active.insert(
        key,
        Subscriber {
            socket,
            watch: watch.inner().abort_handle(),
        },
    );
    Ok((index, mtu, list))
}

fn clear(subscribers: &Subscribers) {
    for ((address, characteristic), _) in subscribers.lock().unwrap().drain() {
        radio().server.unsubscribe(&address, characteristic);
    }
}
