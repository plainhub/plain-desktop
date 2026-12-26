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
    }]);
    assert!(!catalog.was_prompted(id));
    assert!(catalog.claim(id.into(), false));
    assert!(!catalog.claim(id.into(), false));
    assert!(catalog.claim(id.into(), true));
    assert!(catalog.was_prompted(id));
    catalog.update(&[], |_| false);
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
    sessions.finished(generation, false);
    assert!(sessions.attachments(vec![first, second]).is_empty());
    assert!(sessions.catalog.claim("1".into(), true));
}
