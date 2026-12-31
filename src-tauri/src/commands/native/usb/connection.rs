use super::{NativeRequestScope, UsbDevice, UsbSessions};
use crate::host::usb::{self, Port};
use plain_server::server::ContentServer;
use std::{io::ErrorKind, sync::Arc};

pub(super) async fn connect_for_scope(
    sessions: UsbSessions,
    core: Arc<ContentServer>,
    scope: NativeRequestScope,
    device: usb::Device,
    explicit: bool,
) -> Result<UsbDevice, &'static str> {
    let (generation, mut canceled) = sessions.reserve(&scope, &device)?;
    tokio::spawn(async move {
        let watcher = sessions.clone();
        let watcher_scope = scope.clone();
        let mut watcher_stop = canceled.clone();
        let watcher = tokio::spawn(async move {
            tokio::select! {
                _ = watcher_scope.wait_closed() => {
                    watcher.cancel(|lease| lease.generation == generation);
                }
                _ = watcher_stop.wait_for(|stopped| *stopped) => {}
            }
        });
        let result = async {
            let opening = canceled.clone();
            let (device, port) = tokio::task::spawn_blocking(move || {
                Port::connect(device, explicit, || scope.is_closed() || *opening.borrow())
            })
            .await
            .map_err(|_| "usb_worker_failed")??;
            sessions.opened(&device);
            let peer = core
                .connect_usb_host(port, canceled.clone())
                .await
                .map_err(|error| {
                    log::debug!("USB link failed: {error}");
                    if *canceled.borrow() {
                        return "usb_canceled";
                    }
                    match error.kind() {
                        ErrorKind::InvalidData => "usb_invalid_reply",
                        ErrorKind::NotConnected => "usb_phone_service_unavailable",
                        ErrorKind::TimedOut => "usb_timeout",
                        _ => "usb_transfer_failed",
                    }
                })?;
            let mut closed = peer.closed();
            let probe = tokio::select! {
                biased;
                _ = canceled.wait_for(|stopped| *stopped) => Err("usb_canceled"),
                result = peer.probe_remote_access() => result,
            };
            if let Err(error) = probe {
                sessions.cancel(|lease| lease.generation == generation);
                let _ = closed.wait_for(|done| *done).await;
                return Err(error);
            }
            let connected = if *closed.borrow() { None } else { sessions.connected(generation, &device) };
            let Some(connected) = connected else {
                sessions.cancel(|lease| lease.generation == generation);
                let _ = closed.wait_for(|done| *done).await;
                return Err("usb_canceled");
            };
            let client_id = peer.client_id();
            let registered = plain_rs::infrastructure::transport::connector::virtual_address(client_id)
                .and_then(plain_libs::protocols::network::registered)
                .is_some();
            if registered {
                sessions
                    .route
                    .lock()
                    .unwrap()
                    .update(client_id, true);
            }
            let connections = sessions.clone();
            tokio::spawn(async move {
                let _ = closed.wait_for(|done| *done).await;
                if registered {
                    connections.route.lock().unwrap().update(peer.client_id(), false);
                }
                drop(peer);
                connections.finished(generation);
                log::info!("USB transport released");
            });
            Ok(connected)
        }
        .await;
        if result.is_err() {
            watcher.abort();
            sessions.finished(generation);
        }
        result
    })
    .await
    .unwrap_or(Err("usb_worker_failed"))
}

pub(crate) fn watch_devices(sessions: UsbSessions, core: Arc<ContentServer>) {
    if !usb::watch_interfaces() {
        log::warn!("USB attachment notifications unavailable");
    }
    tauri::async_runtime::spawn(async move {
        let scope = NativeRequestScope::default();
        loop {
            usb::ATTACHED.notified().await;
            let devices = match super::devices().await {
                Ok(devices) => devices,
                Err(error) => {
                    log::warn!("USB enumeration failed: {error}");
                    continue;
                }
            };
            for device in sessions.attachments(devices) {
                let sessions = sessions.clone();
                let core = core.clone();
                let scope = scope.clone();
                tokio::spawn(async move {
                    match connect_for_scope(sessions, core, scope, device, false).await {
                        Ok(_) => log::info!("USB transport connected"),
                        Err(error) => log::warn!("USB connection failed: {error}"),
                    }
                });
            }
        }
    });
}
