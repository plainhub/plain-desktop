//! Shared synchronous H.264 MFT. Construct, feed and drop on the same MTA worker.
use std::{mem::ManuallyDrop, ptr::null_mut};
use windows::{
    Win32::{
        Foundation::{E_FAIL, HMODULE},
        Graphics::{
            Direct3D::D3D_DRIVER_TYPE_HARDWARE, Direct3D11::*, Dxgi::Common::DXGI_FORMAT_NV12,
        },
        Media::MediaFoundation::*,
        System::Com::{
            CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx,
            CoUninitialize,
        },
    },
    core::{Interface, Result},
};

struct Runtime;
impl Runtime {
    fn start() -> Result<Self> {
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
            MFStartup(MF_VERSION, MFSTARTUP_LITE).inspect_err(|_| CoUninitialize())?;
        }
        Ok(Self)
    }
}
impl Drop for Runtime {
    fn drop(&mut self) {
        unsafe {
            let _ = MFShutdown();
            CoUninitialize();
        }
    }
}

pub(super) struct Gpu {
    pub device: ID3D11Device,
    pub video: ID3D11VideoDevice,
    pub context: ID3D11VideoContext,
    manager: IMFDXGIDeviceManager,
}

impl Gpu {
    fn open(require_decoder: bool) -> Result<Self> {
        unsafe {
            let (mut d, mut c) = (None, None);
            D3D11CreateDevice(
                None,
                D3D_DRIVER_TYPE_HARDWARE,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_VIDEO_SUPPORT | D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut d),
                None,
                Some(&mut c),
            )?;
            let device = d.ok_or(E_FAIL)?;
            let context = c.ok_or(E_FAIL)?;
            let _ = context
                .cast::<ID3D11Multithread>()?
                .SetMultithreadProtected(true);
            let video: ID3D11VideoDevice = device.cast()?;
            if require_decoder
                && !video
                    .CheckVideoDecoderFormat(
                        &D3D11_DECODER_PROFILE_H264_VLD_NOFGT,
                        DXGI_FORMAT_NV12,
                    )?
                    .as_bool()
            {
                return Err(E_FAIL.into());
            }
            let (mut token, mut manager) = (0, None);
            MFCreateDXGIDeviceManager(&mut token, &mut manager)?;
            let manager = manager.ok_or(E_FAIL)?;
            manager.ResetDevice(&device, token)?;
            Ok(Self {
                device,
                video,
                context: context.cast()?,
                manager,
            })
        }
    }
}

pub(super) struct Avc {
    transform: IMFTransform,
    pub gpu: Option<Gpu>,
    pub size: (u32, u32),
    buffer_size: Option<u32>,
    _runtime: Runtime,
}

