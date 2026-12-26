use plain_libs::serde_json::Value;
use std::{
    collections::{BTreeSet, HashMap},
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
};
use tauri::{State, WebviewWindow, ipc::Channel};

struct LoginCallbacks {
    id: u64,
    requested: Channel<Value>,
    closed: Channel<Value>,
    snapshot: Channel<Value>,
    file_access: Option<Channel<()>>,
}

fn send<T: serde::Serialize + Clone>(channel: &Channel<T>, params: &T) -> bool {
    match channel.send(params.clone()) {
        Ok(()) => true,
        Err(error) => {
            log::warn!("Native host callback delivery failed: {error}");
            false
        }
    }
}

#[derive(Clone, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineClientsSnapshot {
    client_ids: Vec<String>,
}

#[derive(Default)]
struct OnlineClientCallbacks {
    snapshot: Option<OnlineClientsSnapshot>,
    views: HashMap<String, (u64, Channel<OnlineClientsSnapshot>)>,
}

impl OnlineClientCallbacks {
    fn register(
        &mut self,
        label: String,
        id: u64,
        channel: Channel<OnlineClientsSnapshot>,
    ) -> Result<(), String> {
        if let Some(snapshot) = &self.snapshot
            && !send(&channel, snapshot)
        {
            return Err("Online clients callback delivery failed".into());
        }
        self.views.insert(label, (id, channel));
        Ok(())
    }
}

#[derive(Default)]
pub(crate) struct DeviceRoute {
    peers: BTreeSet<String>,
    views: HashMap<String, (u64, Channel<Value>)>,
}

impl DeviceRoute {
    pub(super) fn update(&mut self, peer: &str, connected: bool) {
        let changed = if connected {
            self.peers.insert(peer.to_owned())
        } else {
            self.peers.remove(peer)
        };
        if !changed {
            return;
        }
        let value = plain_libs::serde_json::json!(self.peers);
        self.views.retain(|_, (_, channel)| send(channel, &value));
    }

    pub(super) fn register(&mut self, label: String, id: u64, channel: Channel<Value>) {
        if send(&channel, &plain_libs::serde_json::json!(self.peers)) {
            self.views.insert(label, (id, channel));
        }
    }
}

#[cfg(target_os = "macos")]
struct HttpActivity(objc2::rc::Retained<objc2::runtime::ProtocolObject<dyn objc2::runtime::NSObjectProtocol>>);

// Foundation activity tokens are opaque and transferred exclusively under the mutex.
#[cfg(target_os = "macos")]
unsafe impl Send for HttpActivity {}

#[cfg(target_os = "macos")]
impl Drop for HttpActivity {
    fn drop(&mut self) {
        unsafe { objc2_foundation::NSProcessInfo::processInfo().endActivity(&self.0) }
    }
}

#[derive(Default)]
pub struct HostCallbacks {
    pub(crate) route: std::sync::Arc<Mutex<DeviceRoute>>,
    next_id: AtomicU64,
    login: Mutex<HashMap<String, LoginCallbacks>>,
    notifications: Mutex<HashMap<String, (u64, Channel<Value>)>>,
    #[cfg(target_os = "macos")]
    http_activity: Mutex<Option<HttpActivity>>,
    http_status: Mutex<HashMap<String, (u64, Channel<Value>)>>,
    clipboard: Mutex<HashMap<String, (u64, Channel<Value>)>>,
    network: Mutex<HashMap<String, (u64, Channel<Value>)>>,
    online_clients: Mutex<OnlineClientCallbacks>,
}

impl HostCallbacks {
    fn id(&self) -> u64 {
        self.next_id.fetch_add(1, Ordering::Relaxed) + 1
    }

    pub fn request_file_access(&self, label: &str) -> bool {
        let views = self.login.lock().unwrap();
        views.get(label)
            .and_then(|view| view.file_access.as_ref())
            .is_some_and(|channel| send(channel, &()))
    }

