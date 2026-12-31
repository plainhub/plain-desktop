use super::*;
use usb::tests::device;

#[test]
fn only_a_live_validated_window_can_disconnect_an_established_lease() {
    let state = UsbSessions::default();
    let views = NativeViews::default();
    let owner = views.scope("main");
    let other = views.scope("other");
    let phone = device(1, 1, true, b"a");
    let (generation, canceled) = state.reserve(&owner, &phone).unwrap();
    assert!(state.reserve(&other, &phone).is_err());
    assert!(state.disconnect(&other, 1).is_none());
    assert!(state.connected(generation, &phone).unwrap().connected);
    assert!(views.existing_scope("other", owner.id()).is_err());
    assert!(state.disconnect(&other, 99).is_none());
    let stale = NativeRequestScope::default();
    stale.close();
    assert!(state.disconnect(&stale, 1).is_none());
    assert!(!*canceled.borrow());
    let trusted = views.existing_scope("other", other.id()).unwrap();
    let mut stopped = state.disconnect(&trusted, 1).unwrap();
    assert!(*canceled.borrow());
    assert!(state.reserve(&other, &phone).is_err());
    assert!(*stopped.borrow_and_update());
    assert!(!stopped.has_changed().unwrap());
    state.finished(generation);
    assert!(stopped.has_changed().is_err());
    let (_, second) = state.reserve(&other, &phone).unwrap();
    assert!(!state.cancel(|lease| lease.generation == generation));
    assert!(!*second.borrow());
}

#[test]
fn closed_scope_cannot_reserve_usb() {
    let state = UsbSessions::default();
    let scope = NativeRequestScope::default();
    scope.close();
    let phone = device(1, 1, true, b"a");
    assert!(state.reserve(&scope, &phone).is_err());
    assert!(state.reserve(&NativeRequestScope::default(), &phone).is_ok());
}

#[test]
fn pending_phone_does_not_block_another_attachment_or_cancel_its_session() {
    let sessions = UsbSessions::default();
    let owner = NativeRequestScope::default();
    let first = device(1, 11, false, b"a");
    let second = device(2, 12, true, b"b");
    let switched = device(3, 11, true, b"a");
    let (a, canceled) = sessions.reserve(&owner, &first).unwrap();
    let fresh = sessions.attachments(vec![switched.clone(), second.clone()]);
    assert_eq!(fresh.iter().map(|d| d.id).collect::<Vec<_>>(), [2]);
    assert!(sessions.reserve(&owner, &switched).is_err());
    let (b, active) = sessions.reserve(&owner, &second).unwrap();
    sessions.opened(&switched);
    let phones = vec![switched, second];
    assert!(sessions.attachments(phones.clone()).is_empty());
    assert!(sessions.connected(a, &phones[0]).is_some());
    assert!(sessions.connected(b, &phones[1]).is_some());
    assert!(sessions.disconnect(&owner, 3).is_some());
    assert!(*canceled.borrow());
    assert!(!*active.borrow());
    sessions.finished(a);
    assert!(sessions.attachments(phones.clone()).is_empty());
    sessions.finished(b);
    let retry = sessions.attachments(phones);
    assert_eq!(retry.iter().map(|d| d.id).collect::<Vec<_>>(), [2]);
}

#[test]
fn replug_during_release_waits_for_its_port_and_leaves_the_other_phone_connected() {
    let sessions = UsbSessions::default();
    let scope = NativeRequestScope::default();
    let (a, _) = sessions.reserve(&scope, &device(1, 11, true, b"a")).unwrap();
    let second = device(2, 12, true, b"b");
    let (_, active) = sessions.reserve(&scope, &second).unwrap();
    let phones = vec![device(3, 11, true, b"a"), second];
    assert!(sessions.attachments(phones.clone()).is_empty());
    sessions.finished(a);
    let fresh = sessions.attachments(phones);
    assert_eq!(fresh.iter().map(|d| d.id).collect::<Vec<_>>(), [3]);
    assert!(!*active.borrow());
}

fn routes(sessions: &UsbSessions) -> tokio::sync::mpsc::UnboundedReceiver<Vec<String>> {
    let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
    sessions.route.lock().unwrap().register("view".into(), 1, tauri::ipc::Channel::new(move |body| {
        let tauri::ipc::InvokeResponseBody::Json(json) = body else { panic!("expected route JSON") };
        tx.send(plain_libs::serde_json::from_str(&json).unwrap()).unwrap();
        Ok(())
    }));
    rx
}

#[test]
fn usb_route_snapshots_preserve_other_phones_on_reload_and_release() {
    let sessions = UsbSessions::default();
    let mut initial = routes(&sessions);
    assert!(initial.try_recv().unwrap().is_empty());
    sessions.route.lock().unwrap().update("b", true);
    sessions.route.lock().unwrap().update("a", true);
    assert_eq!(initial.try_recv().unwrap(), ["b"]);
    assert_eq!(initial.try_recv().unwrap(), ["a", "b"]);
    let mut reopened = routes(&sessions);
    assert_eq!(reopened.try_recv().unwrap(), ["a", "b"]);
    sessions.route.lock().unwrap().update("a", false);
    assert_eq!(reopened.try_recv().unwrap(), ["b"]);
    sessions.route.lock().unwrap().update("b", false);
    assert!(reopened.try_recv().unwrap().is_empty());
}

fn selected_usb_device() -> usb::Device {
    let id: u64 = std::env::var("PLAIN_USB_SMOKE_DEVICE")
        .expect("select the expected USB attachment ID")
        .parse()
        .expect("decimal USB attachment ID");
    usb::devices().unwrap().into_iter().find(|d| d.id == id).expect("selected USB device")
}

