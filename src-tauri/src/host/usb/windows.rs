use super::{
    ATTACHED, Device,
    descriptors::{self, Interface},
    port::Transfer,
};
use std::{
    ffi::{OsString, c_void},
    fs::File,
    io,
    os::windows::{
        ffi::OsStringExt,
        fs::OpenOptionsExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    ptr::{null, null_mut},
    sync::Arc,
};
use tokio::sync::oneshot;
use windows::{
    Win32::{
        Devices::{DeviceAndDriverInstallation::*, Properties::*},
        Foundation::{DEVPROPKEY, ERROR_IO_PENDING},
        System::Registry::*,
    },
    core::{GUID, PCWSTR, w},
};

pub(super) type Address = OsString;

pub(crate) fn watch_interfaces() -> bool {
    unsafe extern "system" fn changed(
        _: HCMNOTIFICATION,
        _: *const c_void,
        action: CM_NOTIFY_ACTION,
        _: *const CM_NOTIFY_EVENT_DATA,
        _: u32,
    ) -> u32 {
        if matches!(
            action,
            CM_NOTIFY_ACTION_DEVICEINTERFACEARRIVAL | CM_NOTIFY_ACTION_DEVICEINTERFACEREMOVAL
        ) {
            ATTACHED.notify_one()
        }
        0
    }
    let filter = CM_NOTIFY_FILTER {
        cbSize: size_of::<CM_NOTIFY_FILTER>() as u32,
        Flags: CM_NOTIFY_FILTER_FLAG_ALL_INTERFACE_CLASSES,
        FilterType: CM_NOTIFY_FILTER_TYPE_DEVICEINTERFACE,
        ..Default::default()
    };
    let mut handle = HCMNOTIFICATION::default();
    let status = unsafe { CM_Register_Notification(&filter, None, Some(changed), &mut handle) };
    ATTACHED.notify_one();
    status == CR_SUCCESS
}

fn property(node: u32, key: DEVPROPKEY) -> Option<Vec<u8>> {
    let mut size = 0;
    let mut kind = DEVPROPTYPE::default();
    unsafe {
        if CM_Get_DevNode_PropertyW(node, &key, &mut kind, None, &mut size, 0) != CR_BUFFER_SMALL {
            return None;
        }
        let mut data = vec![0; size as usize];
        if CM_Get_DevNode_PropertyW(node, &key, &mut kind, Some(data.as_mut_ptr()), &mut size, 0)
            != CR_SUCCESS
        {
            return None;
        }
        data.truncate(size as usize);
        Some(data)
    }
}

fn text(node: u32, key: DEVPROPKEY) -> Option<String> {
    let data = property(node, key)?;
    let chars: Vec<_> = data
        .chunks_exact(2)
        .map(|c| u16::from_le_bytes([c[0], c[1]]))
        .take_while(|c| *c != 0)
        .collect();
    String::from_utf16(&chars).ok().filter(|s| !s.is_empty())
}

fn interface_path(node: u32, instance: PCWSTR) -> Option<OsString> {
    let mut key = HKEY::default();
    if unsafe {
        CM_Open_DevNode_Key(
            node,
            KEY_QUERY_VALUE.0,
            0,
            RegDisposition_OpenExisting,
            &mut key,
            CM_REGISTRY_HARDWARE,
        )
    } != CR_SUCCESS
    {
        return None;
    }
    let mut guids = Vec::new();
    for name in [w!("DeviceInterfaceGUIDs"), w!("DeviceInterfaceGUID")] {
        let mut size = 0;
        let flags = RRF_RT_REG_MULTI_SZ | RRF_RT_REG_SZ;
        unsafe {
            if RegGetValueW(key, None, name, flags, None, None, Some(&mut size)).is_err() {
                continue;
            }
            let mut data = vec![0u16; size as usize / 2 + 1];
            if RegGetValueW(
                key,
                None,
                name,
                flags,
                None,
                Some(data.as_mut_ptr().cast()),
                Some(&mut size),
            )
            .is_err()
            {
                continue;
            }
            for id in data.split(|c| *c == 0).filter(|id| !id.is_empty()) {
                let s = String::from_utf16_lossy(id);
                if let Ok(guid) = GUID::try_from(s.trim_matches(['{', '}'])) {
                    guids.push(guid)
                }
            }
        }
    }
    unsafe {
        let _ = RegCloseKey(key);
    }
    for guid in guids {
        let flags = CM_GET_DEVICE_INTERFACE_LIST_PRESENT;
        let mut size = 0;
        unsafe {
            if CM_Get_Device_Interface_List_SizeW(&mut size, &guid, instance, flags) != CR_SUCCESS
                || size < 2
            {
                continue;
            }
            let mut buffer = vec![0; size as usize];
            if CM_Get_Device_Interface_ListW(&guid, instance, &mut buffer, flags) != CR_SUCCESS {
                continue;
            }
            let path = buffer.split(|c| *c == 0).next()?;
            if !path.is_empty() {
                return Some(OsString::from_wide(path));
            }
        }
    }
    None
}

fn inspect(instance: &[u16]) -> Option<Device> {
    let mut node = 0;
    let id = PCWSTR(instance.as_ptr());
    if unsafe { CM_Locate_DevNodeW(&mut node, id, CM_LOCATE_DEVNODE_NORMAL) } != CR_SUCCESS {
        return None;
    }
    if !text(node, DEVPKEY_Device_Service)?.eq_ignore_ascii_case("WinUSB") {
        return None;
    }
    let mut physical = node;
    if String::from_utf16_lossy(instance)
        .to_ascii_uppercase()
        .contains("&MI_")
        && unsafe { CM_Get_Parent(&mut physical, node, 0) } != CR_SUCCESS
    {
        return None;
    }
    let capabilities = u32::from_le_bytes(
        property(physical, DEVPKEY_Device_Capabilities)?
            .try_into()
            .ok()?,
    );
    if capabilities & CM_DEVCAP_UNIQUEID.0 == 0 {
        return None;
    }
    let mut physical_id = [0; MAX_DEVICE_ID_LEN as usize];
    if unsafe { CM_Get_Device_IDW(physical, &mut physical_id, 0) } != CR_SUCCESS {
        return None;
    }
    let physical_id =
        String::from_utf16(&physical_id[..physical_id.iter().position(|c| *c == 0)?]).ok()?;
    let compatibles = property(node, DEVPKEY_Device_CompatibleIds)?;
    let (accessory, serial) = super::pnp::phone(&physical_id, &compatibles)?;
    let address = interface_path(node, id)?;
    let id = u64::from_le_bytes(
        property(physical, DEVPKEY_Device_LastArrivalDate)?
            .try_into()
            .ok()?,
    );
    Some(Device {
        id,
        location: text(physical, DEVPKEY_Device_LocationPaths)?,
        name: text(physical, DEVPKEY_Device_BusReportedDeviceDesc)?,
        serial: Some(serial),
        accessory,
        mode: super::pnp::mode(&compatibles),
        address,
    })
}

pub(crate) fn devices() -> Result<Vec<Device>, &'static str> {
    let flags = CM_GETIDLIST_FILTER_ENUMERATOR | CM_GETIDLIST_FILTER_PRESENT;
    let mut size = 0;
    if unsafe { CM_Get_Device_ID_List_SizeW(&mut size, w!("USB"), flags) } != CR_SUCCESS {
        return Err("usb_enumeration_failed");
    }
    let mut ids = vec![0; size as usize];
    if unsafe { CM_Get_Device_ID_ListW(w!("USB"), &mut ids, flags) } != CR_SUCCESS {
        return Err("usb_enumeration_failed");
    }
    Ok(ids
        .split_inclusive(|c| *c == 0)
        .filter(|id| id.len() > 1)
        .filter_map(inspect)
        .collect())
}

