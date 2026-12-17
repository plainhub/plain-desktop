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
#[ignore = "requires a USB-connected Android phone running PlainApp and explicit selection"]
fn selected_android_answers_session_handshake() {
    let id =
        std::env::var("PLAIN_USB_SMOKE_DEVICE").expect("set the selected IORegistry id in decimal");
    let (_, _port) = Port::connect(id.parse().unwrap(), || false).expect("USB session handshake");
}

#[test]
fn usb_probe_never_accepts_an_already_authenticated_or_malformed_response() {
    assert_eq!(
        verify_init(br#"{"authenticated":false,"passwordRequired":true}"#),
        Ok(())
    );
    assert_eq!(
        verify_init(br#"{"authenticated":false,"passwordRequired":false}"#),
        Ok(())
    );
    assert!(verify_init(br#"{"authenticated":true,"passwordRequired":false}"#).is_err());
    assert!(verify_init(br#"{"passwordRequired":true}"#).is_err());
    assert!(verify_init(b"broken").is_err());
}
