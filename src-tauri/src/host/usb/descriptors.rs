pub(super) fn accessory(vendor: u16, product: u16) -> bool {
    vendor == 0x18d1 && matches!(product, 0x2d00 | 0x2d01)
}

pub(super) fn matches_interface(accessory: bool, class: [u8; 3]) -> bool {
    if accessory {
        class == [255, 255, 0]
    } else {
        matches!(class, [6, 1, 1] | [255, 66, 1])
    }
}

#[cfg(any(test, not(target_os = "macos")))]
#[derive(Default, Clone, Debug, PartialEq)]
pub(super) struct Interface {
    pub number: u8,
    pub input: u8,
    pub output: u8,
    pub packet_size: usize,
}

#[cfg(any(test, not(target_os = "macos")))]
pub(super) fn interface(
    mut bytes: &[u8],
    configuration: u8,
    number: Option<u8>,
    is_accessory: bool,
) -> Option<Interface> {
    let mut active = false;
    let mut selected = None;
    while !bytes.is_empty() {
        let len = usize::from(*bytes.first()?);
        if len < 2 {
            return None;
        }
        let (descriptor, rest) = bytes.split_at_checked(len)?;
        bytes = rest;
        match descriptor[1] {
            2 => {
                if selected.is_some() {
                    break;
                }
                active = *descriptor.get(5)? == configuration;
            }
            4 if active => {
                if selected.is_some() {
                    break;
                }
                let id = *descriptor.get(2)?;
                if *descriptor.get(3)? == 0
                    && number.is_none_or(|n| n == id)
                    && matches_interface(is_accessory, descriptor.get(5..8)?.try_into().ok()?)
                {
                    selected = Some(Interface {
                        number: id,
                        ..Default::default()
                    });
                }
            }
            5 if selected.is_some() && *descriptor.get(3)? & 3 == 2 => {
                let interface = selected.as_mut()?;
                let endpoint = descriptor[2];
                if endpoint & 15 == 0 {
                    return None;
                }
                if endpoint & 128 != 0 {
                    interface.input = endpoint
                } else {
                    interface.output = endpoint;
                    interface.packet_size = usize::from(
                        u16::from_le_bytes(descriptor.get(4..6)?.try_into().ok()?) & 0x7ff,
                    );
                }
            }
            _ => {}
        }
    }
    selected.filter(|i| !is_accessory || (i.input != 0 && i.output != 0 && i.packet_size >= 2))
}

#[cfg(any(test, target_os = "linux"))]
pub(super) fn sysfs_interface(bytes: &[u8], configuration: u8) -> Option<(bool, Interface)> {
    if bytes.len() < 18 || bytes[..2] != [18, 1] {
        return None;
    }
    let accessory = accessory(
        u16::from_le_bytes([bytes[8], bytes[9]]),
        u16::from_le_bytes([bytes[10], bytes[11]]),
    );
    let interface = interface(&bytes[18..], configuration, None, accessory)?;
    Some((accessory, interface))
}

#[cfg(any(test, target_os = "linux"))]
pub(super) fn mode(mut bytes: &[u8], configuration: u8) -> super::Mode {
    let mut active = false;
    while !bytes.is_empty() {
        let n = bytes[0] as usize;
        if n < 2 || n > bytes.len() {
            break;
        }
        match bytes[1] {
            2 if n >= 9 => active = bytes[5] == configuration,
            4 if active && n >= 9 => {
                let mode = super::Mode::from_class([bytes[5], bytes[6], bytes[7]]);
                if mode != super::Mode::Unknown {
                    return mode;
                }
            }
            _ => {}
        }
        bytes = &bytes[n..];
    }
    super::Mode::Unknown
}

#[cfg(test)]
#[path = "../../../tests/unit/host/usb_descriptors.rs"]
mod tests;
