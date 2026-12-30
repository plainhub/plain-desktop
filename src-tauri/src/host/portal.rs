use super::dbus::{self, Properties, Subscription};
use gtk::gio::{
    self,
    glib::{
        self, Variant,
        variant::{Handle, ObjectPath},
    },
    prelude::*,
};
use std::{cell::Cell, os::fd::OwnedFd};
use tokio::sync::oneshot;

pub const DESKTOP: &str = "org.freedesktop.portal.Desktop";
pub const ROOT: &str = "/org/freedesktop/portal/desktop";
const SETTINGS: &str = "org.freedesktop.portal.Settings";
const APPEARANCE: &str = "org.freedesktop.appearance";
const COLOR_SCHEME: &str = "color-scheme";
const CAPTURE: &str = "org.freedesktop.portal.ScreenCast";
const SHORTCUTS: &str = "org.freedesktop.portal.GlobalShortcuts";
const SHORTCUT: &str = "plain-screen-capture";
const REQUEST: &str = "org.freedesktop.portal.Request";
const SESSION: &str = "org.freedesktop.portal.Session";

type Result<T> = std::io::Result<T>;

fn invalid() -> std::io::Error {
    std::io::Error::other("Invalid desktop portal response")
}

fn color_scheme(value: &Variant) -> Option<bool> {
    if !value.is::<Variant>() {
        return None;
    }
    Some(value.as_variant()?.get::<u32>()? == 1)
}

// Settings.Read wraps the setting in an extra variant, unlike SettingChanged.
fn initial_color_scheme(reply: &Variant) -> Option<bool> {
    color_scheme(&reply.child_value(0).as_variant()?)
}

fn color_scheme_changed(params: &Variant) -> Option<bool> {
    if params.type_().as_str() != "(ssv)"
        || params.child_value(0).str()? != APPEARANCE
        || params.child_value(1).str()? != COLOR_SCHEME
    {
        return None;
    }
    color_scheme(&params.child_value(2))
}

pub fn watch_color_scheme(
    bus: &gio::DBusConnection,
    changed: impl Fn(bool) + 'static,
) -> (Subscription, Option<bool>) {
    let id = bus.signal_subscribe(
        Some(DESKTOP),
        Some(SETTINGS),
        Some("SettingChanged"),
        Some(ROOT),
        Some(APPEARANCE),
        gio::DBusSignalFlags::NONE,
        move |_, _, _, _, _, params| {
            if let Some(dark) = color_scheme_changed(params) {
                changed(dark);
            }
        },
    );
    let initial = bus.call_sync(
        Some(DESKTOP),
        ROOT,
        SETTINGS,
        "Read",
        Some(&(APPEARANCE, COLOR_SCHEME).to_variant()),
        Some(&<(Variant,)>::static_variant_type()),
        gio::DBusCallFlags::NONE,
        5000,
        gio::Cancellable::NONE,
    );
    let dark = match initial {
        Ok(reply) => initial_color_scheme(&reply),
        Err(error) => {
            log::debug!("Cannot read desktop color scheme: {error}");
            None
        }
    };
    (Subscription::new(bus, id), dark)
}

fn response(value: &Variant) -> Result<Properties> {
    match value.get::<(u32, Properties)>() {
        Some((0, values)) => Ok(values),
        Some((1, _)) => Err(std::io::ErrorKind::PermissionDenied.into()),
        _ => Err(invalid()),
    }
}

fn token() -> String {
    format!("plain_{}", glib::uuid_string_random().replace('-', ""))
}

fn path(bus: &gio::DBusConnection, kind: &str, token: &str) -> Result<ObjectPath> {
    let sender = bus.unique_name().ok_or_else(invalid)?;
    ObjectPath::try_from(format!(
        "{ROOT}/{kind}/{}/{token}",
        sender.trim_start_matches(':').replace('.', "_")
    ))
    .map_err(|_| invalid())
}

struct HandleGuard {
    bus: gio::DBusConnection,
    path: ObjectPath,
    interface: &'static str,
    active: bool,
}

impl HandleGuard {
    async fn close(&mut self) -> Result<()> {
        self.bus
            .call_future(
                Some(DESKTOP),
                &self.path,
                self.interface,
                "Close",
                None,
                None,
                gio::DBusCallFlags::NONE,
                2000,
            )
            .await
            .map_err(std::io::Error::other)?;
        self.active = false;
        Ok(())
    }
}

impl Drop for HandleGuard {
    fn drop(&mut self) {
        if self.active {
            let bus = self.bus.clone();
            let path = self.path.clone();
            let interface = self.interface;
            glib::MainContext::default().spawn_from_within(move || async move {
                if let Err(error) = dbus::call(&bus, DESKTOP, &path, interface, "Close", None).await
                {
                    log::debug!("Closing desktop portal handle failed: {error}");
                }
            });
        }
    }
}

