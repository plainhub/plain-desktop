use super::*;

fn ids(value: &str) -> Vec<u8> {
    value.encode_utf16().flat_map(u16::to_le_bytes).collect()
}

#[test]
fn windows_matches_the_physical_phone_across_composite_interfaces() {
    let adb = ids("USB\\MS_COMP_WINUSB\0USB\\Class_ff&SubClass_42&Prot_01\0\0");
    let aoa = ids("USB\\Class_ff&SubClass_ff&Prot_00\0\0");
    let before = r"USB\VID_1234&PID_0101\fixture";
    let after = r"USB\VID_18D1&PID_2D01\fixture";
    assert_eq!(phone(before, &adb), Some((false, b"fixture".to_vec())));
    assert_eq!(phone(after, &aoa), Some((true, b"fixture".to_vec())));
    assert!(phone(after, &adb).is_none());
    assert!(phone(before, &aoa).is_none());
    assert!(phone(r"USB\VID_1234&PID_0101\", &adb).is_none());
}

#[test]
fn windows_distinguishes_mtp_and_accessory_with_debugging_off() {
    let mtp = ids("USB\\Class_06&SubClass_01&Prot_01\0\0");
    let aoa = ids("USB\\Class_ff&SubClass_ff&Prot_00\0\0");
    let before = r"USB\VID_0A9D&PID_FF40\fixture";
    let after = r"USB\VID_18D1&PID_2D00\fixture";
    assert_eq!(phone(before, &mtp), Some((false, b"fixture".to_vec())));
    assert_eq!(phone(after, &aoa), Some((true, b"fixture".to_vec())));
    assert!(phone(before, &aoa).is_none());
    assert!(phone(after, &mtp).is_none());
}

#[test]
fn apple_camera_is_never_a_switch_candidate() {
    let mtp = ids("USB\\Class_06&SubClass_01&Prot_01\0\0");
    assert!(phone(r"USB\VID_05AC&PID_12A8\fixture", &mtp).is_none());
    assert_eq!(mode(&mtp), crate::host::usb::Mode::Files);
    assert_eq!(mode(&ids("USB\\Class_ff&SubClass_42&Prot_01\0")), crate::host::usb::Mode::Unknown);
}
