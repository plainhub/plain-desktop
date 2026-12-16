//! Window operations run on Wry's UI thread. The D3D device, decoder and
//! swap chain stay on one MTA worker, including their final Release calls.
use super::super::windows_avc::Avc;
use super::{Rect, stream::Frame};
use std::{mem::ManuallyDrop, ptr::null_mut};
use tauri::webview::PlatformWebview;
use windows::{
    Win32::{
        Foundation::{E_FAIL, HWND, RECT},
        Graphics::{
            Direct3D11::*,
            Dxgi::{Common::*, *},
        },
        Media::MediaFoundation::*,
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

struct Output {
    chain: IDXGISwapChain1,
    modes: ID3D11VideoProcessorEnumerator,
    processor: ID3D11VideoProcessor,
    target: ID3D11VideoProcessorOutputView,
    size: (u32, u32),
    turns: u8,
}

impl Output {
    fn new(
        hwnd: HWND,
        device: &ID3D11Device,
        video: &ID3D11VideoDevice,
        size: (u32, u32),
        turns: u8,
    ) -> Result<Self> {
        let (w, h) = if turns % 2 == 1 {
            (size.1, size.0)
        } else {
            size
        };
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
                    InputWidth: size.0,
                    InputHeight: size.1,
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
                turns,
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
            if self.turns != 0 {
                context.VideoProcessorSetStreamRotation(
                    &self.processor,
                    0,
                    true,
                    D3D11_VIDEO_PROCESSOR_ROTATION(self.turns.into()),
                );
            }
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
    avc: Avc,
    config: Vec<u8>,
}

impl Decoder {
    pub fn open(view: &View, config: &[u8]) -> Option<Self> {
        Some(Self {
            hwnd: view.hwnd(),
            output: None,
            avc: Avc::open(true, None).ok()?,
            config: config.to_vec(),
        })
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
        let Some(sample) = self.avc.push(
            prefix,
            frame.data(),
            frame.key,
            frame.pts.saturating_mul(10),
            10_000_000 / 60,
        )?
        else {
            return Ok(None);
        };
        let gpu = self.avc.gpu.as_ref().ok_or(E_FAIL)?;
        if self.output.as_ref().map(|o| (o.size, o.turns)) != Some((self.avc.size, frame.turns())) {
            self.output = None;
            self.output = Some(Output::new(
                self.hwnd,
                &gpu.device,
                &gpu.video,
                self.avc.size,
                frame.turns(),
            )?);
        }
        let output = self.output.as_ref().ok_or(E_FAIL)?;
        match output.present(&gpu.video, &gpu.context, &sample) {
            Err(e) if e.code() == DXGI_ERROR_WAS_STILL_DRAWING => Ok(None),
            result => result.map(|()| Some(output.size)),
        }
    }
}
