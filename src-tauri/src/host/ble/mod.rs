#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
mod server;
#[cfg(target_os = "windows")]
mod windows;

#[cfg(target_os = "linux")]
use linux as platform;
#[cfg(target_os = "macos")]
use macos as platform;
use plain_libs::serde_json::{Value, json};
use plain_libs::utils::base64::{base64_decode_checked, base64_encode};
use plain_libs::utils::uuid::Uuid;
use plain_rs::features::discovery::{
    advertisement::decode_ble,
    nearby_wire::{DISCOVER_REQUEST, DiscoverReply},
};
use plain_rs::infrastructure::protocols::ble;
use plain_server::{host::events::HostEvents, native::management::NativeManagement};
use std::{
    collections::{HashMap, VecDeque},
    sync::{Arc, Mutex, OnceLock},
    time::{Duration, Instant},
};
use tauri::{AppHandle, WebviewWindow, ipc::Channel};
use tokio::sync::{Notify, mpsc, oneshot, watch};
#[cfg(target_os = "windows")]
use windows as platform;

const SIGHTING_LIFETIME: Duration = Duration::from_secs(15);

static RADIO: OnceLock<Radio> = OnceLock::new();

struct Scan {
    owner: String,
    states: Channel<&'static str>,
    advertisements: mpsc::Sender<String>,
    canceled: oneshot::Sender<()>,
}

#[derive(Default)]
struct State {
    scan: Option<Scan>,
    target: Option<String>,
    available: bool,
    peers: HashMap<String, (String, Instant)>,
}

struct Radio {
    app: AppHandle,
    host: Arc<HostEvents>,
    platform: platform::Radio,
    server: server::Server,
    state: Mutex<State>,
    link: tokio::sync::Mutex<()>,
    outbound: Mutex<Option<tokio::task::JoinHandle<()>>>,
    sightings: Notify,
    pairing: tokio::sync::Mutex<Option<(String, Link)>>,
    advertising: watch::Sender<(Uuid, bool)>,
    advertising_revision: tokio::sync::Mutex<u64>,
}

pub fn initialize(
    app: AppHandle,
    host: Arc<HostEvents>,
    core: NativeManagement,
) -> Result<(), String> {
    let (advertising, mut availability) = watch::channel((Uuid::new_v4(), false));
    RADIO
        .set(Radio {
            app,
            host: host.clone(),
            platform: platform::Radio::default(),
            server: server::Server::new(core),
            state: Mutex::default(),
            link: tokio::sync::Mutex::default(),
            outbound: Mutex::default(),
            sightings: Notify::new(),
            pairing: tokio::sync::Mutex::default(),
            advertising,
            advertising_revision: tokio::sync::Mutex::default(),
        })
        .map_err(|_| "Bluetooth host already initialized".to_string())?;
    tokio::spawn(async move {
        let report = async {
            while availability.changed().await.is_ok() {
                let (lease, available) = *availability.borrow_and_update();
                let facts = json!({"lease": lease, "available": available}).to_string();
                if let Err(error) = host.report_ble_advertising_facts(facts).await {
                    log::warn!("Applying Bluetooth availability failed: {error}");
                }
            }
        };
        tokio::select! {
            _ = host.wait_disconnected() => {},
            _ = report => {},
        }
        radio().server.clear();
        radio().platform.shutdown();
    });
    #[cfg(target_os = "macos")]
    radio().platform.start(false)?;
    Ok(())
}

fn radio() -> &'static Radio {
    RADIO.get().expect("Bluetooth host initialized at startup")
}

fn scan_active() -> bool {
    let state = radio().state.lock().unwrap();
    state.scan.is_some() || state.target.is_some()
}

fn scan_status(status: &'static str) {
    let channel = {
        let mut state = radio().state.lock().unwrap();
        state.available = status == "scanning";
        if !state.available {
            state.peers.clear();
        }
        state.scan.as_ref().map(|scan| scan.states.clone())
    };
    if let Some(channel) = channel {
        let _ = channel.send(status);
    }
    radio().sightings.notify_one();
}

