use super::*;

#[test]
fn hotplug_requires_a_usb_field_from_kernel_or_udev() {
    let kernel = SocketAddrNetlink::new(0, 1);
    let udev = SocketAddrNetlink::new(123, 2);
    let event = b"add@/devices/example\0SUBSYSTEM=usb\0ACTION=add\0";
    assert!(usb_event(&kernel, event));
    assert!(usb_event(&udev, event));
    assert!(!usb_event(&SocketAddrNetlink::new(123, 1), event));
    assert!(!usb_event(&kernel, b"SUBSYSTEM=usb_device\0"));
    assert!(!usb_event(&udev, b"OTHER_SUBSYSTEM=usb\0"));
}
