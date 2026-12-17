use plain_libs::{serde_json, utils::uuid::Uuid};
use std::{
    ffi::{CStr, c_char, c_void},
    ptr::NonNull,
    thread,
    time::{Duration, Instant},
};

type Visitor = extern "C" fn(*mut c_void, u64, u32, bool, *const c_char, *const c_char);

unsafe extern "C" {
    fn plain_usb_each_device(context: *mut c_void, visitor: Visitor) -> i32;
    fn plain_usb_device_present(id: u64) -> bool;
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
    fn plain_usb_open_port(id: u64) -> *mut c_void;
    fn plain_usb_close_port(raw: *mut c_void);
    fn plain_usb_bulk(
        raw: *mut c_void,
        input: bool,
        bytes: *mut u8,
        len: u32,
        timeout_ms: u32,
    ) -> i32;
}

const SESSION_TIMEOUT: Duration = Duration::from_secs(12);
const SWITCH_TIMEOUT: Duration = Duration::from_secs(8);
const MAX_REPLY: usize = 12 * 1024 * 1024;
const BULK_READ_SIZE: usize = 16 * 1024;
const INIT_REPLY_LIMIT: usize = 64 * 1024;
const OPEN_HTTP: u8 = 1;
const READ: u8 = 7;
const CLOSE: u8 = 8;
const RESET: u8 = 9;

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