impl Avc {
    pub fn open(hardware: bool, size: Option<(u32, u32)>) -> Result<Self> {
        let runtime = Runtime::start()?;
        let gpu = hardware.then(|| Gpu::open(size.is_some())).transpose()?;
        unsafe {
            let transform: IMFTransform =
                CoCreateInstance(&CLSID_MSH264DecoderMFT, None, CLSCTX_INPROC_SERVER)?;
            let attrs = transform.GetAttributes()?;
            let _ = attrs.SetUINT32(&MF_LOW_LATENCY, 1);
            if let Some(g) = &gpu {
                if attrs.GetUINT32(&MF_SA_D3D11_AWARE)? == 0 {
                    return Err(E_FAIL.into());
                }
                transform
                    .ProcessMessage(MFT_MESSAGE_SET_D3D_MANAGER, g.manager.as_raw() as usize)?;
            }
            let ty = MFCreateMediaType()?;
            ty.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
            ty.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_H264)?;
            ty.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)?;
            if let Some((w, h)) = size {
                ty.SetUINT64(&MF_MT_FRAME_SIZE, ((w as u64) << 32) | h as u64)?;
                ty.SetUINT64(&MF_MT_FRAME_RATE, (30 << 32) | 1)?;
                ty.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, (1 << 32) | 1)?;
            }
            transform.SetInputType(0, &ty, 0)?;
            let mut decoder = Self {
                transform,
                gpu,
                size: (0, 0),
                buffer_size: None,
                _runtime: runtime,
            };
            decoder.select_nv12()?;
            decoder
                .transform
                .ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0)?;
            decoder
                .transform
                .ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0)?;
            Ok(decoder)
        }
    }

    fn select_nv12(&mut self) -> Result<()> {
        unsafe {
            for i in 0..64 {
                let ty = self.transform.GetOutputAvailableType(0, i)?;
                if ty.GetGUID(&MF_MT_SUBTYPE)? != MFVideoFormat_NV12 {
                    continue;
                }
                self.transform.SetOutputType(0, &ty, 0)?;
                let packed = ty.GetUINT64(&MF_MT_FRAME_SIZE)?;
                self.size = ((packed >> 32) as u32, packed as u32);
                let info = self.transform.GetOutputStreamInfo(0)?;
                self.buffer_size = if info.dwFlags
                    & (MFT_OUTPUT_STREAM_PROVIDES_SAMPLES.0
                        | MFT_OUTPUT_STREAM_CAN_PROVIDE_SAMPLES.0) as u32
                    != 0
                {
                    None
                } else {
                    if info.cbSize == 0 || info.cbSize > 128 * 1024 * 1024 {
                        return Err(E_FAIL.into());
                    }
                    Some(info.cbSize)
                };
                return Ok(());
            }
        }
        Err(E_FAIL.into())
    }

    pub fn push(
        &mut self,
        prefix: &[u8],
        data: &[u8],
        key: bool,
        time: i64,
        duration: i64,
    ) -> Result<Option<IMFSample>> {
        let size = u32::try_from(prefix.len().saturating_add(data.len())).map_err(|_| E_FAIL)?;
        unsafe {
            let buffer = MFCreateMemoryBuffer(size)?;
            let mut dest = null_mut();
            buffer.Lock(&mut dest, None, None)?;
            std::ptr::copy_nonoverlapping(prefix.as_ptr(), dest, prefix.len());
            std::ptr::copy_nonoverlapping(data.as_ptr(), dest.add(prefix.len()), data.len());
            buffer.Unlock()?;
            buffer.SetCurrentLength(size)?;
            let sample = MFCreateSample()?;
            sample.AddBuffer(&buffer)?;
            sample.SetSampleTime(time)?;
            sample.SetSampleDuration(duration)?;
            if key {
                sample.SetUINT32(&MFSampleExtension_CleanPoint, 1)?;
            }
            self.transform.ProcessInput(0, &sample, 0)?;
            let mut latest = None;
            for _ in 0..64 {
                let mut out = MFT_OUTPUT_DATA_BUFFER::default();
                if let Some(bytes) = self.buffer_size {
                    let target = MFCreateSample()?;
                    target.AddBuffer(&MFCreateMemoryBuffer(bytes)?)?;
                    out.pSample = ManuallyDrop::new(Some(target));
                }
                let status =
                    self.transform
                        .ProcessOutput(0, std::slice::from_mut(&mut out), &mut 0);
                ManuallyDrop::drop(&mut out.pEvents);
                let decoded = ManuallyDrop::take(&mut out.pSample);
                match status {
                    Ok(()) => latest = Some(decoded.ok_or(E_FAIL)?),
                    Err(e) if e.code() == MF_E_TRANSFORM_NEED_MORE_INPUT => return Ok(latest),
                    Err(e) if e.code() == MF_E_TRANSFORM_STREAM_CHANGE => {
                        latest = None;
                        self.select_nv12()?;
                    }
                    Err(e) => return Err(e),
                }
            }
        }
        Err(E_FAIL.into())
    }
}
