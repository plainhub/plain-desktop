use super::Device;

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Files,
    Tethering,
    Unknown,
}

impl Mode {
    pub(super) fn from_class(class: [u8; 3]) -> Self {
        match class {
            [6, 1, 1] => Self::Files,
            [224, 1, 3] | [2, 13, 0] | [2, 6, 0] => Self::Tethering,
            _ => Self::Unknown,
        }
    }
}

impl Device {
    pub(crate) fn can_offer(&self) -> bool {
        !self.accessory && self.serial.is_some()
    }

    pub(super) fn require_confirmation(&self, confirmed: bool) -> Result<(), &'static str> {
        if self.accessory || (confirmed && self.can_offer()) {
            Ok(())
        } else {
            Err("usb_confirmation_required")
        }
    }
}

#[derive(Default)]
pub(crate) struct Selection {
    observed: std::collections::HashSet<u64>,
}

impl Selection {
    pub fn opened(&mut self, id: u64) {
        self.observed.insert(id);
    }

    pub fn lost(&mut self, id: u64) {
        self.observed.remove(&id);
    }

    pub fn next(&mut self, list: &[Device]) -> Vec<u64> {
        let previous = std::mem::replace(&mut self.observed, list.iter().map(|d| d.id).collect());
        list.iter()
            .filter(|device| {
                device.accessory
                    && !previous.contains(&device.id)
                    && device.serial.is_some()
                    && !list.iter().any(|other| other.id != device.id && other.serial == device.serial)
            })
            .map(|device| device.id)
            .collect()
    }
}