fn advertising_available(available: bool) {
    let radio = radio();
    if !available && radio.advertising.borrow().1 {
        radio.server.clear();
    }
    radio.advertising.send_modify(|reported| {
        if reported.1 != available {
            *reported = (Uuid::new_v4(), available);
        }
    });
}

fn advertised(peripheral: String, service: &str) -> bool {
    let Some(identity) = decode_ble(&[service.to_owned()]) else {
        return false;
    };
    let radio = radio();
    let mut state = radio.state.lock().unwrap();
    if !state.available || state.scan.is_none() && state.target.as_ref() != Some(&identity) {
        return false;
    }
    if state.peers.len() >= 512 && !state.peers.contains_key(&identity) {
        state
            .peers
            .retain(|_, (_, seen)| seen.elapsed() <= SIGHTING_LIFETIME);
        if state.peers.len() >= 512 {
            return false;
        }
    }
    state
        .peers
        .insert(identity.clone(), (peripheral, Instant::now()));
    radio.sightings.notify_one();
    if let Some(scan) = state.scan.as_ref() {
        let _ = scan.advertisements.try_send(identity);
    }
    true
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Advertising {
    service_uuid: Option<String>,
    revision: u64,
    lease: Uuid,
}

pub async fn advertise(params: Value) -> Result<Value, String> {
    let request: Advertising =
        plain_libs::serde_json::from_value(params).map_err(|error| error.to_string())?;
    let radio = radio();
    let mut revision = radio.advertising_revision.lock().await;
    if request.lease != radio.advertising.borrow().0 {
        return Err("Bluetooth advertising connection replaced".into());
    }
    if request.revision <= *revision {
        return Ok(Value::Bool(false));
    }
    if request.service_uuid.is_none() {
        radio.server.clear();
    }
    radio.platform.advertise(&request).await?;
    *revision = request.revision;
    Ok(Value::Bool(true))
}

pub fn pairing_notification(params: Value) -> Result<Value, String> {
    #[derive(serde::Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Notification {
        address: String,
        body: String,
    }
    let request: Notification =
        plain_libs::serde_json::from_value(params).map_err(|error| error.to_string())?;
    radio()
        .server
        .pairing_notification(&request.address, &request.body)
        .map(Value::Bool)
}

#[tauri::command]
pub async fn nearby_bluetooth_enable(
    window: WebviewWindow,
    states: Channel<&'static str>,
) -> Result<(), String> {
    let radio = radio();
    let (advertisements, mut sightings) = mpsc::channel(64);
    let (canceled, cancel) = oneshot::channel();
    let scan_id = Uuid::new_v4().into_string();
    let scope = states.id();
    let owner = window.label().to_owned();
    let status = states.clone();
    {
        let mut state = radio.state.lock().unwrap();
        if state.scan.is_some() {
            return Err("Bluetooth discovery is already active".into());
        }
        state.scan = Some(Scan {
            owner: owner.clone(),
            states,
            advertisements,
            canceled,
        });
    }
    tokio::spawn(async move {
        let report = |active| json!({"scanId": scan_id, "active": active}).to_string();
        if let Err(error) = radio.host.report_ble_scan_state(report(true)).await {
            log::warn!("Starting Bluetooth discovery failed: {error}");
            let _ = status.send("unsupported");
            stop(&owner, Some(scope));
            return;
        }
        if radio
            .state
            .lock()
            .unwrap()
            .scan
            .as_ref()
            .is_none_or(|scan| scan.states.id() != scope)
        {
            let _ = radio.host.report_ble_scan_state(report(false)).await;
            return;
        }
        if let Err(error) = radio.platform.start_scan() {
            log::warn!("Starting Bluetooth radio failed: {error}");
            let _ = status.send("unsupported");
            stop(&owner, Some(scope));
        }
        tokio::pin!(cancel);
        loop {
            let client_id = tokio::select! {
                biased;
                _ = &mut cancel => break,
                sighting = sightings.recv() => match sighting { Some(value) => value, None => break },
            };
            let payload = json!({"scanId": scan_id, "clientId": client_id}).to_string();
            if let Err(error) = radio.host.report_ble_advertisement(payload).await {
                log::debug!("Bluetooth advertisement not accepted: {error}");
            }
        }
        if let Err(error) = radio.host.report_ble_scan_state(report(false)).await {
            log::debug!("Closing Bluetooth discovery failed: {error}");
        }
    });
    Ok(())
}

