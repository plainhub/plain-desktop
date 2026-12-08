use plain_libs::platform::libc;
use std::{
    io::Error,
    os::fd::{AsRawFd, FromRawFd, OwnedFd},
    sync::Arc,
};
use tokio::io::unix::AsyncFd;

// BlueZ l2cap.h / bluetooth.h define this ABI; libc does not expose it.
const BTPROTO_L2CAP: libc::c_int = 0;
const BT_SNDMTU: i32 = 12;
const BT_RCVMTU: i32 = 13;
const BDADDR_LE_PUBLIC: u8 = 0x01;
const BDADDR_LE_RANDOM: u8 = 0x02;

#[repr(C)]
struct SockAddrL2 {
    family: libc::sa_family_t,
    psm: u16,
    address: [u8; 6],
    cid: u16,
    address_type: u8,
    padding: u8,
}

pub(super) struct Socket {
    fd: AsyncFd<OwnedFd>,
    mtu: usize,
}

impl Socket {
    pub(super) async fn connect(
        address: &str,
        random: bool,
        psm: u16,
    ) -> Result<Arc<Self>, String> {
        let address = address_for(address, random, psm)?;
        let fd = open_socket()?;
        let status = unsafe {
            libc::connect(
                fd.as_raw_fd(),
                (&raw const address).cast(),
                size_of::<SockAddrL2>() as libc::socklen_t,
            )
        };
        if status != 0 {
            let error = Error::last_os_error();
            if error.raw_os_error() != Some(libc::EINPROGRESS) {
                return Err(error.to_string());
            }
            let fd = register(fd)?;
            let ready = fd.writable().await.map_err(|error| error.to_string())?;
            let pending = socket_option(
                fd.get_ref(),
                libc::SOL_SOCKET,
                libc::SO_ERROR,
                size_of::<libc::c_int>(),
            )
            .map_err(|error| error.to_string())?;
            if pending != 0 {
                return Err(Error::from_raw_os_error(pending).to_string());
            }
            drop(ready);
            return Ok(Arc::new(Self::new(fd)));
        }
        Ok(Arc::new(Self::new(register(fd)?)))
    }

    fn new(fd: AsyncFd<OwnedFd>) -> Self {
        // 23 bytes is the minimum LE CoC MTU if the kernel cannot report it.
        let mtu = mtu(fd.get_ref(), BT_SNDMTU).unwrap_or(23);
        Self { fd, mtu }
    }

    pub(super) fn read_buffer(&self) -> Vec<u8> {
        vec![0; mtu(self.fd.get_ref(), BT_RCVMTU).unwrap_or(usize::from(u16::MAX))]
    }

    pub(super) async fn read(&self, buffer: &mut [u8]) -> Result<usize, String> {
        self.fd
            .async_io(tokio::io::Interest::READABLE, |fd| {
                let size = unsafe {
                    libc::recv(
                        fd.as_raw_fd(),
                        buffer.as_mut_ptr().cast(),
                        buffer.len(),
                        libc::MSG_TRUNC,
                    )
                };
                if size < 0 {
                    Err(Error::last_os_error())
                } else if size as usize > buffer.len() {
                    Err(std::io::ErrorKind::InvalidData.into())
                } else {
                    Ok(size as usize)
                }
            })
            .await
            .map_err(|error| error.to_string())
    }

    pub(super) async fn write_all(&self, bytes: &[u8]) -> Result<(), String> {
        let mut offset = 0;
        while offset < bytes.len() {
            let end = bytes.len().min(offset + self.mtu);
            let written = self
                .fd
                .async_io(tokio::io::Interest::WRITABLE, |fd| {
                    let size = unsafe {
                        libc::send(
                            fd.as_raw_fd(),
                            bytes[offset..end].as_ptr().cast(),
                            end - offset,
                            libc::MSG_NOSIGNAL,
                        )
                    };
                    if size < 0 {
                        Err(Error::last_os_error())
                    } else {
                        Ok(size as usize)
                    }
                })
                .await
                .map_err(|error| error.to_string())?;
            if written == 0 {
                return Err("Bluetooth write failed".into());
            }
            offset += written;
        }
        Ok(())
    }
}

pub(super) struct Listener {
    fd: AsyncFd<OwnedFd>,
    psm: u16,
}

impl Listener {
    pub(super) fn bind() -> Result<Self, String> {
        let fd = open_socket()?;
        let mut address = address_for("00:00:00:00:00:00", false, 0)?;
        let mut length = size_of::<SockAddrL2>() as libc::socklen_t;
        // The LE address type makes the kernel choose LE credit-based mode.
        let bound = unsafe { libc::bind(fd.as_raw_fd(), (&raw const address).cast(), length) };
        if bound != 0 || unsafe { libc::listen(fd.as_raw_fd(), 4) } != 0 {
            return Err(Error::last_os_error().to_string());
        }
        let result =
            unsafe { libc::getsockname(fd.as_raw_fd(), (&raw mut address).cast(), &mut length) };
        if result != 0 {
            return Err(Error::last_os_error().to_string());
        }
        Ok(Self {
            psm: u16::from_le(address.psm),
            fd: register(fd)?,
        })
    }