#[repr(C)]
struct Setup {
    kind: u8,
    request: u8,
    value: u16,
    index: u16,
    length: u16,
}

#[repr(C)]
struct Overlapped {
    internal: usize,
    high: usize,
    offset: [u32; 2],
    event: OwnedHandle,
}

#[link(name = "winusb")]
unsafe extern "system" {
    fn WinUsb_Initialize(file: *mut c_void, handle: *mut usize) -> i32;
    fn WinUsb_Free(handle: usize) -> i32;
    fn WinUsb_QueryInterfaceSettings(handle: usize, alternate: u8, descriptor: *mut u8) -> i32;
    fn WinUsb_GetDescriptor(
        handle: usize,
        kind: u8,
        index: u8,
        language: u16,
        buffer: *mut u8,
        length: u32,
        count: *mut u32,
    ) -> i32;
    fn WinUsb_ControlTransfer(
        handle: usize,
        setup: Setup,
        buffer: *mut u8,
        length: u32,
        count: *mut u32,
        overlapped: *mut Overlapped,
    ) -> i32;
    fn WinUsb_ReadPipe(
        handle: usize,
        endpoint: u8,
        buffer: *mut u8,
        length: u32,
        count: *mut u32,
        overlapped: *mut Overlapped,
    ) -> i32;
    fn WinUsb_WritePipe(
        handle: usize,
        endpoint: u8,
        buffer: *mut u8,
        length: u32,
        count: *mut u32,
        overlapped: *mut Overlapped,
    ) -> i32;
    fn WinUsb_GetOverlappedResult(
        handle: usize,
        overlapped: *mut Overlapped,
        count: *mut u32,
        wait: i32,
    ) -> i32;
    fn WinUsb_AbortPipe(handle: usize, endpoint: u8) -> i32;
}
#[link(name = "kernel32")]
unsafe extern "system" {
    fn CreateEventW(
        attributes: *const c_void,
        manual: i32,
        initial: i32,
        name: *const u16,
    ) -> *mut c_void;
}