pub(crate) fn device_present(id: u64) -> bool {
    unsafe { plain_usb_device_present(id) }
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

pub(crate) struct Port(NonNull<c_void>);
// The retained Objective-C object owns an IOKit interface and two USB pipes,
// not a UI object. Only its exclusive Rust owner can submit or close I/O.
unsafe impl Send for Port {}

impl Drop for Port {
    fn drop(&mut self) {
        unsafe { plain_usb_close_port(self.0.as_ptr()) }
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
        let mut port = Self(
            NonNull::new(unsafe { plain_usb_open_port(device.id) }).ok_or("usb_interface_busy")?,
        );
        let nonce = *Uuid::new_v4().as_bytes();
        port.synchronize(nonce, &mut canceled)?;
        port.probe_remote_access(&mut canceled)?;
        Ok((device, port))
    }

    fn transfer(
        &mut self,
        input: bool,
        buffer: &mut [u8],
        deadline: Instant,
    ) -> Result<usize, &'static str> {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err("usb_timeout");
        }
        let timeout = remaining.as_millis().clamp(1, u32::MAX as u128) as u32;
        let received = unsafe {
            plain_usb_bulk(
                self.0.as_ptr(),
                input,
                buffer.as_mut_ptr(),
                buffer.len() as u32,
                timeout,
            )
        };
        match usize::try_from(received) {
            Ok(n) if n <= buffer.len() => Ok(n),
            _ => {
                log::debug!(
                    "USB bulk {} failed: {received:#x}",
                    if input { "read" } else { "write" }
                );
                Err("usb_transfer_failed")
            }
        }
    }

    fn write(&mut self, mut request: Vec<u8>, deadline: Instant) -> Result<(), &'static str> {
        let size = request.len();
        if self.transfer(false, &mut request, deadline)? != size {
            return Err("usb_short_write");
        }
        Ok(())
    }

    fn read_length(&mut self, deadline: Instant) -> Result<usize, &'static str> {
        let mut header = [0; 4];
        let count = self.transfer(true, &mut header, deadline)?;
        // USB may leave a zero-length packet after a packet-aligned payload.
        let count = if count == 0 {
            self.transfer(true, &mut header, deadline)?
        } else {
            count
        };
        if count != header.len() {
            return Err("usb_invalid_reply");
        }
        Ok(u32::from_le_bytes(header) as usize)
    }

    fn read_bytes(
        &mut self,
        bytes: &mut [u8],
        deadline: Instant,
        canceled: &mut impl FnMut() -> bool,
    ) -> Result<(), &'static str> {
        let mut offset = 0;
        while offset < bytes.len() {
            if canceled() {
                return Err("usb_canceled");
            }
            let end = (offset + BULK_READ_SIZE).min(bytes.len());
            let count = self.transfer(true, &mut bytes[offset..end], deadline)?;
            if count == 0 {
                return Err("usb_invalid_reply");
            }
            offset += count;
        }
        Ok(())
    }

    fn synchronize(
        &mut self,
        nonce: [u8; 16],
        canceled: &mut impl FnMut() -> bool,
    ) -> Result<(), &'static str> {
        let deadline = Instant::now() + SESSION_TIMEOUT;
        let mut request = vec![RESET, 0];
        request.extend_from_slice(&nonce);
        self.write(request, deadline)?;
        let mut budget = MAX_REPLY + 1024 * 1024;
        let mut buffer = [0; BULK_READ_SIZE];
        // On reopening without unplugging, the previous host may have left
        // Android partway through its reply. Drain raw transfers until this
        // request's nonce arrives; a four-byte read here can overrun.
        while budget > 0 {
            if canceled() {
                return Err("usb_canceled");
            }
            let len = self.transfer(true, &mut buffer, deadline)?;
            if len == 18 && buffer[..2] == 200_u16.to_le_bytes() && buffer[2..18] == nonce {
                return Ok(());
            }
            budget = budget.saturating_sub(len.max(1));
        }
        Err("usb_invalid_reply")
    }

    fn exchange_small(
        &mut self,
        request: Vec<u8>,
        max: usize,
        deadline: Instant,
        canceled: &mut impl FnMut() -> bool,
    ) -> Result<Vec<u8>, &'static str> {
        if canceled() {
            return Err("usb_canceled");
        }
        self.write(request, deadline)?;
        let len = self.read_length(deadline)?;
        if len < 2 || len > max {
            return Err("usb_invalid_reply");
        }
        let mut bytes = vec![0; len];
        self.read_bytes(&mut bytes, deadline, canceled)?;
        Ok(bytes)
    }

    fn probe_remote_access(
        &mut self,
        canceled: &mut impl FnMut() -> bool,
    ) -> Result<(), &'static str> {
        const SLOT: u8 = 1;
        let deadline = Instant::now() + SESSION_TIMEOUT;
        let client = plain_rs::features::client_identity::generate();
        let metadata = serde_json::to_vec(&serde_json::json!({
            "method": "POST", "path": "/init", "clientId": client
        }))
        .map_err(|_| "usb_invalid_request")?;
        let mut request = vec![OPEN_HTTP, SLOT];
        request.extend_from_slice(&(metadata.len() as u16).to_le_bytes());
        request.extend_from_slice(&metadata);
        let header = self.exchange_small(request, INIT_REPLY_LIMIT, deadline, canceled)?;
        let status = u16::from_le_bytes([header[0], header[1]]);
        let result = (|| {
            if status == 403 {
                return Err("usb_remote_access_disabled");
            }
            if status != 200 {
                return Err("usb_phone_service_unavailable");
            }
            let mut data = Vec::new();
            loop {
                let reply =
                    self.exchange_small(vec![READ, SLOT], INIT_REPLY_LIMIT, deadline, canceled)?;
                if reply[..2] != 200_u16.to_le_bytes()
                    || data.len() + reply.len() - 2 > INIT_REPLY_LIMIT
                {
                    return Err("usb_invalid_reply");
                }
                if reply.len() == 2 {
                    break;
                }
                data.extend_from_slice(&reply[2..]);
            }
            verify_init(&data)
        })();
        if header.len() > 2 {
            let closed = self.exchange_small(vec![CLOSE, SLOT], 2, deadline, canceled);
            if result.is_ok() && closed? != 200_u16.to_le_bytes() {
                return Err("usb_invalid_reply");
            }
        }
        result
    }
}

fn verify_init(data: &[u8]) -> Result<(), &'static str> {
    let init: serde_json::Value = serde_json::from_slice(data).map_err(|_| "usb_invalid_reply")?;
    match (
        init["authenticated"].as_bool(),
        init["passwordRequired"].as_bool(),
    ) {
        // No token was sent. A USB connection alone must never log a client in.
        (Some(false), Some(_)) => Ok(()),
        _ => Err("usb_invalid_reply"),
    }
}

#[cfg(test)]
#[path = "../../tests/unit/host/usb.rs"]
mod tests;
