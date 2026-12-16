//! Window operations run on Wry's UI thread. The D3D device, decoder and
//! swap chain stay on one MTA worker, including their final Release calls.
use super::{Rect, stream::Frame};
use std::{mem::ManuallyDrop, ptr::null_mut};
use tauri::webview::PlatformWebview;
use windows::{
    Win32::{
        Foundation::{E_FAIL, HMODULE, HWND, RECT},
        Graphics::{
            Direct3D::D3D_DRIVER_TYPE_HARDWARE,
            Direct3D11::*,
            Dxgi::{Common::*, *},
        },
        Media::MediaFoundation::*,
        System::Com::{
            CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx,
            CoUninitialize,
        },
        UI::WindowsAndMessaging::*,
    },
    core::{Interface, Result, w},
};

pub(super) struct View {
    parent: usize,
    child: usize,
}
impl View {
    fn hwnd(&self) -> HWND {
        HWND(self.child as _)
    }
    pub fn open(web: PlatformWebview) -> Option<Self> {
        unsafe {
            let mut parent = HWND::default();
            web.controller().ParentWindow(&mut parent).ok()?;
            let child = CreateWindowExW(
                WS_EX_TRANSPARENT | WS_EX_NOACTIVATE,
                w!("STATIC"),
                None,
                WS_CHILD | WS_DISABLED | WS_CLIPSIBLINGS,
                0,
                0,
                1,
                1,
                Some(parent),
                None,
                None,
                None,
            )
            .ok()?;
            Some(Self {
                parent: parent.0 as _,
                child: child.0 as _,
            })
        }
    }
    pub fn layout(&self, rect: Option<Rect>) {
        unsafe {
            let mut bounds = RECT::default();
            if let Some(r) = rect
                && GetClientRect(HWND(self.parent as _), &mut bounds).is_ok()
            {
                let (w, h) = (bounds.right as f64, bounds.bottom as f64);
                let _ = SetWindowPos(
                    self.hwnd(),
                    Some(HWND_TOP),
                    (w * r.x).round() as i32,
                    (h * r.y).round() as i32,
                    (w * r.width).round() as i32,
                    (h * r.height).round() as i32,
                    SWP_NOACTIVATE | SWP_SHOWWINDOW,
                );
            } else {
                let _ = ShowWindow(self.hwnd(), SW_HIDE);
            }
        }
    }
    pub fn detach(&self) {
        unsafe {
            let _ = ShowWindowAsync(self.hwnd(), SW_HIDE);
        }
    }
}
impl Drop for View {
    fn drop(&mut self) {
        unsafe {
            let _ = PostMessageW(
                Some(self.hwnd()),
                WM_CLOSE,
                Default::default(),
                Default::default(),
            );
        }
    }
}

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

struct Output {
    chain: IDXGISwapChain1,
    modes: ID3D11VideoProcessorEnumerator,
    processor: ID3D11VideoProcessor,
    target: ID3D11VideoProcessorOutputView,
    size: (u32, u32),
}

