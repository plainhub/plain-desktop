use super::{
    ATTACHED, Device,
    descriptors::{self, Interface},
    port::Transfer,
};
use rustix::{
    fs::{Access, access},
    ioctl::opcode,
};
use std::{
    ffi::{c_int, c_ulong},
    fs::{self, File},
    io,
    os::fd::{AsRawFd, FromRawFd, OwnedFd},
    os::unix::fs::MetadataExt,
    path::{Path, PathBuf},
};
use tokio::{
    io::unix::AsyncFd,
    sync::{mpsc, oneshot},
};

#[derive(Clone, Default)]
pub(super) struct Address {
    node: PathBuf,
    interface: Interface,
}

#[repr(C)]
#[derive(Default)]
struct Netlink {
    family: u16,
    pad: u16,
    pid: u32,
    groups: u32,
}

unsafe extern "C" {
    fn socket(family: c_int, kind: c_int, protocol: c_int) -> c_int;
    fn bind(fd: c_int, address: *const Netlink, len: u32) -> c_int;
    fn recvfrom(
        fd: c_int,
        buf: *mut u8,
        len: usize,
        flags: c_int,
        source: *mut Netlink,
        source_len: *mut u32,
    ) -> isize;
    fn ioctl(fd: c_int, op: c_ulong, ...) -> c_int;
}

const UDEV: u32 = 2;

fn monitor() -> io::Result<OwnedFd> {
    const AF_NETLINK: c_int = 16;
    const NETLINK_KOBJECT_UEVENT: c_int = 15;
    const SOCK_DGRAM_CLOEXEC: c_int = 2 | 0x80000;
    let raw = unsafe { socket(AF_NETLINK, SOCK_DGRAM_CLOEXEC, NETLINK_KOBJECT_UEVENT) };
    if raw < 0 {
        return Err(io::Error::last_os_error());
    }
    let fd = unsafe { OwnedFd::from_raw_fd(raw) };
    const KERNEL: u32 = 1;
    let address = Netlink {
        family: AF_NETLINK as u16,
        groups: KERNEL | UDEV,
        ..Default::default()
    };
    if unsafe { bind(raw, &address, size_of::<Netlink>() as u32) } != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(fd)
}

pub(crate) fn watch_interfaces() -> bool {
    let Ok(fd) = monitor() else { return false };
    let worker = std::thread::Builder::new()
        .name("USB hotplug".into())
        .spawn(move || {
            let mut buf = [0; 8192];
            loop {
                let mut sender = Netlink::default();
                let mut size = size_of::<Netlink>() as u32;
                let n = unsafe {
                    recvfrom(
                        fd.as_raw_fd(),
                        buf.as_mut_ptr(),
                        buf.len(),
                        0,
                        &mut sender,
                        &mut size,
                    )
                };
                if n < 0 {
                    let error = io::Error::last_os_error();
                    if error.kind() == io::ErrorKind::Interrupted {
                        continue;
                    }
                    log::warn!("USB event receive failed: {error}");
                    if error.raw_os_error() == Some(rustix::io::Errno::NOBUFS.raw_os_error()) {
                        ATTACHED.notify_one();
                        continue;
                    }
                    break;
                }
                // Events only trigger enumeration. The kernel owns the device attributes and access checks.
                if (sender.pid == 0 || sender.groups == UDEV)
                    && buf[..n as usize]
                        .split(|&b| b == 0)
                        .any(|field| field == b"SUBSYSTEM=usb")
                {
                    ATTACHED.notify_one();
                }
            }
        });
    ATTACHED.notify_one();
    worker.is_ok()
}

fn read_device(path: &Path) -> io::Result<Option<Device>> {
    let read =
        |name: &str| fs::read_to_string(path.join(name)).map(|value| value.trim_end().to_owned());
    let number = |name: &str| read(name)?.parse::<u8>().map_err(io::Error::other);
    let bytes = fs::read(path.join("descriptors"))?;
    if bytes.get(8..10) == Some(&[0xac, 0x05]) {
        return Ok(None);
    }
    let configuration = number("bConfigurationValue")?;
    let Some((accessory, interface)) = descriptors::sysfs_interface(&bytes, configuration) else {
        return Ok(None);
    };
    let node = PathBuf::from(format!(
        "/dev/bus/usb/{:03}/{:03}",
        number("busnum")?,
        number("devnum")?
    ));
    // Wait for the udev event when the initial kernel event precedes the device ACL.
    access(&node, Access::READ_OK | Access::WRITE_OK)?;
    let id = fs::metadata(&node)?.ino();
    let serial = read("serial")?;
    if serial.is_empty() {
        return Ok(None);
    }
    Ok(Some(Device {
        id,
        location: path.to_string_lossy().into(),
        serial: Some(serial.into_bytes()),
        name: read("product")?,
        accessory,
        mode: descriptors::mode(&bytes[18..], configuration),
        address: Address { node, interface },
    }))
}

pub(crate) fn devices() -> Result<Vec<Device>, &'static str> {
    let mut list = Vec::new();
    for entry in fs::read_dir("/sys/bus/usb/devices").map_err(|_| "usb_enumeration_failed")? {
        let entry = entry.map_err(|_| "usb_enumeration_failed")?;
        let name = entry.file_name();
        let name = name.as_encoded_bytes();
        if !name.contains(&b'-') || name.contains(&b':') {
            continue;
        }
        match read_device(&entry.path()) {
            Ok(Some(device)) => list.push(device),
            Ok(None) => {}
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => log::warn!("USB device inspection failed: {e}"),
        }
    }
    Ok(list)
}

