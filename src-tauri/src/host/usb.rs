mod port;

pub(crate) use port::Port;

use std::{
    ffi::{CStr, c_char, c_void},
    ptr::NonNull,
    thread,
    time::{Duration, Instant},
};

type Visitor = extern "C" fn(*mut c_void, u64, u32, bool, *const c_char, *const c_char);

unsafe extern "C" {
    fn plain_usb_watch(attached: extern "C" fn()) -> bool;
    fn plain_usb_each_device(context: *mut c_void, visitor: Visitor) -> i32;
    fn plain_usb_open_device(id: u64) -> *mut c_void;
    fn plain_usb_close_device(raw: *mut c_void);
    fn plain_usb_control(
        raw: *mut c_void,
        input: bool,
        request: u8,
        index: u16,
        bytes: *mut u8,
        len: u16,
    ) -> i32;
}

const SWITCH_TIMEOUT: Duration = Duration::from_secs(8);

#[derive(Clone)]
pub(crate) struct Device {
    pub id: u64,
    pub name: String,
    location: u32,
    accessory: bool,
    serial: Option<Vec<u8>>,
}

pub(crate) fn devices() -> Result<Vec<Device>, &'static str> {
    extern "C" fn found(
        list: *mut c_void,
        id: u64,
        location: u32,
        accessory: bool,
        name: *const c_char,
        serial: *const c_char,
    ) {
        // The native enumerator calls this synchronously and keeps both strings alive.
        unsafe {
            let list = &mut *list.cast::<Vec<Device>>();
            let name = CStr::from_ptr(name).to_string_lossy().into_owned();
            let serial = NonNull::new(serial.cast_mut())
                .map(|serial| CStr::from_ptr(serial.as_ptr()).to_bytes())
                .filter(|serial| !serial.is_empty())
                .map(<[u8]>::to_vec);
            list.push(Device {
                id,
                name,
                location,
                accessory,
                serial,
            });
        }
    }
    let mut list = Vec::<Device>::new();
    if unsafe { plain_usb_each_device((&mut list as *mut Vec<Device>).cast(), found) } != 0 {
        return Err("usb_enumeration_failed");
    }
    list.sort_unstable_by(|a, b| a.name.cmp(&b.name).then(a.id.cmp(&b.id)));
    Ok(list)
}

pub(crate) static ATTACHED: tokio::sync::Notify = tokio::sync::Notify::const_new();

pub(crate) fn watch_interfaces() -> bool {
    extern "C" fn attached() {
        ATTACHED.notify_one();
    }
    unsafe { plain_usb_watch(attached) }
}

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

    pub fn next(&mut self, list: &[Device]) -> Option<u64> {
        let previous = std::mem::replace(&mut self.observed, list.iter().map(|d| d.id).collect());
        let mut fresh = list.iter().filter(|device| {
            let Some(serial) = &device.serial else {
                return false;
            };
            !previous.contains(&device.id)
                && self.selected.as_ref().is_none_or(|selected| selected == serial)
                && !list.iter().any(|other| other.id != device.id && other.serial == device.serial)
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

struct Control(NonNull<c_void>);
impl Drop for Control {
    fn drop(&mut self) {
        unsafe { plain_usb_close_device(self.0.as_ptr()) }
    }
}

impl Control {
    fn switch(id: u64) -> Result<(), &'static str> {
        let control = Self(
            NonNull::new(unsafe { plain_usb_open_device(id) }).ok_or("usb_device_unavailable")?,
        );
        let mut version = [0; 2];
        control.request(true, 51, 0, &mut version)?;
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
            control.request(false, 52, index as u16, bytes)?;
        }
        control.request(false, 53, 0, &mut [])
    }

    fn request(
        &self,
        input: bool,
        request: u8,
        index: u16,
        bytes: &mut [u8],
    ) -> Result<(), &'static str> {
        let sent = unsafe {
            plain_usb_control(
                self.0.as_ptr(),
                input,
                request,
                index,
                bytes.as_mut_ptr(),
                bytes.len() as u16,
            )
        };
        if sent == bytes.len() as i32 {
            Ok(())
        } else {
            Err("usb_accessory_control_failed")
        }
    }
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
            Control::switch(before.id)?;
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
        let port = Self::open(device.id)?;
        Ok((device, port))
    }
}

#[cfg(test)]
#[path = "../../tests/unit/host/usb.rs"]
mod tests;
