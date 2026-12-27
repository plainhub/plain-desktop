use super::{NativeRequestScope, UsbDevice, UsbSessions};
use crate::host::usb::{self, Port};
use plain_server::server::ContentServer;
use std::{io::ErrorKind, sync::Arc};

pub(super) async fn connect_for_scope(
    sessions: UsbSessions,
    core: Arc<ContentServer>,
    scope: NativeRequestScope,
    id: u64,
    explicit: bool,
) -> Result<UsbDevice, &'static str> {
    let (generation, mut canceled) = sessions.reserve(&scope)?;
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
                Port::connect(id, explicit, || scope.is_closed() || *opening.borrow())
            })
            .await
            .map_err(|_| "usb_worker_failed")??;
            sessions.selection.lock().unwrap().opened(&device, explicit);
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
            let client_id = peer.client_id();
            if plain_rs::infrastructure::transport::connector::virtual_address(client_id)
                .and_then(plain_libs::protocols::network::registered)
                .is_some()
            {
                sessions
                    .route
                    .lock()
                    .unwrap()
                    .update(Some(client_id.to_owned()));
            }
            let connections = sessions.clone();
            tokio::spawn(async move {
                let _ = closed.wait_for(|done| *done).await;
                drop(peer);
                connections.route.lock().unwrap().update(None);
                connections.finished(generation, Some(device.id));
                log::info!("USB transport released");
            });
            Ok(UsbDevice::from(&device))
        }
        .await;
        if result.is_err() {
            watcher.abort();
            sessions.finished(generation, None);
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
            let id = match sessions.next_attachment().await {
                Ok(Some(id)) => id,
                Ok(None) => continue,
                Err(error) => {
                    log::warn!("USB enumeration failed: {error}");
                    continue;
                }
            };
            let result =
                connect_for_scope(sessions.clone(), core.clone(), scope.clone(), id, false).await;
            match result {
                Ok(_) => log::info!("USB transport connected"),
                Err(error) => log::warn!("USB connection failed: {error}"),
            }
        }
    });
}