#[tauri::command]
pub fn nearby_bluetooth_stop(window: WebviewWindow, scope: u32) {
    stop(window.label(), Some(scope));
}

#[tauri::command]
pub fn nearby_bluetooth_open_settings(window: WebviewWindow) -> Result<(), String> {
    platform::open_settings(&window)
}

pub fn stop(owner: &str, scope: Option<u32>) {
    let Some(radio) = RADIO.get() else { return };
    let mut state = radio.state.lock().unwrap();
    if !state.scan.as_ref().is_some_and(|scan| {
        scan.owner == owner && scope.is_none_or(|scope| scan.states.id() == scope)
    }) {
        return;
    }
    let scan = state.scan.take().unwrap();
    let _ = scan.canceled.send(());
    drop(state);
    radio.platform.stop_scan();
}

pub fn scan_facts() -> Value {
    let state = radio().state.lock().unwrap();
    json!({"paused": !state.available || state.scan.is_none()})
}

struct TargetScan<'a>(&'a Radio);

impl Drop for TargetScan<'_> {
    fn drop(&mut self) {
        let mut state = self.0.state.lock().unwrap();
        state.target.take();
        let idle = state.scan.is_none();
        drop(state);
        if idle {
            self.0.platform.stop_scan();
        }
    }
}

impl Radio {
    async fn locate(&self, client: &str, timeout: Duration) -> Result<Option<String>, String> {
        {
            let mut state = self.state.lock().unwrap();
            if !state.available {
                return Ok(None);
            }
            if let Some((peer, seen)) = state.peers.get(client) {
                if seen.elapsed() <= SIGHTING_LIFETIME {
                    return Ok(Some(peer.clone()));
                }
            }
            state.target = Some(client.to_owned());
        }
        let _scan = TargetScan(self);
        self.platform.start_scan()?;
        let sightings = async {
            loop {
                {
                    let state = self.state.lock().unwrap();
                    if !state.available {
                        return None;
                    }
                    if let Some((peer, seen)) = state.peers.get(client) {
                        if seen.elapsed() <= SIGHTING_LIFETIME {
                            return Some(peer.clone());
                        }
                    }
                }
                self.sightings.notified().await;
            }
        };
        Ok(tokio::time::timeout(timeout, sightings)
            .await
            .ok()
            .flatten())
    }

    async fn connect(&'static self, client: &str, channel: ble::Channel) -> Result<Link, String> {
        let guard = self.link.lock().await;
        self.connect_locked(client, channel, guard).await
    }

    async fn connect_locked(
        &'static self,
        client: &str,
        channel: ble::Channel,
        guard: tokio::sync::MutexGuard<'static, ()>,
    ) -> Result<Link, String> {
        self.server.retire_outbound().await;
        let task = self.outbound.lock().unwrap().take();
        if let Some(task) = task {
            let _ = task.await;
        }
        if channel == ble::Channel::Http && self.server.connection(client).is_some() {
            return Err("Bluetooth stream already established by peer".into());
        }
        let peer = self
            .locate(client, SIGHTING_LIFETIME)
            .await?
            .ok_or("Bluetooth device is no longer nearby")?;
        let (sender, incoming) = mpsc::channel(128);
        let connection = self
            .platform
            .connect(peer.clone(), client.to_owned(), channel, sender)
            .await?;
        let fragmented = connection.fragmented();
        log::debug!(
            "Bluetooth transport connected: {}",
            if fragmented {
                "GATT fragments"
            } else {
                "L2CAP"
            }
        );
        Ok(Link {
            peer,
            connection,
            _guard: guard,
            incoming,
            mode: if fragmented {
                Mode::Fragments(ble::Assembler::default())
            } else {
                Mode::Stream(StreamInbox::default())
            },
        })
    }
}