impl Output {
    fn new(
        hwnd: HWND,
        device: &ID3D11Device,
        video: &ID3D11VideoDevice,
        size: (u32, u32),
    ) -> Result<Self> {
        let (w, h) = size;
        if w == 0 || h == 0 || w > 8192 || h > 8192 {
            return Err(E_FAIL.into());
        }
        let rate = DXGI_RATIONAL {
            Numerator: 60,
            Denominator: 1,
        };
        unsafe {
            let factory: IDXGIFactory2 = device.cast::<IDXGIDevice>()?.GetAdapter()?.GetParent()?;
            let chain = factory.CreateSwapChainForHwnd(
                device,
                hwnd,
                &DXGI_SWAP_CHAIN_DESC1 {
                    Width: w,
                    Height: h,
                    Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                    SampleDesc: DXGI_SAMPLE_DESC {
                        Count: 1,
                        Quality: 0,
                    },
                    BufferUsage: DXGI_USAGE_RENDER_TARGET_OUTPUT,
                    BufferCount: 2,
                    SwapEffect: DXGI_SWAP_EFFECT_FLIP_DISCARD,
                    Scaling: DXGI_SCALING_STRETCH,
                    AlphaMode: DXGI_ALPHA_MODE_IGNORE,
                    ..Default::default()
                },
                None,
                None,
            )?;
            device.cast::<IDXGIDevice1>()?.SetMaximumFrameLatency(1)?;
            let modes =
                video.CreateVideoProcessorEnumerator(&D3D11_VIDEO_PROCESSOR_CONTENT_DESC {
                    InputFrameFormat: D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE,
                    InputWidth: w,
                    InputHeight: h,
                    InputFrameRate: rate,
                    OutputWidth: w,
                    OutputHeight: h,
                    OutputFrameRate: rate,
                    Usage: D3D11_VIDEO_USAGE_PLAYBACK_NORMAL,
                })?;
            let processor = video.CreateVideoProcessor(&modes, 0)?;
            let back: ID3D11Texture2D = chain.GetBuffer(0)?;
            let mut target = None;
            video.CreateVideoProcessorOutputView(
                &back,
                &modes,
                &D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC {
                    ViewDimension: D3D11_VPOV_DIMENSION_TEXTURE2D,
                    ..Default::default()
                },
                Some(&mut target),
            )?;
            Ok(Self {
                chain,
                modes,
                processor,
                target: target.ok_or(E_FAIL)?,
                size,
            })
        }
    }

    fn present(
        &self,
        video: &ID3D11VideoDevice,
        context: &ID3D11VideoContext,
        sample: &IMFSample,
    ) -> Result<()> {
        unsafe {
            let buffer: IMFDXGIBuffer = sample.GetBufferByIndex(0)?.cast()?;
            let mut ptr = null_mut();
            buffer.GetResource(&ID3D11Texture2D::IID, &mut ptr)?;
            let texture = ID3D11Texture2D::from_raw(ptr);
            let mut desc = D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC {
                ViewDimension: D3D11_VPIV_DIMENSION_TEXTURE2D,
                ..Default::default()
            };
            desc.Anonymous.Texture2D.ArraySlice = buffer.GetSubresourceIndex()?;
            let mut input = None;
            video.CreateVideoProcessorInputView(&texture, &self.modes, &desc, Some(&mut input))?;
            let crop = RECT {
                right: self.size.0 as i32,
                bottom: self.size.1 as i32,
                ..Default::default()
            };
            context.VideoProcessorSetStreamSourceRect(&self.processor, 0, true, Some(&crop));
            let mut stream = D3D11_VIDEO_PROCESSOR_STREAM {
                Enable: true.into(),
                pInputSurface: ManuallyDrop::new(input),
                ..Default::default()
            };
            let blit = context.VideoProcessorBlt(
                &self.processor,
                &self.target,
                0,
                std::slice::from_ref(&stream),
            );
            ManuallyDrop::drop(&mut stream.pInputSurface);
            blit?;
            self.chain.Present(0, DXGI_PRESENT_DO_NOT_WAIT).ok()
        }
    }
}

pub(super) struct Decoder {
    hwnd: HWND,
    output: Option<Output>,
    transform: IMFTransform,
    _manager: IMFDXGIDeviceManager,
    device: ID3D11Device,
    video: ID3D11VideoDevice,
    context: ID3D11VideoContext,
    config: Vec<u8>,
    _runtime: Runtime,
}

fn select_nv12(transform: &IMFTransform) -> Result<()> {
    unsafe {
        for i in 0..64 {
            let ty = transform.GetOutputAvailableType(0, i)?;
            if ty.GetGUID(&MF_MT_SUBTYPE)? == MFVideoFormat_NV12 {
                return transform.SetOutputType(0, &ty, 0);
            }
        }
    }
    Err(E_FAIL.into())
}