    pub fn remove_view(&self, label: &str) {
        self.login.lock().unwrap().remove(label);
        self.notifications.lock().unwrap().remove(label);
        self.http_status.lock().unwrap().remove(label);
        self.clipboard.lock().unwrap().remove(label);
        self.route.lock().unwrap().views.remove(label);
        self.network.lock().unwrap().remove(label);
        self.online_clients.lock().unwrap().views.remove(label);
    }

    pub fn deliver(&self, method: &str, params: &Value) -> Result<(), String> {
        match method {
            "systemWebLoginRequested" | "systemWebLoginClosed" | "systemWebLoginSnapshot" => {
                self.login.lock().unwrap().retain(|_, callbacks| {
                    let channel = match method {
                        "systemWebLoginRequested" => &callbacks.requested,
                        "systemWebLoginClosed" => &callbacks.closed,
                        _ => &callbacks.snapshot,
                    };
                    send(channel, params)
                });
            }
            "peerNotificationsChanged" => {
                self.notifications
                    .lock()
                    .unwrap()
                    .retain(|_, (_, channel)| send(channel, params));
            }
            "onlineClientsChanged" => {
                let snapshot: OnlineClientsSnapshot =
                    plain_libs::serde_json::from_value(params.clone()).map_err(|error| error.to_string())?;
                let mut active = self.online_clients.lock().unwrap();
                active.snapshot = Some(snapshot.clone());
                active
                    .views
                    .retain(|_, (_, channel)| send(channel, &snapshot));
            }
            "networkInterfacesChanged" => {
                self.network
                    .lock()
                    .unwrap()
                    .retain(|_, (_, channel)| send(channel, params));
            }
            "clipboardHistoryRefresh" | "peerClipboardChanged" => {
                let local = (method == "clipboardHistoryRefresh")
                    .then(|| plain_libs::serde_json::json!({ "local": true }));
                let notice = local.as_ref().unwrap_or(params);
                self.clipboard
                    .lock()
                    .unwrap()
                    .retain(|_, (_, channel)| send(channel, notice));
            }
            "httpServerStatusChanged" => {
                #[cfg(target_os = "macos")]
                {
                    use objc2_foundation::{NSActivityOptions, NSProcessInfo, ns_string};
                    let mut activity = self.http_activity.lock().unwrap();
                    if params["state"] == "STARTED" {
                        activity.get_or_insert_with(|| {
                            HttpActivity(NSProcessInfo::processInfo().beginActivityWithOptions_reason(
                                NSActivityOptions::UserInitiatedAllowingIdleSystemSleep,
                                ns_string!("Serving HTTP requests"),
                            ))
                        });
                    } else {
                        *activity = None;
                    }
                }
                self.http_status
                    .lock()
                    .unwrap()
                    .retain(|_, (_, channel)| send(channel, params));
            }
            _ => return Err(format!("Unsupported host callback: {method}")),
        }
        Ok(())
    }
}

#[tauri::command]
pub fn native_register_login_callbacks(
    window: WebviewWindow,
    callbacks: State<'_, HostCallbacks>,
    requested: Channel<Value>,
    closed: Channel<Value>,
    snapshot: Channel<Value>,
    file_access: Option<tauri::ipc::JavaScriptChannelId>,
) -> u64 {
    let id = callbacks.id();
    callbacks.login.lock().unwrap().insert(
        window.label().into(),
        LoginCallbacks {
            id,
            requested,
            closed,
            snapshot,
            file_access: file_access.map(|id| id.channel_on(window.as_ref().clone())),
        },
    );
    id
}

#[tauri::command]
pub fn native_unregister_login_callbacks(
    window: WebviewWindow,
    callbacks: State<'_, HostCallbacks>,
    id: u64,
) {
    let mut active = callbacks.login.lock().unwrap();
    if active
        .get(window.label())
        .is_some_and(|entry| entry.id == id)
    {
        active.remove(window.label());
    }
}