#[repr(C)]
struct Setup {
    kind: u8,
    request: u8,
    value: u16,
    index: u16,
    length: u16,
    timeout: u32,
    data: *mut u8,
}
pub(super) struct Control(File);
impl Control {
    pub(super) fn open(device: &Device) -> Result<Self, &'static str> {
        let file = File::options()
            .read(true)
            .write(true)
            .open(&device.address.node)
            .map_err(|e| match e.kind() {
                io::ErrorKind::PermissionDenied => "usb_access_denied",
                _ => "usb_device_unavailable",
            })?;
        if file.metadata().map_err(|_| "usb_device_unavailable")?.ino() != device.id {
            return Err("usb_device_unavailable");
        }
        Ok(Self(file))
    }
    pub(super) fn request(
        &self,
        input: bool,
        request: u8,
        index: u16,
        bytes: &mut [u8],
    ) -> Result<(), &'static str> {
        let mut setup = Setup {
            kind: if input { 0xc0 } else { 0x40 },
            request,
            index,
            value: 0,
            length: bytes.len() as u16,
            timeout: 2000,
            data: bytes.as_mut_ptr(),
        };
        let sent = unsafe {
            ioctl(
                self.0.as_raw_fd(),
                opcode::read_write::<Setup>(b'U', 0) as c_ulong,
                &mut setup,
            )
        };
        if sent == bytes.len() as i32 {
            Ok(())
        } else {
            Err("usb_accessory_control_failed")
        }
    }
}

// Linux usbdevice_fs.h, bulk requests have no trailing isochronous frames.
#[repr(C)]
#[derive(Default)]
struct Urb {
    kind: u8,
    endpoint: u8,
    status: i32,
    flags: u32,
    buffer: usize,
    length: i32,
    actual: i32,
    start_frame: i32,
    stream_id: u32,
    errors: i32,
    signal: u32,
    context: usize,
}
struct Request {
    input: bool,
    data: Vec<u8>,
    done: oneshot::Sender<io::Result<Vec<u8>>>,
}

struct Queue {
    // Closing usbfs cancels kernel access before any pending buffers are freed.
    file: AsyncFd<File>,
    pending: Vec<(Box<Urb>, Request)>,
    interface: Interface,
}

impl Queue {
    fn submit(&mut self, mut request: Request) -> io::Result<()> {
        let mut urb = Box::new(Urb {
            kind: 3,
            endpoint: if request.input {
                self.interface.input
            } else {
                self.interface.output
            },
            buffer: request.data.as_mut_ptr() as usize,
            length: request.data.len() as i32,
            ..Default::default()
        });
        let result = unsafe {
            ioctl(
                self.file.as_raw_fd(),
                opcode::read::<Urb>(b'U', 10) as c_ulong,
                &mut *urb,
            )
        };
        if result < 0 {
            return Err(io::Error::last_os_error());
        }
        self.pending.push((urb, request));
        Ok(())
    }
    fn reap(file: &AsyncFd<File>) -> io::Result<usize> {
        let mut pointer = 0usize;
        let rc = unsafe {
            ioctl(
                file.as_raw_fd(),
                opcode::write::<usize>(b'U', 13) as c_ulong,
                &mut pointer,
            )
        };
        if rc < 0 {
            Err(io::Error::last_os_error())
        } else {
            Ok(pointer)
        }
    }

    fn finish(&mut self, address: usize) -> io::Result<()> {
        let index = self
            .pending
            .iter()
            .position(|(urb, _)| std::ptr::from_ref(&**urb) as usize == address)
            .ok_or(io::ErrorKind::InvalidData)?;
        let (urb, request) = self.pending.swap_remove(index);
        let result = if urb.status != 0 {
            Err(io::Error::from_raw_os_error(-urb.status))
        } else {
            super::port::complete(request.input, request.data, urb.actual as usize)
        };
        let _ = request.done.send(result);
        Ok(())
    }

    async fn run(mut self, mut rx: mpsc::Receiver<Request>) -> io::Result<()> {
        loop {
            tokio::select! {
                request = rx.recv() => match request {
                    Some(request) => self.submit(request)?,
                    None => return Ok(()),
                },
                ready = self.file.writable(), if !self.pending.is_empty() => {
                    let mut ready = ready?;
                    if let Ok(result) = ready.try_io(Self::reap) {
                        self.finish(result?)?;
                    }
                }
            }
        }
    }
}

pub(super) struct Bulk {
    tx: mpsc::Sender<Request>,
    pub(super) output_packet_size: usize,
}
impl Bulk {
    pub(super) fn open(device: &Device) -> Result<Self, &'static str> {
        let Control(file) = Control::open(device)?;
        let interface = device.address.interface.clone();
        let number = u32::from(interface.number);
        if unsafe {
            ioctl(
                file.as_raw_fd(),
                opcode::read::<u32>(b'U', 15) as c_ulong,
                &number,
            )
        } < 0
        {
            return Err("usb_interface_busy");
        }
        // The queue exclusively owns the file until AsyncFd deregisters and closes it.
        let file = unsafe { AsyncFd::register(file) }.map_err(|_| "usb_interface_unavailable")?;
        let output_packet_size = interface.packet_size;
        let queue = Queue {
            file,
            pending: Vec::with_capacity(2),
            interface,
        };
        let (tx, rx) = mpsc::channel(2);
        tokio::spawn(async move {
            if let Err(error) = queue.run(rx).await {
                log::debug!("USB transfer ended: {error}")
            }
        });
        Ok(Self {
            tx,
            output_packet_size,
        })
    }
    pub(super) fn submit(&self, input: bool, bytes: &[u8], len: usize) -> io::Result<Transfer> {
        let (done, rx) = oneshot::channel();
        let data = if input { vec![0; len] } else { bytes.to_vec() };
        self.tx
            .try_send(Request { input, data, done })
            .map_err(|_| io::ErrorKind::BrokenPipe)?;
        Ok(rx)
    }
}