impl Decoder {
    pub fn open(view: &View, config: &[u8]) -> Option<Self> {
        Self::create(view.hwnd(), config).ok()
    }
    fn create(hwnd: HWND, config: &[u8]) -> Result<Self> {
        let runtime = Runtime::start()?;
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
            let (mut token, mut manager) = (0, None);
            MFCreateDXGIDeviceManager(&mut token, &mut manager)?;
            let manager = manager.ok_or(E_FAIL)?;
            manager.ResetDevice(&device, token)?;
            let transform: IMFTransform =
                CoCreateInstance(&CLSID_MSH264DecoderMFT, None, CLSCTX_INPROC_SERVER)?;
            let attrs = transform.GetAttributes()?;
            if attrs.GetUINT32(&MF_SA_D3D11_AWARE)? == 0 {
                return Err(E_FAIL.into());
            }
            let _ = attrs.SetUINT32(&MF_LOW_LATENCY, 1);
            transform.ProcessMessage(MFT_MESSAGE_SET_D3D_MANAGER, manager.as_raw() as usize)?;
            let ty = MFCreateMediaType()?;
            ty.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
            ty.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_H264)?;
            ty.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)?;
            transform.SetInputType(0, &ty, 0)?;
            select_nv12(&transform)?;
            transform.ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0)?;
            transform.ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0)?;
            Ok(Self {
                hwnd,
                output: None,
                transform,
                _manager: manager,
                video: device.cast()?,
                device,
                context: context.cast()?,
                config: config.to_vec(),
                _runtime: runtime,
            })
        }
    }
    pub fn push(&mut self, frame: &Frame) -> Option<Option<(u32, u32)>> {
        self.decode(frame).ok()
    }
    fn decode(&mut self, frame: &Frame) -> Result<Option<(u32, u32)>> {
        let prefix = if frame.key {
            self.config.as_slice()
        } else {
            &[]
        };
        let size = prefix.len() + frame.data().len();
        unsafe {
            let buffer = MFCreateMemoryBuffer(size as u32)?;
            let mut dest = null_mut();
            buffer.Lock(&mut dest, None, None)?;
            std::ptr::copy_nonoverlapping(prefix.as_ptr(), dest, prefix.len());
            std::ptr::copy_nonoverlapping(
                frame.data().as_ptr(),
                dest.add(prefix.len()),
                frame.data().len(),
            );
            buffer.Unlock()?;
            buffer.SetCurrentLength(size as u32)?;
            let sample = MFCreateSample()?;
            sample.AddBuffer(&buffer)?;
            sample.SetSampleTime(frame.pts.saturating_mul(10))?;
            sample.SetSampleDuration(10_000_000 / 60)?;
            if frame.key {
                sample.SetUINT32(&MFSampleExtension_CleanPoint, 1)?;
            }
            self.transform.ProcessInput(0, &sample, 0)?;
            let mut latest = None;
            loop {
                let mut out = MFT_OUTPUT_DATA_BUFFER::default();
                let status =
                    self.transform
                        .ProcessOutput(0, std::slice::from_mut(&mut out), &mut 0);
                ManuallyDrop::drop(&mut out.pEvents);
                let decoded = ManuallyDrop::take(&mut out.pSample);
                match status {
                    Ok(()) => latest = Some(decoded.ok_or(E_FAIL)?),
                    Err(e) if e.code() == MF_E_TRANSFORM_NEED_MORE_INPUT => break,
                    Err(e) if e.code() == MF_E_TRANSFORM_STREAM_CHANGE => {
                        select_nv12(&self.transform)?;
                        latest = None;
                        self.output = None;
                    }
                    Err(e) => return Err(e),
                }
            }
            let Some(latest) = latest else {
                return Ok(None);
            };
            if self.output.is_none() {
                let packed = self
                    .transform
                    .GetOutputCurrentType(0)?
                    .GetUINT64(&MF_MT_FRAME_SIZE)?;
                self.output = Some(Output::new(
                    self.hwnd,
                    &self.device,
                    &self.video,
                    ((packed >> 32) as u32, packed as u32),
                )?);
            }
            let output = self.output.as_ref().unwrap();
            match output.present(&self.video, &self.context, &latest) {
                Err(e) if e.code() == DXGI_ERROR_WAS_STILL_DRAWING => Ok(None),
                result => result.map(|()| Some(output.size)),
            }
        }
    }
}
