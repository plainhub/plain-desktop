use super::*;

#[test]
fn only_the_scoped_window_can_cancel_and_an_opening_port_stays_reserved() {
    let state = UsbSessions::default();
    let owner = NativeRequestScope::default();
    let other = NativeRequestScope::default();
    let (generation, canceled) = state.reserve(&owner).unwrap();
    assert!(state.reserve(&other).is_err());
    assert!(!state.cancel(|lease| lease.owner == other.id()));
    assert!(!*canceled.borrow());
    assert!(state.cancel(|lease| lease.owner == owner.id()));
    assert!(*canceled.borrow());
    assert!(state.reserve(&other).is_err());
    state.finished(generation, None);
    let (_, second) = state.reserve(&other).unwrap();
    assert!(!state.cancel(|lease| lease.generation == generation));
    assert!(!*second.borrow());
}

#[test]
fn closed_scope_cannot_reserve_usb() {
    let state = UsbSessions::default();
    let scope = NativeRequestScope::default();
    scope.close();
    assert!(state.reserve(&scope).is_err());
    assert!(state.reserve(&NativeRequestScope::default()).is_ok());
}

fn selected_usb_device() -> u64 {
    std::env::var("PLAIN_USB_SMOKE_DEVICE")
        .expect("select the expected USB attachment ID")
        .parse()
        .expect("decimal USB attachment ID")
}

