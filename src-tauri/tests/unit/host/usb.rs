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