pub(super) struct Control {
    _file: File,
    handle: usize,
}
impl Drop for Control {
    fn drop(&mut self) {
        unsafe {
            WinUsb_Free(self.handle);
        }
    }
}
impl Control {
    pub(super) fn open(device: &Device) -> Result<Self, &'static str> {
        const FILE_FLAG_OVERLAPPED: u32 = 0x40000000;
        let file = File::options()
            .read(true)
            .write(true)
            .custom_flags(FILE_FLAG_OVERLAPPED)
            .open(&device.address)
            .map_err(|e| match e.kind() {
                io::ErrorKind::PermissionDenied => "usb_access_denied",
                _ => "usb_device_unavailable",
            })?;
        let mut handle = 0;
        if unsafe { WinUsb_Initialize(file.as_raw_handle(), &mut handle) } == 0 {
            return Err("usb_interface_busy");
        }
        Ok(Self {
            _file: file,
            handle,
        })
    }
    pub(super) fn request(
        &self,
        input: bool,
        request: u8,
        index: u16,
        bytes: &mut [u8],
    ) -> Result<(), &'static str> {
        let setup = Setup {
            kind: if input { 0xc0 } else { 0x40 },
            request,
            value: 0,
            index,
            length: bytes.len() as u16,
        };
        let mut count = 0;
        let ok = unsafe {
            WinUsb_ControlTransfer(
                self.handle,
                setup,
                bytes.as_mut_ptr(),
                bytes.len() as u32,
                &mut count,
                null_mut(),
            )
        };
        if ok != 0 && count as usize == bytes.len() {
            Ok(())
        } else {
            Err("usb_accessory_control_failed")
        }
    }
    fn interface(&self) -> Option<Interface> {
        let mut descriptor = [0; 9];
        let mut config = vec![0; u16::MAX as usize];
        let mut size = 0;
        unsafe {
            if WinUsb_QueryInterfaceSettings(self.handle, 0, descriptor.as_mut_ptr()) == 0
                || WinUsb_GetDescriptor(
                    self.handle,
                    2,
                    0,
                    0,
                    config.as_mut_ptr(),
                    config.len() as u32,
                    &mut size,
                ) == 0
            {
                return None;
            }
        }
        let bytes = config.get(..size as usize)?;
        descriptors::interface(bytes, *bytes.get(5)?, Some(descriptor[2]), true)
    }
}

pub(super) struct Bulk {
    control: Arc<Control>,
    input: u8,
    output: u8,
    pub(super) output_packet_size: usize,
}
impl Drop for Bulk {
    fn drop(&mut self) {
        unsafe {
            WinUsb_AbortPipe(self.control.handle, self.input);
            WinUsb_AbortPipe(self.control.handle, self.output);
        }
    }
}

impl Bulk {
    pub(super) fn open(device: &Device) -> Result<Self, &'static str> {
        let control = Control::open(device)?;
        let interface = control.interface().ok_or("usb_interface_unavailable")?;
        Ok(Self {
            control: Arc::new(control),
            input: interface.input,
            output: interface.output,
            output_packet_size: interface.packet_size,
        })
    }
    pub(super) fn submit(&self, input: bool, bytes: &[u8], len: usize) -> io::Result<Transfer> {
        let event = unsafe { CreateEventW(null(), 1, 0, null()) };
        if event.is_null() {
            return Err(io::Error::last_os_error());
        }
        let mut pending = Box::new(Overlapped {
            internal: 0,
            high: 0,
            offset: [0; 2],
            event: unsafe { OwnedHandle::from_raw_handle(event) },
        });
        let mut data = if input { vec![0; len] } else { bytes.to_vec() };
        let control = self.control.clone();
        let success = unsafe {
            if input {
                WinUsb_ReadPipe(
                    control.handle,
                    self.input,
                    data.as_mut_ptr(),
                    len as u32,
                    null_mut(),
                    &mut *pending,
                )
            } else {
                WinUsb_WritePipe(
                    control.handle,
                    self.output,
                    data.as_mut_ptr(),
                    len as u32,
                    null_mut(),
                    &mut *pending,
                )
            }
        };
        if success == 0 {
            let error = io::Error::last_os_error();
            if error.raw_os_error() != Some(ERROR_IO_PENDING.0 as i32) {
                return Err(error);
            }
        }
        let (done, rx) = oneshot::channel();
        let mut transfer = Pending {
            control,
            overlapped: Some(pending),
            data,
        };
        tokio::task::spawn_blocking(move || {
            let result = transfer.wait().and_then(|count| {
                super::port::complete(input, std::mem::take(&mut transfer.data), count)
            });
            let _ = done.send(result);
        });
        Ok(rx)
    }
}

// WinUSB retains the OVERLAPPED and buffer until completion, even if the worker is canceled.
struct Pending {
    control: Arc<Control>,
    overlapped: Option<Box<Overlapped>>,
    data: Vec<u8>,
}
impl Pending {
    fn wait(&mut self) -> io::Result<usize> {
        let mut count = 0;
        let mut op = self.overlapped.take().unwrap();
        if unsafe { WinUsb_GetOverlappedResult(self.control.handle, &mut *op, &mut count, 1) } == 0
        {
            return Err(io::Error::last_os_error());
        }
        Ok(count as usize)
    }
}
impl Drop for Pending {
    fn drop(&mut self) {
        if self.overlapped.is_some() {
            let _ = self.wait();
        }
    }
}
