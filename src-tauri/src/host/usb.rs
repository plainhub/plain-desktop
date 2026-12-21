mod descriptors;
#[cfg_attr(target_os = "macos", path = "usb/macos.rs")]
#[cfg_attr(target_os = "linux", path = "usb/linux.rs")]
#[cfg_attr(target_os = "windows", path = "usb/windows.rs")]
mod platform;
#[cfg(any(test, target_os = "windows"))]
mod pnp;
mod port;
pub(crate) use platform::{devices, watch_interfaces};
pub(crate) use port::Port;
use std::{
    thread,
    time::{Duration, Instant},
};
const SWITCH_TIMEOUT: Duration = Duration::from_secs(8);

#[derive(Clone)]
pub(crate) struct Device {
    pub id: u64,
    pub name: String,
    location: String,
    #[cfg(not(target_os = "macos"))]
    address: platform::Address,
    accessory: bool,
    serial: Option<Vec<u8>>,
}

pub(crate) static ATTACHED: tokio::sync::Notify = tokio::sync::Notify::const_new();

#[derive(Default)]
pub(crate) struct Selection {
    observed: Vec<u64>,
    selected: Option<Vec<u8>>,
}

impl Selection {
    pub fn opened(&mut self, device: &Device, explicit: bool) {
        if explicit {
            self.selected = device.serial.clone();
        }
        self.observed.push(device.id);
    }

    pub fn lost(&mut self, id: u64) {
        self.observed.retain(|observed| *observed != id);
    }

    pub fn next(&mut self, list: &[Device]) -> Option<u64> {
        let previous = std::mem::replace(&mut self.observed, list.iter().map(|d| d.id).collect());
        let mut fresh = list.iter().filter(|device| {
            let Some(serial) = &device.serial else {
                return false;
            };
            !previous.contains(&device.id)
                && self
                    .selected
                    .as_ref()
                    .is_none_or(|selected| selected == serial)
                && !list
                    .iter()
                    .any(|other| other.id != device.id && other.serial == device.serial)
        });
        let mut accessories = fresh.clone().filter(|d| d.accessory);
        if let Some(device) = accessories.next() {
            return accessories.next().is_none().then_some(device.id);
        }
        let device = fresh.next()?;
        fresh.next().is_none().then_some(device.id)
    }
}

fn reenumerated(before: &Device, candidate: &Device) -> bool {
    candidate.accessory
        && candidate.id != before.id
        && candidate.location == before.location
        && before
            .serial
            .as_ref()
            .is_some_and(|serial| candidate.serial.as_ref() == Some(serial))
}

fn switch(
    mut request: impl FnMut(bool, u8, u16, &mut [u8]) -> Result<(), &'static str>,
) -> Result<(), &'static str> {
    let mut version = [0; 2];
    request(true, 51, 0, &mut version)?;
    if !matches!(u16::from_le_bytes(version), 1 | 2) {
        return Err("usb_accessory_unsupported");
    }
    let mut manufacturer = *b"PlainApp\0";
    let mut model = *b"Web\0";
    let mut description = *b"PlainApp Web\0";
    let mut version = *b"1\0";
    for (index, bytes) in [
        &mut manufacturer[..],
        &mut model[..],
        &mut description[..],
        &mut version[..],
    ]
    .into_iter()
    .enumerate()
    {
        request(false, 52, index as u16, bytes)?;
    }
    request(false, 53, 0, &mut [])
}
impl Port {
    pub(crate) fn connect(
        id: u64,
        mut canceled: impl FnMut() -> bool,
    ) -> Result<(Device, Self), &'static str> {
        let before = devices()?
            .into_iter()
            .find(|device| device.id == id)
            .ok_or("usb_device_unavailable")?;
        let device = if before.accessory {
            before
        } else {
            if canceled() {
                return Err("usb_canceled");
            }
            {
                let control = platform::Control::open(&before)?;
                switch(|input, code, index, data| control.request(input, code, index, data))?;
            }
            let deadline = Instant::now() + SWITCH_TIMEOUT;
            loop {
                if canceled() {
                    return Err("usb_canceled");
                }
                let mut candidates = devices()?
                    .into_iter()
                    .filter(|candidate| reenumerated(&before, candidate));
                if let Some(candidate) = candidates.next() {
                    if candidates.next().is_none() {
                        break candidate;
                    }
                    return Err("usb_reselect_device");
                }
                if Instant::now() >= deadline {
                    return Err("usb_reselect_device");
                }
                thread::sleep(Duration::from_millis(75));
            }
        };
        if canceled() {
            return Err("usb_canceled");
        }
        let port = Self::open(&device)?;
        Ok((device, port))
    }
}

#[cfg(test)]
#[path = "../../tests/unit/host/usb.rs"]
mod tests;