enum Mode {
    Stream(StreamInbox),
    Fragments(ble::Assembler),
}

// Core decodes every complete message in a read. Keep those the caller has not consumed yet.
#[derive(Default)]
struct StreamInbox {
    decoder: ble::Decoder,
    pending: VecDeque<(ble::Channel, Vec<u8>)>,
}

impl StreamInbox {
    fn push(&mut self, bytes: &[u8]) -> Result<(), String> {
        for frame in self
            .decoder
            .push(bytes)
            .map_err(|error| error.to_string())?
        {
            match frame {
                ble::StreamFrame::Legacy(channel, payload) => {
                    self.pending.push_back((channel, payload))
                }
                ble::StreamFrame::Duplex(_) => {
                    return Err("Unexpected duplex frame on legacy stream".into());
                }
            }
        }
        Ok(())
    }

    fn take(&mut self, channel: ble::Channel) -> Option<Vec<u8>> {
        // One exchange owns the stream and reads only its own channel.
        while let Some((found, payload)) = self.pending.pop_front() {
            if found == channel {
                return Some(payload);
            }
        }
        None
    }
}

struct Link {
    peer: String,
    connection: platform::Connection,
    _guard: tokio::sync::MutexGuard<'static, ()>,
    incoming: mpsc::Receiver<Vec<u8>>,
    mode: Mode,
}

impl Link {
    async fn supports_duplex(&mut self, client: &str, payload: &[u8]) -> Result<bool, String> {
        let mut state = ble::DuplexState::default();
        state
            .expect_peer(client)
            .map_err(|error| error.to_string())?;
        if self.connection.fragmented() || !state.can_request(payload) {
            return Ok(false);
        }
        let discover = ble::nearby_message(&[], DISCOVER_REQUEST.as_bytes())
            .map_err(|error| error.to_string())?;
        self.send(ble::Channel::Nearby, &discover).await?;
        let Some(reply) = self
            .receive(ble::Channel::Nearby, Duration::from_secs(15))
            .await?
        else {
            return Err("Bluetooth discovery timed out".into());
        };
        let reply: DiscoverReply = plain_libs::serde_json::from_str(&nearby_message(reply)?)
            .map_err(|error| error.to_string())?;
        // Discovery is a version hint; only Core authentication binds the session.
        Ok(reply.ble_stream_version == Some(ble::STREAM_VERSION))
    }

    fn promote(self, client: &str) -> Result<(u64, tokio::sync::MutexGuard<'static, ()>), String> {
        let Self {
            peer,
            connection,
            _guard,
            mut incoming,
            mode,
        } = self;
        let Mode::Stream(inbox) = mode else {
            return Err("Bluetooth stream is fragmented".into());
        };
        if !inbox.pending.is_empty() {
            return Err("Unexpected Bluetooth messages before duplex negotiation".into());
        }
        let (outgoing, mut outbound) = mpsc::channel(4);
        let radio = radio();
        let generation =
            radio
                .server
                .attach_outbound(peer, client.to_owned(), outgoing, inbox.decoder)?;
        let task = tokio::spawn(async move {
            loop {
                tokio::select! {
                    bytes = incoming.recv() => match bytes {
                        Some(bytes) if !bytes.is_empty() && radio.server.push(generation, &bytes) => {},
                        _ => break,
                    },
                    bytes = outbound.recv() => match bytes {
                        Some(bytes) => {
                            if connection.write(bytes).await.is_err() { break; }
                        },
                        None => break,
                    }
                }
            }
            radio.server.detach(generation);
        });
        *radio.outbound.lock().unwrap() = Some(task);
        Ok((generation, _guard))
    }

    async fn send(&mut self, channel: ble::Channel, payload: &[u8]) -> Result<(), String> {
        if !self.connection.fragmented() {
            let bytes = ble::encode(channel, payload).map_err(|error| error.to_string())?;
            return self.connection.write(bytes).await;
        }
        // Pairing can resend the same request on the same GATT connection.
        // Keep its exchange ID so a late confirmation still belongs to it.
        for sequence in 0.. {
            let Some(frame) = ble::frame(payload, 1, sequence, self.connection.write_limit())
                .map_err(|error| error.to_string())?
            else {
                break;
            };
            self.connection.write(frame).await?;
        }
        Ok(())
    }

