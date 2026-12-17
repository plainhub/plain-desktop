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
    state.finished(generation);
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
        .expect("explicitly select a Mac IORegistry device ID")
        .parse()
        .expect("decimal IORegistry device ID")
}

async fn wait_for_usb_release(sessions: &UsbSessions) -> Result<(), tokio::time::error::Elapsed> {
    tokio::time::timeout(std::time::Duration::from_secs(5), async {
        while sessions.0.lock().unwrap().is_some() {
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
    })
    .await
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
    let sessions = UsbSessions::default();
    let scope = NativeRequestScope::default();
    let connected = connect_for_scope(sessions.clone(), core.clone(), scope.clone(), id)
        .await
        .expect("Android answered the PUSB handshake and unauthenticated /init");
    assert!(!connected.id.is_empty());
    assert!(sessions.cancel(|lease| lease.owner == scope.id()));
    wait_for_usb_release(&sessions)
        .await
        .expect("USB lease released after port close");
    core.stop_core().await;
}

#[tokio::test]
#[ignore = "requires a stopped, explicitly authorized Mac test profile paired with the selected Android"]
async fn selected_android_acknowledges_one_synthetic_paired_chat_over_usb() {
    use plain_libs::serde_json::{self, json};

    let device_id = selected_usb_device();
    let target = std::env::var("PLAIN_USB_SMOKE_PEER").expect("existing approved paired clientId");
    assert!(plain_rs::features::client_identity::parse(&target).is_some());
    let profile: std::path::PathBuf = std::env::var_os("PLAIN_USB_SMOKE_DATA")
        .expect("explicitly select the stopped Mac test profile")
        .into();
    let cache: std::path::PathBuf = std::env::var_os("PLAIN_USB_SMOKE_CACHE")
        .expect("explicitly select the Mac test profile cache")
        .into();
    assert!(profile.is_absolute() && profile.join("plain.db").is_file());
    assert!(cache.is_absolute());

    let core = Arc::new(crate::bootstrap::open_desktop_core(&profile, &cache).unwrap());
    let scope = NativeRequestScope::default();
    let sessions = UsbSessions::default();
    let result = async {
        connect_for_scope(sessions.clone(), core.clone(), scope.clone(), device_id).await?;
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
    let released = wait_for_usb_release(&sessions).await;
    core.stop_core().await;
    released.expect("USB lease released after scoped close");
    result.expect("paired Android acknowledged the single synthetic chat");
}
