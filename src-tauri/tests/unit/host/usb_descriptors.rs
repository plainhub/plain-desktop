use super::*;

const CONFIG: [u8; 9] = [9, 2, 41, 0, 2, 1, 0, 128, 50];
const ADB: [u8; 9] = [9, 4, 1, 0, 2, 255, 66, 1, 0];
const ACCESSORY: [u8; 9] = [9, 4, 0, 0, 2, 255, 255, 0, 0];
const ENDPOINTS: [u8; 14] = [7, 5, 129, 2, 0, 2, 0, 7, 5, 2, 2, 0, 2, 0];

#[test]
fn accessory_uses_only_its_bulk_endpoints() {
    let data = [&CONFIG[..], &ADB, &ACCESSORY, &ENDPOINTS].concat();
    assert!(accessory(0x18d1, 0x2d00));
    assert!(accessory(0x18d1, 0x2d01));
    assert!(!accessory(0x18d1, 0x2d02));
    assert!(!accessory(1, 0x2d00));
    assert_eq!(
        interface(&data, 1, None, true),
        Some(Interface {
            number: 0,
            input: 129,
            output: 2,
            packet_size: 512
        })
    );
    assert_eq!(interface(&data, 1, Some(1), true), None);
    assert_eq!(interface(&data, 2, None, true), None);
    for end in 0..data.len() {
        assert_eq!(interface(&data[..end], 1, None, true), None)
    }
}

#[test]
fn discovery_rejects_unrelated_or_malformed_interfaces() {
    assert!(matches_interface(false, [6, 1, 1]));
    assert!(matches_interface(false, [255, 66, 1]));
    assert!(!matches_interface(false, [8, 6, 80]));
    assert!(!matches_interface(true, [255, 66, 1]));
    assert!(interface(&[CONFIG, ADB].concat(), 1, Some(1), false).is_some());
    for bad in [0, 1, 255] {
        assert!(interface(&[bad, 4], 1, None, true).is_none());
    }
    assert!(
        interface(
            &[&CONFIG[..], &ACCESSORY, &ADB, &ENDPOINTS].concat(),
            1,
            None,
            true
        )
        .is_none()
    );
}

#[test]
fn linux_reads_active_configuration_and_rejects_truncated_sysfs_data() {
    let mut device = [
        18u8, 1, 0, 2, 0, 0, 0, 64, 0xd1, 0x18, 0x01, 0x2d, 0, 1, 1, 2, 3, 1,
    ];
    let data = [&device[..], &CONFIG, &ACCESSORY, &ENDPOINTS].concat();
    let (accessory, bulk) = sysfs_interface(&data, 1).unwrap();
    assert!(accessory);
    assert_eq!(
        (bulk.number, bulk.input, bulk.output, bulk.packet_size),
        (0, 129, 2, 512)
    );
    assert!(sysfs_interface(&data, 2).is_none());
    for n in 0..data.len() {
        assert!(sysfs_interface(&data[..n], 1).is_none())
    }
    device[8] = 0x01;
    assert!(sysfs_interface(&[&device[..], &CONFIG, &ACCESSORY, &ENDPOINTS].concat(), 1).is_none());
    assert_eq!(
        sysfs_interface(&[&device[..], &CONFIG, &ADB].concat(), 1)
            .unwrap()
            .0,
        false
    );
}

#[test]
fn linux_recognizes_normal_phone_interfaces_before_accessory_switch() {
    let phone = [
        18u8, 1, 0, 2, 0, 0, 0, 64, 0xd1, 0x12, 0x01, 0x11, 0, 1, 1, 2, 3, 1,
    ];
    let config = [9, 2, 32, 0, 1, 1, 0, 128, 50];
    for (class, accepted) in [
        ([6, 1, 1], true),
        ([255, 66, 1], true),
        ([255, 66, 3], false),
        ([8, 6, 80], false),
    ] {
        let mut interface = [9, 4, 0, 0, 2, 0, 0, 0, 0];
        interface[5..8].copy_from_slice(&class);
        let data = [&phone[..], &config, &interface, &ENDPOINTS].concat();
        assert_eq!(
            sysfs_interface(&data, 1).map(|(accessory, _)| accessory),
            accepted.then_some(false),
            "{class:?}"
        );
    }
}

#[test]
fn mode_uses_active_configuration_even_with_an_adb_interface() {
    use crate::host::usb::Mode;
    for (class, expected) in [
        ([6, 1, 1], Mode::Files),
        ([224, 1, 3], Mode::Tethering),
        ([2, 13, 0], Mode::Tethering),
        ([255, 66, 1], Mode::Unknown),
    ] {
        let mut sibling = ADB;
        sibling[5..8].copy_from_slice(&class);
        let bytes = [&CONFIG[..], &ADB, &sibling].concat();
        assert_eq!(mode(&bytes, 1), expected);
        assert_eq!(mode(&bytes, 2), Mode::Unknown);
    }
}
