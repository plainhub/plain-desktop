use gtk::gio::{
    self,
    glib::{self, Variant},
    prelude::*,
};
use std::os::fd::{FromRawFd, OwnedFd};
use tokio::sync::oneshot;

pub type Properties = std::collections::HashMap<String, Variant>;

pub async fn on_main<T: Send + 'static, F: Future<Output = T> + 'static>(
    make: impl FnOnce() -> F + Send + 'static,
) -> Result<T, String> {
    let (mut reply, result) = oneshot::channel();
    glib::MainContext::default().spawn_from_within(move || async move {
        tokio::select! {
            biased;
            _ = reply.closed() => {},
            value = make() => { let _ = reply.send(value); },
        }
    });
    result.await.map_err(|error| error.to_string())
}

pub fn descriptor(list: &gio::UnixFDList, index: i32) -> Result<OwnedFd, glib::Error> {
    if index < 0 || index >= list.length() {
        return Err(glib::Error::new(
            gio::IOErrorEnum::InvalidData,
            "Invalid D-Bus file descriptor index",
        ));
    }
    let fd = list.get(index)?;
    // g_unix_fd_list_get returns a new descriptor owned by the caller.
    Ok(unsafe { OwnedFd::from_raw_fd(fd) })
}

pub struct Subscription(gio::DBusConnection, Option<gio::SignalSubscriptionId>);

impl Subscription {
    pub fn new(bus: &gio::DBusConnection, id: gio::SignalSubscriptionId) -> Self {
        Self(bus.clone(), Some(id))
    }
}

impl Drop for Subscription {
    fn drop(&mut self) {
        self.0.signal_unsubscribe(self.1.take().unwrap());
    }
}

pub async fn call(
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

const INSTANCE: &str = "org.SingleInstance.DBus";
const INSTANCE_XML: &str = r#"<node><interface name="org.SingleInstance.DBus">
    <method name="ExecuteCallback"><arg type="as" direction="in"/><arg type="s" direction="in"/></method>
</interface></node>"#;

pub fn register_instance(
    bus: &gio::DBusConnection,
    id: &str,
    focus: impl Fn() + Send + Sync + 'static,
) -> Result<bool, Box<dyn std::error::Error>> {
    let name = format!("{id}.SingleInstance");
    let path = format!("/{}", name.replace('.', "/").replace('-', "_"));
    let interface = gio::DBusNodeInfo::for_xml(INSTANCE_XML)?
        .lookup_interface(INSTANCE)
        .ok_or("Missing single instance interface")?;
    let registration = bus.register_object(
        &path,
        &interface,
        move |_, _, _, _, _, _, invocation| {
            invocation.return_value(None);
            focus();
        },
        |_, _, _, _, _| ().to_variant(),
        |_, _, _, _, _, _| false,
    )?;
    let result = bus.call_sync(
        Some("org.freedesktop.DBus"),
        "/org/freedesktop/DBus",
        "org.freedesktop.DBus",
        "RequestName",
        Some(&(&name, gio::BusNameOwnerFlags::DO_NOT_QUEUE.bits()).to_variant()),
        None,
        gio::DBusCallFlags::NONE,
        5000,
        gio::Cancellable::NONE,
    )?;
    match result.get::<(u32,)>() {
        Some((1,)) => Ok(true),
        Some((3,)) => {
            bus.unregister_object(registration)?;
            bus.call_sync(
                Some(&name),
                &path,
                INSTANCE,
                "ExecuteCallback",
                Some(&(Vec::<String>::new(), "").to_variant()),
                None,
                gio::DBusCallFlags::NONE,
                5000,
                gio::Cancellable::NONE,
            )?;
            Ok(false)
        }
        _ => Err("Unexpected D-Bus name ownership response".into()),
    }
}

fn file_uris(paths: &[std::path::PathBuf]) -> Variant {
    let uris: Vec<_> = paths
        .iter()
        .map(|path| gio::File::for_path(path).uri().to_string())
        .collect();
    (uris, "").to_variant()
}

fn open_directory(file: impl std::os::fd::IntoRawFd) -> gio::DBusMessage {
    use super::portal::{DESKTOP, ROOT};
    use glib::variant::Handle;
    let message = gio::DBusMessage::new_method_call(
        Some(DESKTOP),
        ROOT,
        Some("org.freedesktop.portal.OpenURI"),
        "OpenDirectory",
    );
    message.set_unix_fd_list(Some(&gio::UnixFDList::from_array([file])));
    message.set_body(&("", Handle(0), Properties::new()).to_variant());
    message
}

pub async fn reveal(paths: Vec<std::path::PathBuf>) -> Result<(), String> {
    let bus = gio::bus_get_future(gio::BusType::Session)
        .await
        .map_err(|e| e.to_string())?;
    let manager = "org.freedesktop.FileManager1";
    if call(
        &bus,
        manager,
        "/org/freedesktop/FileManager1",
        manager,
        "ShowItems",
        Some(&file_uris(&paths)),
    )
    .await
    .is_ok()
    {
        return Ok(());
    }
    let file = gio::spawn_blocking(move || std::fs::File::open(&paths[0]))
        .await
        .map_err(|_| "Opening file for the desktop portal failed")?
        .map_err(|error| error.to_string())?;
    let message = open_directory(file);
    let reply = bus
        .send_message_with_reply_future(&message, gio::DBusSendMessageFlags::NONE, 9000)
        .await
        .map_err(|error| error.to_string())?;
    if let Some(error) = reply.error_name() {
        return Err(error.to_string());
    }
    Ok(())
}

fn notification(name: &str, title: &str, body: &str, icon: Option<&str>) -> Variant {
    (
        name,
        0u32,
        icon.unwrap_or(name),
        title,
        body,
        Vec::<String>::new(),
        Properties::new(),
        -1i32,
    )
        .to_variant()
}

pub async fn notify(name: &str, title: &str, body: &str, icon: Option<&str>) -> Result<(), String> {
    let bus = gio::bus_get_future(gio::BusType::Session)
        .await
        .map_err(|e| e.to_string())?;
    let service = "org.freedesktop.Notifications";
    call(
        &bus,
        service,
        "/org/freedesktop/Notifications",
        service,
        "Notify",
        Some(&notification(name, title, body, icon)),
    )
    .await?;
    Ok(())
}

#[cfg(test)]
#[path = "../../tests/unit/host/dbus.rs"]
mod tests;