    async fn receive(
        &mut self,
        channel: ble::Channel,
        timeout: Duration,
    ) -> Result<Option<Vec<u8>>, String> {
        if let Mode::Stream(inbox) = &mut self.mode {
            if let Some(payload) = inbox.take(channel) {
                return Ok(Some(payload));
            }
        }
        match tokio::time::timeout(timeout, async {
            while let Some(bytes) = self.incoming.recv().await {
                if bytes.is_empty() {
                    return Err("Bluetooth device disconnected".into());
                }
                match &mut self.mode {
                    Mode::Stream(inbox) => {
                        inbox.push(&bytes)?;
                        if let Some(payload) = inbox.take(channel) {
                            return Ok(Some(payload));
                        }
                    }
                    Mode::Fragments(assembler) => {
                        let message = assembler.push(&bytes).map_err(|error| error.to_string())?;
                        if assembler.info() != 1 {
                            return Err("Unexpected Bluetooth fragment".into());
                        }
                        if let Some(message) = message {
                            return Ok(Some(message));
                        }
                    }
                }
            }
            Err("Bluetooth device disconnected".into())
        })
        .await
        {
            Ok(result) => result,
            Err(_) => Ok(None),
        }
    }
}

fn nearby_message(message: Vec<u8>) -> Result<String, String> {
    let payload = ble::nearby_body(&message).map_err(|error| error.to_string())?;
    String::from_utf8(payload.to_vec()).map_err(|error| error.to_string())
}

pub fn transport_available() -> bool {
    radio().state.lock().unwrap().available
}

pub async fn prewarm_scan(params: Value) -> Result<Value, String> {
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct Request {
        client_id: String,
        timeout_ms: u64,
    }
    let request: Request =
        plain_libs::serde_json::from_value(params).map_err(|error| error.to_string())?;
    let radio = radio();
    let _guard = radio.link.lock().await;
    let found = radio
        .locate(
            &request.client_id,
            Duration::from_millis(request.timeout_ms),
        )
        .await?;
    Ok(json!(found.map(|_| request.client_id)))
}

