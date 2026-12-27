use super::{ATTACHED, Device, port::Transfer};
use std::{
    ffi::{CStr, c_char, c_void},
    io,
    ptr::NonNull,
};
use tokio::sync::oneshot;
type Visitor = extern "C" fn(*mut c_void, u64, u32, bool, u32, *const c_char, *const c_char);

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
pub(crate) fn devices() -> Result<Vec<Device>, &'static str> {
    extern "C" fn found(
        list: *mut c_void,
        id: u64,
        location: u32,
        accessory: bool,
        hint: u32,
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
            let [_, class, subclass, protocol] = hint.to_be_bytes();
            list.push(Device {
                id,
                name,
                location: location.to_string(),
                accessory,
                mode: super::Mode::from_class([class, subclass, protocol]),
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

pub(crate) fn watch_interfaces() -> bool {
    extern "C" fn attached() {
        ATTACHED.notify_one();
    }
    unsafe { plain_usb_watch(attached) }
}
pub(super) struct Control(NonNull<c_void>);
impl Drop for Control {
    fn drop(&mut self) {
        unsafe { plain_usb_close_device(self.0.as_ptr()) }
    }
}

impl Control {
    pub(super) fn open(device: &Device) -> Result<Self, &'static str> {
        NonNull::new(unsafe { plain_usb_open_device(device.id) })
            .map(Self)
            .ok_or("usb_device_unavailable")
    }
    pub(super) fn request(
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
unsafe extern "C" {
    fn plain_usb_open_port(id: u64, output_packet_size: *mut u16) -> *mut c_void;
    fn plain_usb_close_port(raw: *mut c_void);
    fn plain_usb_submit(
        raw: *mut c_void,
        input: bool,
        bytes: *const u8,
        len: u32,
        context: *mut c_void,
        complete: extern "C" fn(*mut c_void, i32, *const u8, u32),
    ) -> bool;
}

pub(super) struct Bulk {
    raw: NonNull<c_void>,
    pub(super) output_packet_size: usize,
}
// The retained IOKit port is not a UI object; only this owner submits and closes transfers.
unsafe impl Send for Bulk {}

impl Drop for Bulk {
    fn drop(&mut self) {
        unsafe { plain_usb_close_port(self.raw.as_ptr()) }
    }
}

impl Bulk {
    pub(super) fn open(device: &Device) -> Result<Self, &'static str> {
        let mut output_packet_size = 0;
        let raw = NonNull::new(unsafe { plain_usb_open_port(device.id, &mut output_packet_size) })
            .ok_or("usb_interface_busy")?;
        Ok(Self {
            raw,
            output_packet_size: output_packet_size as usize,
        })
    }

    pub(super) fn submit(&self, input: bool, bytes: &[u8], len: usize) -> io::Result<Transfer> {
        extern "C" fn completed(context: *mut c_void, status: i32, data: *const u8, len: u32) {
            // IOKit completes each accepted submission once; the pointer is valid only here.
            let reply: Box<oneshot::Sender<io::Result<Vec<u8>>>> =
                unsafe { Box::from_raw(context.cast()) };
            let result = if status != 0 {
                Err(io::Error::new(
                    io::ErrorKind::BrokenPipe,
                    format!("USB I/O failed: {status:#x}"),
                ))
            } else if data.is_null() || len == 0 {
                Ok(Vec::new())
            } else {
                Ok(unsafe { std::slice::from_raw_parts(data, len as usize) }.to_vec())
            };
            let _ = reply.send(result);
        }

        let (send, receive) = oneshot::channel::<io::Result<Vec<u8>>>();
        let context = Box::into_raw(Box::new(send)).cast();
        if unsafe {
            plain_usb_submit(
                self.raw.as_ptr(),
                input,
                bytes.as_ptr(),
                len as u32,
                context,
                completed,
            )
        } {
            Ok(receive)
        } else {
            // Failed submissions do not run the completion.
            drop(unsafe { Box::from_raw(context.cast::<oneshot::Sender<io::Result<Vec<u8>>>>()) });
            Err(io::Error::new(
                io::ErrorKind::BrokenPipe,
                "USB I/O submission failed",
            ))
        }
    }
}

#[unsafe(no_mangle)]
extern "C" fn plain_usb_accessory(vendor: u16, product: u16) -> bool {
    super::descriptors::accessory(vendor, product)
}

#[unsafe(no_mangle)]
extern "C" fn plain_usb_interface(accessory: bool, class: u8, subclass: u8, protocol: u8) -> bool {
    super::descriptors::matches_interface(accessory, [class, subclass, protocol])
}

#[unsafe(no_mangle)]
extern "C" fn plain_usb_mode_known(class: u8, subclass: u8, protocol: u8) -> bool {
    super::Mode::from_class([class, subclass, protocol]) != super::Mode::Unknown
}