async fn next_attachments(sessions: &UsbSessions) -> Vec<usb::Device> {
    tokio::time::timeout(std::time::Duration::from_secs(5), usb::ATTACHED.notified()).await.unwrap();
    sessions.attachments(devices().await.unwrap())
}

async fn wait_for_usb_count(sessions: &UsbSessions, count: usize, seconds: u64) -> Result<(), tokio::time::error::Elapsed> {
    tokio::time::timeout(std::time::Duration::from_secs(seconds), async {
        while sessions.state.lock().unwrap().leases.len() != count {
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
    let id = next_attachments(&sessions).await.into_iter().find(|d| d.id == expected.id).unwrap();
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
    wait_for_usb_count(&sessions, 0, 120).await.expect("physical disconnect");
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
    let mut initial = routes(&sessions);
    assert_eq!(initial.try_recv().unwrap(), Vec::<String>::new());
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
    assert_eq!(initial.try_recv().unwrap(), [device.id.as_str()]);
    let mut reopened = routes(&sessions);
    assert_eq!(reopened.try_recv().unwrap(), [device.id.as_str()]);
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
    scope.close();
    wait_for_usb_count(&sessions, 0, 5)
        .await
        .expect("USB lease released after port close");
    assert!(plain_rs::infrastructure::transport::lan::best(&device.ips, &[]).is_empty());
    assert_eq!(reopened.try_recv().unwrap(), Vec::<String>::new());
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
    let released = wait_for_usb_count(&sessions, 0, 5).await;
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
        sessions.clone(), core.clone(), scope.clone(), selected_usb_device(), true,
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
    assert!(sessions.state.lock().unwrap().leases.is_empty());
    core.stop_core().await;
}

#[tokio::test]
#[ignore = "requires one responsive USB accessory"]
async fn automatic_usb_recovers_a_lost_session_but_respects_disconnect() {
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
        let next = next_attachments(&sessions).await.into_iter().find(|d| d.id == expected.id)
            .expect("lost USB session must select the same attachment");
        connect_for_scope(sessions.clone(), core.clone(), scope.clone(), next, false)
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
            scope.close();
        }
        wait_for_usb_count(&sessions, 0, 5).await.unwrap();
    }
    assert!(next_attachments(&sessions).await.is_empty());
    core.stop_core().await;
}

#[tokio::test]
#[ignore = "requires two connected phones running PlainApp with remote access enabled"]
async fn two_usb_phones_answer_independently_and_keep_the_remaining_route() {
    use std::time::Duration;
    use tokio::time::timeout;

    let phones = devices().await.unwrap();
    assert_eq!(phones.len(), 2, "expected exactly two USB phones");
    let root = plain_libs::temporary::tempdir().unwrap();
    let core = Arc::new(
        ContentServer::open_with_cache(&root.path().join("data"), &root.path().join("cache"))
            .unwrap(),
    );
    let (cert, key) = plain_libs::tls::generate_pem(&["localhost".into()]).unwrap();
    core.start_public(0, 0, cert, key).await.unwrap();
    let sessions = UsbSessions::default();
    let mut updates = routes(&sessions);
    assert!(updates.try_recv().unwrap().is_empty());
    watch_devices(sessions.clone(), core.clone());
    let mut snapshot = async || {
        timeout(Duration::from_secs(40), updates.recv()).await
            .expect("USB route change timed out").unwrap()
    };
    assert_eq!(snapshot().await.len(), 1);
    println!("First USB route registered");
    let both = snapshot().await;
    assert_eq!(both.len(), 2);
    assert_eq!(sessions.state.lock().unwrap().leases.len(), 2);
    let nearby = core.runtime().nearby_devices.snapshot();
    let health = async |id: &str| {
        let phone = nearby.devices.iter().find(|d| d.id == id).expect("USB peer");
        let peer = plain_rs::infrastructure::db::DPeer::new(
            id, "Fixture", "192.0.2.1", Some(8443), phone.device_type,
        );
        let url = peer.base_url().unwrap();
        assert!(url.starts_with("https://[fd"));
        let response = core.runtime().lan.client.get(format!("{url}/health")).send().await.unwrap();
        assert_eq!(response.text().await.unwrap(), "OK");
        url
    };
    let (first, second) = tokio::join!(health(&both[0]), health(&both[1]));
    assert_ne!(first, second);
    println!("Two distinct concurrent USB health requests passed");
    let scope = NativeRequestScope::default();
    for phone in phones {
        let id = sessions.state.lock().unwrap().leases[&phone.location].device_id;
        assert!(sessions.cancel(|lease| lease.device_id == id));
        let remaining = snapshot().await;
        assert_eq!(remaining.len(), 1);
        assert!(both.contains(&remaining[0]));
        let (expected, removed) = if remaining[0] == both[0] {
            (&first, &second)
        } else {
            (&second, &first)
        };
        wait_for_usb_count(&sessions, 1, 5).await.unwrap();
        assert_eq!(&health(&remaining[0]).await, expected);
        assert!(core.runtime().lan.client.get(format!("{removed}/health")).send().await.is_err());
        let device = devices().await.unwrap().into_iter().find(|d| d.id == id).unwrap();
        connect_for_scope(sessions.clone(), core.clone(), scope.clone(), device, true).await.unwrap();
        assert_eq!(snapshot().await, both);
        let pair = tokio::join!(health(&both[0]), health(&both[1]));
        assert_eq!(pair, (first.clone(), second.clone()));
    }
    println!("Each remaining USB route answered across release and reconnect of the other phone");
    scope.close();
    assert_eq!(snapshot().await.len(), 1);
    assert!(snapshot().await.is_empty());
    wait_for_usb_count(&sessions, 0, 5).await.unwrap();
    core.stop_core().await;
}
