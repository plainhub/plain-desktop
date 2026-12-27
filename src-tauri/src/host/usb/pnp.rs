use super::descriptors;

fn interface_class(value: &str) -> Option<[u8; 3]> {
    let (class, tail) = value
        .strip_prefix("USB\\CLASS_")?
        .split_once("&SUBCLASS_")?;
    let (sub, protocol) = tail.split_once("&PROT_")?;
    Some([
        u8::from_str_radix(class, 16).ok()?,
        u8::from_str_radix(sub, 16).ok()?,
        u8::from_str_radix(protocol, 16).ok()?,
    ])
}

pub(super) fn phone(physical_id: &str, compatibles: &[u8]) -> Option<(bool, Vec<u8>)> {
    let mut parts = physical_id.split('\\');
    if !parts.next()?.eq_ignore_ascii_case("USB") {
        return None;
    }
    let hardware = parts.next()?.to_ascii_uppercase();
    let (vid, pid) = hardware.strip_prefix("VID_")?.split_once("&PID_")?;
    if vid == "05AC" {
        return None;
    }
    let accessory = descriptors::accessory(
        u16::from_str_radix(vid, 16).ok()?,
        u16::from_str_radix(pid, 16).ok()?,
    );
    let serial = parts.next()?.as_bytes();
    if serial.is_empty() || parts.next().is_some() {
        return None;
    }
    classes(compatibles)
        .any(|class| descriptors::matches_interface(accessory, class))
        .then(|| (accessory, serial.to_vec()))
}

fn classes(compatibles: &[u8]) -> impl Iterator<Item = [u8; 3]> + use<> {
    let chars: Vec<_> = compatibles
        .chunks_exact(2)
        .map(|c| u16::from_le_bytes([c[0], c[1]]))
        .collect();
    let classes = String::from_utf16(&chars)
        .unwrap_or_default()
        .to_ascii_uppercase();
    classes
        .split('\0')
        .filter_map(interface_class)
        .collect::<Vec<_>>()
        .into_iter()
}

pub(super) fn mode(compatibles: &[u8]) -> super::Mode {
    classes(compatibles)
        .map(super::Mode::from_class)
        .find(|m| *m != super::Mode::Unknown)
        .unwrap_or(super::Mode::Unknown)
}

#[cfg(test)]
#[path = "../../../tests/unit/host/usb_pnp.rs"]
mod tests;
