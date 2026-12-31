use super::*;

#[tokio::test]
#[ignore = "requires one Android in file transfer mode, optionally alongside an iPhone"]
async fn usb_file_phone_waits_for_consent() {
    let expected = std::env::var("PLAIN_USB_SMOKE_DEVICE").unwrap();
    let sessions = UsbSessions::default();
    assert!(usb::watch_interfaces());
    tokio::time::timeout(
        std::time::Duration::from_secs(5),
        usb::ATTACHED.notified(),
    )
    .await
    .unwrap();
    assert!(sessions.attachments(super::super::devices().await.unwrap()).is_empty());
    let list = sessions.catalog.devices.borrow().clone();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].id, expected);
    assert_eq!(list[0].mode, usb::Mode::Files);
    assert!(sessions.catalog.claim(expected.clone(), false));
    assert!(!sessions.catalog.claim(expected.clone(), false));
    assert!(
        usb::devices()
            .unwrap()
            .iter()
            .any(|d| d.id.to_string() == expected && d.can_offer())
    );
}

#[test]
fn one_automatic_prompt_across_windows_but_manual_retry_is_allowed() {
    let catalog = Catalog::default();
    let id = "123";
    assert!(!catalog.claim(id.into(), false));
    catalog.devices.send_replace(vec![UsbDevice {
        id: id.into(),
        name: "Phone".into(),
        mode: usb::Mode::Files,
        connected: false,
    }]);
    assert!(!catalog.was_prompted(id));
    assert!(catalog.claim(id.into(), false));
    assert!(!catalog.claim(id.into(), false));
    assert!(catalog.claim(id.into(), true));
    assert!(catalog.was_prompted(id));
    catalog.update(&[], |_| None);
    assert!(!catalog.was_prompted(id));
    assert!(!catalog.claim(id.into(), true));
}

#[test]
fn opening_one_phone_keeps_other_phone_available_for_confirmation() {
    let sessions = UsbSessions::default();
    let first = usb::tests::device(1, 11, false, b"a");
    let second = usb::tests::device(2, 12, false, b"b");
    assert!(sessions.attachments(vec![first.clone(), second.clone()]).is_empty());
    assert!(sessions.catalog.claim("1".into(), false));
    let (generation, _) = sessions.reserve(&super::super::NativeRequestScope::default(), &first).unwrap();
    assert_eq!(sessions.catalog.devices.borrow().iter().map(|d| d.id.as_str()).collect::<Vec<_>>(), ["2"]);
    assert!(sessions.attachments(vec![first.clone(), second.clone()]).is_empty());
    assert!(sessions.catalog.claim("2".into(), false));
    assert!(!sessions.catalog.was_prompted("1"));
    sessions.finished(generation);
    assert!(sessions.attachments(vec![first, second]).is_empty());
    assert!(sessions.catalog.claim("1".into(), true));
}

#[test]
fn switched_and_automatic_attachments_publish_only_after_probe_and_can_reconnect() {
    let sessions = UsbSessions::default();
    let scope = super::super::NativeRequestScope::default();
    let auto_scope = super::super::NativeRequestScope::default();
    let initial = usb::tests::device(1, 11, false, b"a");
    let automatic = usb::tests::device(2, 12, true, b"b");
    let connected = usb::tests::device(3, 11, true, b"a");
    let snapshot = || sessions.catalog.devices.borrow().iter()
        .map(|row| (row.id.clone(), row.connected)).collect::<Vec<_>>();
    assert_eq!(sessions.attachments(vec![initial.clone(), automatic.clone()]).iter().map(|d| d.id).collect::<Vec<_>>(), [2]);
    assert_eq!(snapshot(), [("1".into(), false)]);
    assert!(sessions.catalog.claim("1".into(), true));
    let (manual, _) = sessions.reserve(&scope, &initial).unwrap();
    let (auto, _) = sessions.reserve(&auto_scope, &automatic).unwrap();
    sessions.opened(&connected);
    assert!(sessions.attachments(vec![initial, connected.clone(), automatic.clone()]).is_empty());
    assert!(snapshot().is_empty());
    assert!(sessions.connected(manual, &connected).unwrap().connected);
    assert_eq!(sessions.connected(auto, &automatic).unwrap().id, "2");
    assert_eq!(snapshot(), [("3".into(), true), ("2".into(), true)]);
    assert!(!sessions.catalog.claim("3".into(), true));
    assert!(sessions.disconnect(&scope, 1).is_none());
    assert!(sessions.disconnect(&scope, 2).is_some());
    sessions.finished(auto);
    assert_eq!(snapshot(), [("3".into(), true), ("2".into(), false)]);
    assert!(sessions.attachments(vec![connected.clone(), automatic.clone()]).is_empty());
    assert!(sessions.catalog.claim("2".into(), true));
    let (reconnected, _) = sessions.reserve(&scope, &automatic).unwrap();
    assert!(sessions.connected(reconnected, &automatic).is_some());
    assert!(sessions.disconnect(&scope, 3).is_some());
    sessions.finished(manual);
    assert!(sessions.attachments(vec![connected.clone(), automatic.clone()]).is_empty());
    assert!(sessions.catalog.claim("3".into(), true));
    let (manual_again, _) = sessions.reserve(&scope, &connected).unwrap();
    assert!(sessions.connected(manual_again, &connected).is_some());
    sessions.attachments(vec![automatic.clone()]);
    assert_eq!(snapshot(), [("2".into(), true)]);
    sessions.finished(manual_again);
    let replug = usb::tests::device(4, 11, true, b"a");
    assert_eq!(sessions.attachments(vec![replug, automatic]).iter().map(|d| d.id).collect::<Vec<_>>(), [4]);
    assert_eq!(snapshot(), [("2".into(), true)]);
}
