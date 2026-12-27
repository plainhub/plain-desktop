use super::*;

#[tokio::test]
#[ignore = "requires one Android in file transfer mode, optionally alongside an iPhone"]
async fn usb_file_phone_waits_for_consent() {
    let expected = std::env::var("PLAIN_USB_SMOKE_DEVICE").unwrap();
    let sessions = UsbSessions::default();
    assert!(usb::watch_interfaces());
    let auto = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        sessions.next_attachment(),
    )
    .await
    .unwrap()
    .unwrap();
    assert_eq!(auto, None);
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
    catalog.update(&[], false);
    assert!(!catalog.was_prompted(id));
    assert!(!catalog.claim(id.into(), true));
}