async fn request(
    bus: &gio::DBusConnection,
    interface: &str,
    method: &str,
    build: impl FnOnce(Properties) -> Variant,
) -> Result<Properties> {
    let token = token();
    let mut guard = HandleGuard {
        bus: bus.clone(),
        path: path(bus, "request", &token)?,
        interface: REQUEST,
        active: true,
    };
    let (send, receive) = oneshot::channel();
    let send = Cell::new(Some(send));
    // The portal can emit Response before the method reply arrives.
    let id = bus.signal_subscribe(
        Some(DESKTOP),
        Some(REQUEST),
        Some("Response"),
        Some(&guard.path),
        None,
        gio::DBusSignalFlags::NONE,
        move |_, _, _, _, _, params| {
            if let Some(send) = send.take() {
                let _ = send.send(response(params));
            }
        },
    );
    let _subscription = Subscription::new(bus, id);
    let params = build(Properties::from([(
        "handle_token".into(),
        token.to_variant(),
    )]));
    let reply = dbus::call(bus, DESKTOP, ROOT, interface, method, Some(&params))
        .await
        .map_err(std::io::Error::other)?;
    if reply
        .get::<(ObjectPath,)>()
        .is_none_or(|(p,)| p != guard.path)
    {
        return Err(invalid());
    }
    let result = receive.await.map_err(std::io::Error::other)?;
    guard.active = false;
    result
}

async fn create(interface: &str) -> Result<HandleGuard> {
    let bus = gio::bus_get_future(gio::BusType::Session)
        .await
        .map_err(std::io::Error::other)?;
    let token = token();
    let path = path(&bus, "session", &token)?;
    let values = request(&bus, interface, "CreateSession", |mut options| {
        options.insert("session_handle_token".into(), token.to_variant());
        (options,).to_variant()
    })
    .await?;
    if values.get("session_handle").and_then(Variant::str) != Some(path.as_str()) {
        return Err(invalid());
    }
    Ok(HandleGuard {
        bus,
        path,
        interface: SESSION,
        active: true,
    })
}

pub struct Shortcut {
    _activated: Subscription,
    _session: HandleGuard,
}

fn shortcut_params(session: &ObjectPath, preferred: Option<&str>, options: Properties) -> Variant {
    let mut description = Properties::from([(
        "description".into(),
        "Open Plain screen capture".to_variant(),
    )]);
    if let Some(trigger) = preferred {
        description.insert("preferred_trigger".into(), trigger.to_variant());
    }
    (session, vec![(SHORTCUT, description)], "", options).to_variant()
}

fn activated(params: &Variant, path: &ObjectPath) -> bool {
    params
        .get::<(ObjectPath, String, u64, Properties)>()
        .is_some_and(|(session, id, _, _)| session == *path && id == SHORTCUT)
}

pub async fn shortcut(
    preferred: Option<String>,
    trigger: impl Fn() + Send + Sync + 'static,
) -> Result<Shortcut> {
    let session = create(SHORTCUTS).await?;
    let values = request(&session.bus, SHORTCUTS, "BindShortcuts", |options| {
        shortcut_params(&session.path, preferred.as_deref(), options)
    })
    .await?;
    let items = values
        .get("shortcuts")
        .and_then(Variant::get::<Vec<(String, Properties)>>)
        .ok_or_else(invalid)?;
    if !items.iter().any(|(id, _)| id == SHORTCUT) {
        return Err(std::io::ErrorKind::PermissionDenied.into());
    }
    let path = session.path.clone();
    let id = session.bus.signal_subscribe(
        Some(DESKTOP),
        Some(SHORTCUTS),
        Some("Activated"),
        Some(ROOT),
        None,
        gio::DBusSignalFlags::NONE,
        move |_, _, _, _, _, params| {
            if activated(params, &path) {
                trigger();
            }
        },
    );
    Ok(Shortcut {
        _activated: Subscription::new(&session.bus, id),
        _session: session,
    })
}

fn monitor_params(session: &ObjectPath, mut options: Properties) -> Variant {
    options.insert("types".into(), 1u32.to_variant());
    options.insert("cursor_mode".into(), 1u32.to_variant());
    options.insert("multiple".into(), false.to_variant());
    options.insert("persist_mode".into(), 0u32.to_variant());
    (session, options).to_variant()
}

pub struct Capture(HandleGuard);

impl Capture {
    pub async fn create() -> Result<Self> {
        create(CAPTURE).await.map(Self)
    }

    pub async fn start(&self) -> Result<Vec<(u32, Properties)>> {
        let session = &self.0;
        request(&session.bus, CAPTURE, "SelectSources", |options| {
            monitor_params(&session.path, options)
        })
        .await?;
        let values = request(&session.bus, CAPTURE, "Start", |options| {
            (&session.path, "", options).to_variant()
        })
        .await?;
        values
            .get("streams")
            .and_then(Variant::get)
            .ok_or_else(invalid)
    }

    pub async fn remote(&self) -> Result<OwnedFd> {
        let session = &self.0;
        let (value, list) = session
            .bus
            .call_with_unix_fd_list_future(
                Some(DESKTOP),
                ROOT,
                CAPTURE,
                "OpenPipeWireRemote",
                Some(&(&session.path, Properties::new()).to_variant()),
                None,
                gio::DBusCallFlags::NONE,
                9000,
                None::<&gio::UnixFDList>,
            )
            .await
            .map_err(std::io::Error::other)?;
        let (index,) = value.get::<(Handle,)>().ok_or_else(invalid)?;
        dbus::descriptor(&list, index.0).map_err(std::io::Error::other)
    }

    pub async fn close(mut self) -> Result<()> {
        self.0.close().await
    }
}

#[cfg(test)]
#[path = "../../tests/unit/host/portal.rs"]
mod tests;
