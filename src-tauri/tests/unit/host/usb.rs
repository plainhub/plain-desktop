use super::*;

fn device(id: u64, location: u32, accessory: bool, serial: &[u8]) -> Device {
    Device {
        id,
        location: location.to_string(),
        #[cfg(not(target_os = "macos"))]
        address: Default::default(),
        accessory,
        mode: Mode::Unknown,
        name: "USB device".into(),
        serial: (!serial.is_empty()).then(|| serial.to_vec()),
    }
}

#[test]
fn reenumeration_requires_port_serial_and_new_accessory_identity() {
    let before = device(7, 11, false, b"device");
    assert!(reenumerated(&before, &device(42, 11, true, b"device")));
    assert!(!reenumerated(&before, &device(7, 11, true, b"device")));
    assert!(!reenumerated(&before, &device(42, 11, false, b"device")));
    assert!(!reenumerated(&before, &device(42, 12, true, b"device")));
    assert!(!reenumerated(&before, &device(42, 11, true, b"wrong")));
    assert!(!reenumerated(&before, &device(42, 11, true, b"")));
    assert!(!reenumerated(
        &device(7, 11, false, b""),
        &device(42, 11, true, b"")
    ));
}

#[test]
fn selected_phone_reconnects_with_a_new_id_only_once_per_attachment() {
    let mut selected = Selection::default();
    selected.opened(&device(42, 11, true, b"selected"), true);
    assert_eq!(selected.next(&[]), None);
    let other = device(43, 11, false, b"other");
    assert_eq!(selected.next(std::slice::from_ref(&other)), None);
    let again = device(44, 12, true, b"selected");
    assert_eq!(selected.next(&[other, again.clone()]), Some(44));
    assert_eq!(selected.next(&[again]), None);
    let mut selected = Selection::default();
    selected.opened(&device(45, 12, true, b"selected"), true);
    assert_eq!(selected.next(&[device(45, 12, true, b"selected")]), None);
    assert_eq!(
        selected.next(&[device(46, 11, true, b"selected")]),
        Some(46)
    );
}

#[test]
fn ambiguous_or_missing_serial_never_selects_another_phone() {
    let mut selected = Selection::default();
    selected.opened(&device(7, 11, false, b"selected"), true);
    assert_eq!(
        selected.next(&[
            device(8, 11, false, b"selected"),
            device(9, 12, false, b"selected")
        ]),
        None
    );
    let mut unnamed = Selection::default();
    unnamed.opened(&device(7, 11, true, b""), true);
    assert_eq!(unnamed.next(&[device(8, 11, true, b"")]), None);
}

#[test]
fn startup_never_switches_a_phone_without_confirmation() {
    let mut selection = Selection::default();
    let phones = [device(10, 11, false, b"phone")];
    assert_eq!(selection.next(&phones), None);
    assert!(phones[0].require_confirmation(false).is_err());
    assert!(phones[0].require_confirmation(true).is_ok());
    assert_eq!(selection.next(&phones), None);
}

#[test]
fn attachment_selects_only_the_new_phone_among_existing_devices() {
    let mut selection = Selection::default();
    let mut phones = vec![device(1, 1, false, b"a"), device(2, 2, false, b"b")];
    assert_eq!(selection.next(&phones), None);
    phones.insert(1, device(3, 3, true, b"c"));
    assert_eq!(selection.next(&phones), Some(3));
    assert_eq!(selection.next(&phones), None);
}

#[test]
fn accessory_switch_is_not_a_second_attachment_and_replug_works() {
    let mut selection = Selection::default();
    let phone = device(1, 1, false, b"phone");
    assert_eq!(selection.next(&[phone]), None);
    let accessory = device(2, 1, true, b"phone");
    selection.opened(&accessory, false);
    assert_eq!(selection.next(&[accessory]), None);
    assert_eq!(selection.next(&[]), None);
    assert_eq!(selection.next(&[device(3, 2, false, b"phone")]), None);
}

#[test]
fn startup_prefers_one_accessory_and_rejects_ambiguous_devices() {
    let mut selection = Selection::default();
    let mut phones = vec![device(1, 1, false, b"a"), device(2, 2, true, b"b")];
    assert_eq!(selection.next(&phones), Some(2));
    phones.push(device(3, 3, true, b"c"));
    assert_eq!(Selection::default().next(&phones), None);
    assert_eq!(Selection::default().next(&[device(4, 4, false, b"")]), None);
}

#[test]
fn accessory_negotiation_stops_on_unsupported_version_or_failed_control() {
    for version in [0u16, 1, 2, 3] {
        let mut calls = Vec::new();
        let result = switch(|input, code, index, data| {
            calls.push((input, code, index));
            if input {
                data.copy_from_slice(&version.to_le_bytes())
            }
            Ok(())
        });
        assert_eq!(calls[0], (true, 51, 0));
        if matches!(version, 1 | 2) {
            assert!(result.is_ok());
            assert_eq!(
                calls[1..],
                [
                    (false, 52, 0),
                    (false, 52, 1),
                    (false, 52, 2),
                    (false, 52, 3),
                    (false, 53, 0)
                ]
            );
        } else {
            assert_eq!(result, Err("usb_accessory_unsupported"));
            assert_eq!(calls.len(), 1);
        }
    }
    let mut attempts = 0;
    assert_eq!(
        switch(|input, _, _, data| {
            attempts += 1;
            if input {
                data.copy_from_slice(&[2, 0]);
                Ok(())
            } else {
                Err("transfer failed")
            }
        }),
        Err("transfer failed")
    );
    assert_eq!(attempts, 2);
}
