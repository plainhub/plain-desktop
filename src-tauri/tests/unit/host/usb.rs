use super::*;

fn device(id: u64, location: u32, accessory: bool, serial: &[u8]) -> Device {
    Device {
        id,
        location,
        accessory,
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
    let mut selected = Selection::new(&device(42, 11, true, b"selected"));
    assert_eq!(selected.next(&[]), None);
    let other = device(43, 11, false, b"other");
    assert_eq!(selected.next(std::slice::from_ref(&other)), None);
    let again = device(44, 12, false, b"selected");
    assert_eq!(selected.next(&[other, again.clone()]), Some(44));
    assert_eq!(selected.next(&[again]), None);
    let mut selected = Selection::new(&device(45, 12, true, b"selected"));
    assert_eq!(selected.next(&[device(45, 12, true, b"selected")]), None);
    assert_eq!(
        selected.next(&[device(46, 11, true, b"selected")]),
        Some(46)
    );
}

#[test]
fn ambiguous_or_missing_serial_never_selects_another_phone() {
    let mut selected = Selection::new(&device(7, 11, false, b"selected"));
    assert_eq!(
        selected.next(&[
            device(8, 11, false, b"selected"),
            device(9, 12, false, b"selected")
        ]),
        None
    );
    let mut unnamed = Selection::new(&device(7, 11, true, b""));
    assert_eq!(unnamed.next(&[device(8, 11, true, b"")]), None);
}