    pub(super) fn psm(&self) -> u16 {
        self.psm
    }

    pub(super) async fn accept(&self) -> Result<(Arc<Socket>, String), String> {
        let (fd, address) = self
            .fd
            .async_io(tokio::io::Interest::READABLE, |listener| {
                let mut address: SockAddrL2 = unsafe { std::mem::zeroed() };
                let mut length = size_of::<SockAddrL2>() as libc::socklen_t;
                let fd = unsafe {
                    libc::accept4(
                        listener.as_raw_fd(),
                        (&raw mut address).cast(),
                        &mut length,
                        libc::SOCK_CLOEXEC | libc::SOCK_NONBLOCK,
                    )
                };
                if fd < 0 {
                    Err(Error::last_os_error())
                } else {
                    Ok((
                        unsafe { OwnedFd::from_raw_fd(fd) },
                        format_address(&address.address),
                    ))
                }
            })
            .await
            .map_err(|error| error.to_string())?;
        Ok((Arc::new(Socket::new(register(fd)?)), address))
    }
}

fn open_socket() -> Result<OwnedFd, String> {
    let fd = unsafe {
        libc::socket(
            libc::AF_BLUETOOTH,
            libc::SOCK_SEQPACKET | libc::SOCK_CLOEXEC | libc::SOCK_NONBLOCK,
            BTPROTO_L2CAP,
        )
    };
    if fd < 0 {
        return Err(Error::last_os_error().to_string());
    }
    Ok(unsafe { OwnedFd::from_raw_fd(fd) })
}

fn register(fd: OwnedFd) -> Result<AsyncFd<OwnedFd>, String> {
    // The owned socket remains nonblocking and open until the registration is dropped.
    unsafe { AsyncFd::register(fd) }.map_err(|error| error.to_string())
}

fn mtu(fd: &OwnedFd, option: libc::c_int) -> Option<usize> {
    let value = socket_option(fd, libc::SOL_BLUETOOTH, option, size_of::<u16>()).ok()?;
    let [first, second, ..] = value.to_ne_bytes();
    let mtu = u16::from_ne_bytes([first, second]);
    (mtu >= 23).then_some(usize::from(mtu))
}

fn socket_option(
    fd: &OwnedFd,
    level: libc::c_int,
    option: libc::c_int,
    expected: usize,
) -> std::io::Result<libc::c_int> {
    let mut value: libc::c_int = 0;
    assert!(expected <= size_of::<libc::c_int>());
    let mut length = expected as libc::socklen_t;
    let status = unsafe {
        libc::getsockopt(
            fd.as_raw_fd(),
            level,
            option,
            (&raw mut value).cast(),
            &mut length,
        )
    };
    if status != 0 {
        return Err(Error::last_os_error());
    }
    if length as usize != expected {
        return Err(std::io::ErrorKind::InvalidData.into());
    }
    Ok(value)
}

fn address_for(address: &str, random: bool, psm: u16) -> Result<SockAddrL2, String> {
    Ok(SockAddrL2 {
        family: libc::AF_BLUETOOTH as libc::sa_family_t,
        psm: psm.to_le(),
        address: parse_address(address)?,
        cid: 0,
        address_type: if random {
            BDADDR_LE_RANDOM
        } else {
            BDADDR_LE_PUBLIC
        },
        padding: 0,
    })
}

fn parse_address(address: &str) -> Result<[u8; 6], String> {
    let mut bytes = [0; 6];
    let mut parts = address.split(':');
    for index in 0..6 {
        let Some(part) = parts.next() else {
            return Err("Invalid Bluetooth address".into());
        };
        bytes[5 - index] = u8::from_str_radix(part, 16).map_err(|error| error.to_string())?;
    }
    if parts.next().is_some() {
        return Err("Invalid Bluetooth address".into());
    }
    Ok(bytes)
}

fn format_address(bytes: &[u8; 6]) -> String {
    format!(
        "{:02X}:{:02X}:{:02X}:{:02X}:{:02X}:{:02X}",
        bytes[5], bytes[4], bytes[3], bytes[2], bytes[1], bytes[0]
    )
}

#[cfg(test)]
#[test]
fn linux_bluetooth_address_uses_bluez_abi() {
    let address = address_for("AA:12:34:56:78:BB", true, 0x0080).unwrap();
    assert_eq!(size_of::<SockAddrL2>(), 14);
    assert_eq!(std::mem::offset_of!(SockAddrL2, address_type), 12);
    assert_eq!(address.psm.to_ne_bytes(), [0x80, 0x00]);
    assert_eq!(address.address, [0xbb, 0x78, 0x56, 0x34, 0x12, 0xaa]);
    assert_eq!(format_address(&address.address), "AA:12:34:56:78:BB");
    assert_eq!(address.address_type, BDADDR_LE_RANDOM);
}