async fn wait_for_usb_release(sessions: &UsbSessions, seconds: u64) -> Result<(), tokio::time::error::Elapsed> {
    tokio::time::timeout(std::time::Duration::from_secs(seconds), async {
        while sessions.lease.lock().unwrap().is_some() {
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
    })
    .await
}

#[tokio::test]
#[ignore = "requires a USB phone and an operator to unplug it after the health check"]
async fn automatic_usb_attachment_and_physical_release() {
    let expected = selected_usb_device();
    let sessions = UsbSessions::default();
    assert!(usb::watch_interfaces());
    let id = tokio::time::timeout(std::time::Duration::from_secs(5), sessions.next_attachment())
        .await.unwrap().unwrap().expect("a single unambiguous phone");
    assert_eq!(id, expected);
    println!("Automatic USB selection matched the expected phone");
    let root = plain_libs::temporary::tempdir().unwrap();
    let core = Arc::new(
        ContentServer::open_with_cache(&root.path().join("data"), &root.path().join("cache"))
            .unwrap(),
    );
    let (cert, key) = plain_libs::tls::generate_pem(&["localhost".into()]).unwrap();
    core.start_public(0, 0, cert, key).await.unwrap();
    let scope = NativeRequestScope::default();
    connect_for_scope(sessions.clone(), core.clone(), scope, id, false).await.unwrap();
    let runtime = core.runtime();
    let snapshot = runtime.nearby_devices.snapshot();
    let [device] = snapshot.devices.as_slice() else { panic!("expected one USB peer") };
    let peer = plain_rs::infrastructure::db::DPeer::new(
        &device.id, "Fixture", "192.0.2.1", Some(8443), device.device_type,
    );
    let endpoint = peer.base_url().unwrap();
    assert!(endpoint.starts_with("https://[fd"));
    let response = runtime.lan.client.get(format!("{endpoint}/health")).send().await.unwrap();
    assert_eq!(response.text().await.unwrap(), "OK");
    println!("USB health passed. Unplug the phone now.");
    wait_for_usb_release(&sessions, 120).await.expect("physical disconnect");
    assert_eq!(peer.base_url().unwrap(), "https://192.0.2.1:8443");
    println!("USB released and saved network route restored");
    core.stop_core().await;
}

#[tokio::test]
#[ignore = "requires a specifically selected USB-connected Android phone running matching PlainApp"]
async fn selected_android_answers_scoped_usb_connection_probe() {
    let id = selected_usb_device();
    let root = plain_libs::temporary::tempdir().unwrap();
    let core = Arc::new(
        ContentServer::open_with_cache(&root.path().join("data"), &root.path().join("cache"))
            .unwrap(),
    );
    let (cert, key) = plain_libs::tls::generate_pem(&["localhost".into()]).unwrap();
    core.start_public(0, 0, cert, key).await.unwrap();
    let sessions = UsbSessions::default();
    let route = || {
        let (tx, rx) = std::sync::mpsc::channel();
        sessions.route.lock().unwrap().register("view".into(), 1, tauri::ipc::Channel::new(move |body| {
            let tauri::ipc::InvokeResponseBody::Json(json) = body else { panic!("expected route JSON") };
            tx.send(plain_libs::serde_json::from_str::<Option<String>>(&json).unwrap()).unwrap();
            Ok(())
        }));
        rx
    };
    let initial = route();
    assert_eq!(initial.try_recv().unwrap(), None);
    let scope = NativeRequestScope::default();
    let connected = connect_for_scope(sessions.clone(), core.clone(), scope.clone(), id, true)
        .await
        .expect("Android answered the PUSB handshake and unauthenticated /init");
    assert!(!connected.id.is_empty());
    let runtime = core.runtime();
    let snapshot = runtime.nearby_devices.snapshot();
    let [device] = snapshot.devices.as_slice() else {
        panic!("Expected only the selected USB device");
    };
    assert_eq!(initial.try_recv().unwrap().as_deref(), Some(device.id.as_str()));
    let reopened = route();
    assert_eq!(reopened.try_recv().unwrap().as_deref(), Some(device.id.as_str()));
    let address = plain_rs::infrastructure::transport::lan::best(&device.ips, &[]);
    assert!(address.parse::<std::net::Ipv6Addr>().unwrap().is_unique_local());
    let peer = plain_rs::infrastructure::db::DPeer::new(
        &device.id, "Fixture", "192.0.2.1", Some(8443), device.device_type,
    );
    let endpoint = peer.base_url().unwrap();
    let base = endpoint.strip_prefix("https://").unwrap();
    assert_eq!(base, format!("[{address}]:{}", device.port));
    use plain_rs::infrastructure::transport::{contract::peer_graphql_urls, router::TransportType};
    assert_eq!(peer_graphql_urls(&peer), [format!("{endpoint}/peer_graphql")]);
    let mut without_ip = peer.clone();
    without_ip.ip.clear();
    without_ip.port = None;
    let step = runtime.transport.begin(&without_ip, &[TransportType::Lan]).unwrap();
    let ticket = step.ticket.expect("The selected phone has a network route");
    runtime.transport.abort(&ticket);
    assert_eq!(without_ip.base_url().as_deref(), Some(endpoint.as_str()));
    let client = &runtime.lan.client;
    let health = format!("https://{base}/health");
    let response = client.get(&health).send().await.unwrap();
    assert_eq!(response.text().await.unwrap(), "OK");
    let socket = format!("wss://{base}/auth?cid={}", runtime.native_client_id().unwrap());
    let ws = plain_rs::features::services::peers::status_socket::connect(&socket).await.unwrap();
    drop(ws);
    let result = client.post(format!("https://{base}/graphql")).send().await.unwrap();
    assert_eq!(result.status().as_u16(), 401);
    let index = client.get(format!("https://{base}/")).send().await.unwrap();
    let html = index.text().await.unwrap();
    let asset = html.split("src=\"/assets/").nth(1).unwrap().split('"').next().unwrap();
    assert!(asset.ends_with(".js") && !asset.contains('/'));
    let js = client.get(format!("https://{base}/assets/{asset}")).send().await.unwrap();
    assert!(js.status().is_success());
    let bytes = js.bytes().await.unwrap();
    assert!(!bytes.is_empty());
    println!("USB entry SHA256 {}", plain_libs::crypto::hash::sha256_reader(&bytes[..]).unwrap());
    assert!(sessions.cancel(|lease| lease.owner == scope.id()));
    wait_for_usb_release(&sessions, 5)
        .await
        .expect("USB lease released after port close");
    assert!(plain_rs::infrastructure::transport::lan::best(&device.ips, &[]).is_empty());
    assert_eq!(reopened.try_recv().unwrap(), None);
    println!("USB device indicator followed the selected route through reload and release");
    assert!(client.get(health).send().await.is_err());
    assert_eq!(peer.base_url().unwrap(), "https://192.0.2.1:8443");
    assert!(peer_graphql_urls(&without_ip).is_empty());
    assert_eq!(peer_graphql_urls(&peer), ["https://192.0.2.1:8443/peer_graphql"]);
    println!("Network connector selected USB with and without a saved address and released it");
    core.stop_core().await;
}

#[tokio::test]
#[ignore = "requires a stopped, explicitly authorized desktop test profile paired with the selected Android"]
async fn selected_android_acknowledges_one_synthetic_paired_chat_over_usb() {
    use plain_libs::serde_json::{self, json};

    let device_id = selected_usb_device();
    let target = std::env::var("PLAIN_USB_SMOKE_PEER").expect("existing approved paired clientId");
    assert!(plain_rs::features::client_identity::parse(&target).is_some());
    let profile: std::path::PathBuf = std::env::var_os("PLAIN_USB_SMOKE_DATA")
        .expect("explicitly select the stopped desktop test profile")
        .into();
    let cache: std::path::PathBuf = std::env::var_os("PLAIN_USB_SMOKE_CACHE")
        .expect("explicitly select the desktop test profile cache")
        .into();
    assert!(profile.is_absolute() && profile.join("plain.db").is_file());
    assert!(cache.is_absolute());

    let core = Arc::new(crate::bootstrap::open_desktop_core(&profile, &cache).unwrap());
    let scope = NativeRequestScope::default();
    let sessions = UsbSessions::default();
    let result = async {
        connect_for_scope(sessions.clone(), core.clone(), scope.clone(), device_id, true).await?;
        let executor = core.native_graphql().map_err(|_| "native_graphql_unavailable")?;
        let id = plain_rs::features::record_id::generate();
        let marker = format!("USB delivery test {id}");
        println!("USB synthetic chat ID: {id}");
        let request = serde_json::from_value(json!({
            "query": "mutation($id:ID!,$targets:[String!]!,$content:ChatContentInput!){sendChatItems(id:$id,targets:$targets,content:$content){id status}}",
            "variables": {"id":&id,"targets":[format!("peer:{target}")],"content":{"message":{"text":marker}}},
        }))
        .unwrap();
        let answer = tokio::time::timeout(
            std::time::Duration::from_secs(25),
            executor.execute_scoped(request, scope.clone()),
        )
        .await
        .map_err(|_| "synthetic_chat_outcome_unconfirmed")?;
        let answer = serde_json::to_value(answer).unwrap();
        let item = &answer["data"]["sendChatItems"][0];
        if item["id"].as_str() != Some(id.as_str()) || item["status"] != "SENT" {
            return Err("synthetic_chat_delivery_failed");
        }
        let request = serde_json::from_value(json!({
            "query": "query($id:ID!){chatItem(id:$id){id status}}",
            "variables": {"id":&id},
        }))
        .unwrap();
        let reply = serde_json::to_value(executor.execute_scoped(request, scope.clone()).await).unwrap();
        if reply["data"]["chatItem"] != *item {
            return Err("synthetic_chat_receipt_not_stored");
        }
        Ok(())
    }
    .await;
    scope.close();
    let released = wait_for_usb_release(&sessions, 5).await;
    core.stop_core().await;
    released.expect("USB lease released after scoped close");
    result.expect("paired Android acknowledged the single synthetic chat");
}

#[test]
fn linux_packages_limit_usb_access_to_accessories_huawei_mtp_and_adb() {
    let config: tauri::Config =
        plain_libs::serde_json::from_str(include_str!("../../../../tauri.conf.json")).unwrap();
    let destination = std::path::Path::new("/usr/lib/udev/rules.d/70-plainapp-usb.rules");
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    for files in [config.bundle.linux.deb.files, config.bundle.linux.rpm.files] {
        let source = files.get(destination).expect("missing packaged USB rule");
        let rules = std::fs::read_to_string(root.join(source)).unwrap();
        assert_eq!(
            rules.lines().collect::<Vec<_>>(),
            [
                r#"SUBSYSTEM=="usb", ENV{DEVTYPE}=="usb_device", ATTR{idVendor}=="18d1", ATTR{idProduct}=="2d00|2d01", TAG+="uaccess""#,
                r#"SUBSYSTEM=="usb", ENV{DEVTYPE}=="usb_device", ATTR{idVendor}=="12d1", ATTR{idProduct}=="1101", ENV{ID_USB_INTERFACES}=="*:060101:*", TAG+="uaccess""#,
                r#"SUBSYSTEM=="usb", ENV{DEVTYPE}=="usb_device", ENV{ID_USB_INTERFACES}=="*:ff4201:*", TAG+="uaccess""#,
            ]
        );
    }
}

#[cfg(target_os = "macos")]
#[tokio::test]
#[ignore = "requires an attached Android accessory with the phone service paused"]
async fn pending_usb_handshake_survives_a_phone_not_reading_the_first_write() {
    let root = plain_libs::temporary::tempdir().unwrap();
    let core = Arc::new(
        ContentServer::open_with_cache(&root.path().join("data"), &root.path().join("cache"))
            .unwrap(),
    );
    let sessions = UsbSessions::default();
    let scope = NativeRequestScope::default();
    let connection = connect_for_scope(
        sessions.clone(), core.clone(), scope.clone(), selected_usb_device(), false,
    );
    let mut connection = std::pin::pin!(connection);
    use std::time::Duration;
    use tokio::time::timeout;
    match timeout(Duration::from_secs(14), &mut connection).await {
        Err(_) => {}
        Ok(Ok(_)) => panic!("phone service must remain paused"),
        Ok(Err(error)) => panic!("USB handshake terminated early: {error}"),
    }
    scope.close();
    let result = timeout(Duration::from_secs(3), connection).await.unwrap();
    assert_eq!(result.err(), Some("usb_canceled"));
    assert!(sessions.lease.lock().unwrap().is_none());
    core.stop_core().await;
}

#[tokio::test]
#[ignore = "requires one responsive USB accessory"]
async fn automatic_usb_recovers_a_lost_session_but_respects_disconnect() {
    use std::time::Duration;
    use tokio::time::timeout;

    let expected = selected_usb_device();
    let sessions = UsbSessions::default();
    let root = plain_libs::temporary::tempdir().unwrap();
    let core = Arc::new(
        ContentServer::open_with_cache(&root.path().join("data"), &root.path().join("cache"))
            .unwrap(),
    );
    let scope = NativeRequestScope::default();
    let (cert, key) = plain_libs::tls::generate_pem(&["localhost".into()]).unwrap();
    assert!(usb::watch_interfaces());
    for attempt in 0..2 {
        core.start_public(0, 0, cert.clone(), key.clone()).await.unwrap();
        let next = timeout(Duration::from_secs(5), sessions.next_attachment()).await.unwrap().unwrap();
        assert_eq!(next, Some(expected), "lost USB session must select the same attachment");
        connect_for_scope(sessions.clone(), core.clone(), scope.clone(), expected, false)
            .await.unwrap();
        let snapshot = core.runtime().nearby_devices.snapshot();
        let [phone] = snapshot.devices.as_slice() else { panic!("expected one USB peer") };
        let peer = plain_rs::infrastructure::db::DPeer::new(
            &phone.id, "Fixture", "192.0.2.1", Some(8443), phone.device_type,
        );
        let url = peer.base_url().unwrap();
        assert!(url.starts_with("https://[fd"));
        let response = core.runtime().lan.client.get(format!("{url}/health")).send().await.unwrap();
        assert_eq!(response.text().await.unwrap(), "OK");
        if attempt == 0 {
            core.stop_public().await;
        } else {
            assert!(sessions.cancel(|lease| lease.owner == scope.id()));
        }
        wait_for_usb_release(&sessions, 5).await.unwrap();
    }
    assert_eq!(sessions.next_attachment().await.unwrap(), None);
    core.stop_core().await;
}