#[tauri::command]
pub fn native_register_peer_notifications(
    window: WebviewWindow,
    callbacks: State<'_, HostCallbacks>,
    channel: Channel<Value>,
) -> u64 {
    let id = callbacks.id();
    callbacks
        .notifications
        .lock()
        .unwrap()
        .insert(window.label().into(), (id, channel));
    id
}

#[tauri::command]
pub fn native_unregister_peer_notifications(
    window: WebviewWindow,
    callbacks: State<'_, HostCallbacks>,
    id: u64,
) {
    let mut active = callbacks.notifications.lock().unwrap();
    if active
        .get(window.label())
        .is_some_and(|entry| entry.0 == id)
    {
        active.remove(window.label());
    }
}

#[tauri::command]
pub fn native_register_http_status(
    window: WebviewWindow,
    callbacks: State<'_, HostCallbacks>,
    channel: Channel<Value>,
) -> u64 {
    let id = callbacks.id();
    callbacks
        .http_status
        .lock()
        .unwrap()
        .insert(window.label().into(), (id, channel));
    id
}

#[tauri::command]
pub fn native_unregister_http_status(
    window: WebviewWindow,
    callbacks: State<'_, HostCallbacks>,
    id: u64,
) {
    let mut active = callbacks.http_status.lock().unwrap();
    if active
        .get(window.label())
        .is_some_and(|entry| entry.0 == id)
    {
        active.remove(window.label());
    }
}

#[tauri::command]
pub fn native_register_peer_clipboard(
    window: WebviewWindow,
    callbacks: State<'_, HostCallbacks>,
    channel: Channel<Value>,
) -> u64 {
    let id = callbacks.id();
    callbacks
        .clipboard
        .lock()
        .unwrap()
        .insert(window.label().into(), (id, channel));
    id
}

#[tauri::command]
pub fn native_unregister_peer_clipboard(
    window: WebviewWindow,
    callbacks: State<'_, HostCallbacks>,
    id: u64,
) {
    let mut active = callbacks.clipboard.lock().unwrap();
    if active
        .get(window.label())
        .is_some_and(|entry| entry.0 == id)
    {
        active.remove(window.label());
    }
}

#[tauri::command]
pub fn native_register_network_changes(
    window: WebviewWindow,
    callbacks: State<'_, HostCallbacks>,
    channel: Channel<Value>,
    device_route: Option<bool>,
) -> u64 {
    let id = callbacks.id();
    if device_route == Some(true) {
        callbacks.route.lock().unwrap().register(window.label().into(), id, channel);
        return id;
    }
    callbacks
        .network
        .lock()
        .unwrap()
        .insert(window.label().into(), (id, channel));
    id
}

#[tauri::command]
pub fn native_unregister_network_changes(
    window: WebviewWindow,
    callbacks: State<'_, HostCallbacks>,
    id: u64,
) {
    callbacks.route.lock().unwrap().views.retain(|label, (entry, _)| {
        label != window.label() || *entry != id
    });
    let mut active = callbacks.network.lock().unwrap();
    if active
        .get(window.label())
        .is_some_and(|entry| entry.0 == id)
    {
        active.remove(window.label());
    }
}

#[tauri::command]
pub fn native_register_online_clients(
    window: WebviewWindow,
    callbacks: State<'_, HostCallbacks>,
    channel: Channel<OnlineClientsSnapshot>,
) -> Result<u64, String> {
    let id = callbacks.id();
    callbacks
        .online_clients
        .lock()
        .unwrap()
        .register(window.label().into(), id, channel)?;
    Ok(id)
}

#[tauri::command]
pub fn native_unregister_online_clients(
    window: WebviewWindow,
    callbacks: State<'_, HostCallbacks>,
    id: u64,
) {
    let mut active = callbacks.online_clients.lock().unwrap();
    if active
        .views
        .get(window.label())
        .is_some_and(|entry| entry.0 == id)
    {
        active.views.remove(window.label());
    }
}

#[cfg(test)]
#[path = "../../../tests/unit/commands/native/callbacks.rs"]
mod tests;