pub async fn exchange(params: Value, nearby: bool) -> Result<Value, String> {
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Request {
        client_id: String,
        request: String,
        confirm_connection: Option<String>,
        connection_id: Option<String>,
    }
    let request: Request =
        plain_libs::serde_json::from_value(params).map_err(|error| error.to_string())?;
    if let Some(connection) = request.confirm_connection {
        if nearby || request.connection_id.is_some() || !request.request.is_empty() {
            return Err("Invalid Bluetooth stream confirmation".into());
        }
        let generation = connection
            .parse::<u64>()
            .map_err(|_| "Invalid Bluetooth stream ID")?;
        radio().server.confirm(generation, &request.client_id)?;
        return Ok(json!({"response": ""}));
    }
    let bytes = base64_decode_checked(&request.request).map_err(|error| error.to_string())?;
    let channel = if nearby {
        ble::Channel::Nearby
    } else {
        ble::Channel::Http
    };
    let timeout = Duration::from_secs(if nearby { 15 } else { 115 });
    let response = tokio::time::timeout(timeout, async {
        let radio = radio();
        if let Some(connection) = request.connection_id.as_deref() {
            if nearby {
                return Err("Invalid Bluetooth stream request".into());
            }
            let generation = connection
                .parse::<u64>()
                .map_err(|_| "Invalid Bluetooth stream ID")?;
            let response = radio
                .server
                .exchange(generation, &request.client_id, &bytes, true)
                .await?;
            return Ok::<_, String>((Some(response), Some(generation.to_string())));
        }
        if !nearby {
            if let Some(generation) = radio.server.connection(&request.client_id) {
                let response = radio
                    .server
                    .exchange(generation, &request.client_id, &bytes, false)
                    .await?;
                return Ok::<_, String>((Some(response), Some(generation.to_string())));
            }
        }

        let guard = radio.link.lock().await;
        // A simultaneous exchange may have established the connection while waiting.
        if !nearby {
            if let Some(generation) = radio.server.connection(&request.client_id) {
                drop(guard);
                let response = radio
                    .server
                    .exchange(generation, &request.client_id, &bytes, false)
                    .await?;
                return Ok((Some(response), Some(generation.to_string())));
            }
        }
        let mut link = match radio
            .connect_locked(&request.client_id, channel, guard)
            .await
        {
            Ok(link) => link,
            Err(error) => {
                // A peer may have connected and authenticated from the other direction.
                if !nearby {
                    if let Some(generation) = radio.server.connection(&request.client_id) {
                        let response = radio
                            .server
                            .exchange(generation, &request.client_id, &bytes, false)
                            .await?;
                        return Ok((Some(response), Some(generation.to_string())));
                    }
                }
                return Err(error);
            }
        };
        if !nearby {
            if let Some(generation) = radio.server.connection(&request.client_id) {
                drop(link);
                let response = radio
                    .server
                    .exchange(generation, &request.client_id, &bytes, false)
                    .await?;
                return Ok((Some(response), Some(generation.to_string())));
            }
        }
        if !nearby && link.supports_duplex(&request.client_id, &bytes).await? {
            let (generation, _guard) = link.promote(&request.client_id)?;
            let response = radio
                .server
                .exchange(generation, &request.client_id, &bytes, false)
                .await?;
            return Ok((Some(response), Some(generation.to_string())));
        }
        link.send(channel, &bytes).await?;
        Ok((link.receive(channel, timeout).await?, None))
    })
    .await
    .map_err(|_| "Bluetooth exchange timed out")??;
    if nearby {
        Ok(json!({"payload": response.0.map(nearby_message).transpose()?}))
    } else if let Some(connection) = response.1 {
        Ok(
            json!({"response": response.0.as_deref().map(base64_encode), "connectionId": connection}),
        )
    } else {
        Ok(json!({"response": response.0.as_deref().map(base64_encode)}))
    }
}

pub async fn pair(method: &str, params: Value) -> Result<Value, String> {
    let generation = params["generation"]
        .as_str()
        .ok_or("Missing Bluetooth pairing generation")?;
    let mut paired = radio().pairing.lock().await;
    if method == "blePairConnect" {
        if paired.is_some() {
            return Err("Bluetooth pairing is already active".into());
        }
        let client = params["clientId"]
            .as_str()
            .ok_or("Missing Bluetooth device identity")?;
        let link = radio().connect(client, ble::Channel::Nearby).await?;
        *paired = Some((generation.to_owned(), link));
        return Ok(Value::Bool(true));
    }
    if method == "blePairClose" {
        if paired
            .as_ref()
            .is_some_and(|(current, _)| current == generation)
        {
            paired.take();
        }
        return Ok(Value::Bool(true));
    }
    let (_, link) = paired
        .as_mut()
        .filter(|(current, _)| current == generation)
        .ok_or("Bluetooth pairing is no longer active")?;
    match method {
        "blePairSend" => {
            let packet = params["packet"]
                .as_str()
                .ok_or("Missing Bluetooth pairing packet")?;
            let packet = base64_decode_checked(packet).map_err(|error| error.to_string())?;
            link.send(ble::Channel::Nearby, &packet).await?;
            Ok(Value::Bool(true))
        }
        "blePairWait" => {
            let timeout = params["timeoutMs"]
                .as_u64()
                .ok_or("Missing Bluetooth pairing timeout")?
                .clamp(1, 1000);
            let message = link
                .receive(ble::Channel::Nearby, Duration::from_millis(timeout))
                .await?
                .map(nearby_message)
                .transpose()?;
            Ok(json!({"connected": true, "notification": message}))
        }
        _ => Err("Unknown Bluetooth pairing operation".into()),
    }
}

#[cfg(test)]
#[path = "../../../tests/unit/host/ble/stream.rs"]
mod tests;
