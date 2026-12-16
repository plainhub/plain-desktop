use super::windows_avc::Avc;
use plain_libs::media::camera::{CameraDecoder, HEIGHT as H, WIDTH as W};
use windows::{
    Win32::{
        Foundation::E_FAIL,
        Media::MediaFoundation::{IMF2DBuffer, IMFSample},
    },
    core::{Interface, Result},
};

const PIXELS: usize = W * H;
const SIZE: (u32, u32) = (W as u32, H as u32);
const DURATION: i64 = 10_000_000 / 30;

// All decoder state stays with the COM writer. A failed reference picture
// invalidates the chain, so a replacement decoder must start at an IDR.
pub(super) struct Camera {
    avc: Option<Avc>,
    fallback: Option<CameraDecoder>,
    time: i64,
    waiting: bool,
    buffered: u8,
    nv12: Vec<u8>,
    rgb: Vec<u8>,
}
impl Camera {
    pub fn open() -> Self {
        let avc = Avc::open(true, Some(SIZE))
            .or_else(|err| {
                log::info!("Camera D3D11 unavailable ({err}), trying system CPU decoder");
                Avc::open(false, Some(SIZE))
            })
            .inspect_err(|err| {
                log::warn!("Camera MFT unavailable ({err}), using built-in decoder");
            })
            .ok();
        Self {
            avc,
            fallback: None,
            time: 0,
            waiting: true,
            buffered: 0,
            nv12: Vec::new(),
            rgb: Vec::new(),
        }
    }
    pub fn decode(&mut self, data: &[u8], key: bool, turns: u8) -> Result<Option<&[u8]>> {
        if turns > 3 {
            return Err(E_FAIL.into());
        }
        if self.waiting && !key {
            return Ok(None);
        }
        self.waiting = false;
        self.time += DURATION;
        while let Some(avc) = self.avc.as_mut() {
            let result = avc
                .push(&[], data, key, self.time, DURATION)
                .and_then(|sample| {
                    let Some(sample) = sample else {
                        self.buffered += 1;
                        return if self.buffered > 8 {
                            Err(E_FAIL.into())
                        } else {
                            Ok(false)
                        };
                    };
                    if avc.size != SIZE {
                        return Err(E_FAIL.into());
                    }
                    self.buffered = 0;
                    read_nv12(&sample, &mut self.nv12)?;
                    self.rgb.resize(PIXELS * 3, 0);
                    convert(&self.nv12, turns, &mut self.rgb);
                    Ok(true)
                });
            match result {
                Ok(true) => return Ok(Some(&self.rgb)),
                Ok(false) => return Ok(None),
                Err(err) => {
                    log::warn!("Camera H.264 MFT failed ({err}); switching decoder at keyframe");
                    self.avc = if avc.gpu.is_some() {
                        Avc::open(false, Some(SIZE)).ok()
                    } else {
                        None
                    };
                    self.buffered = 0;
                    if !key {
                        self.waiting = true;
                        return Ok(None);
                    }
                }
            }
        }
        self.rgb = self
            .fallback
            .get_or_insert_with(CameraDecoder::default)
            .decode(data, key, turns)
            .map_err(|_| E_FAIL)?;
        Ok(Some(&self.rgb))
    }
}

fn read_nv12(sample: &IMFSample, out: &mut Vec<u8>) -> Result<()> {
    const LEN: usize = PIXELS * 3 / 2;
    unsafe {
        let buffer = sample.GetBufferByIndex(0)?;
        out.resize(LEN, 0);
        // The DXGI surface may have padded scanlines. Copy through the 2D
        // interface so the RGB converter only ever sees contiguous NV12.
        if let Ok(surface) = buffer.cast::<IMF2DBuffer>() {
            if surface.GetContiguousLength()? as usize != LEN {
                return Err(E_FAIL.into());
            }
            return surface.ContiguousCopyTo(out);
        }
        let mut ptr = std::ptr::null_mut();
        let mut len = 0;
        buffer.Lock(&mut ptr, None, Some(&mut len))?;
        if len as usize == LEN {
            std::ptr::copy_nonoverlapping(ptr, out.as_mut_ptr(), LEN);
        }
        buffer.Unlock()?;
        if len as usize != LEN {
            return Err(E_FAIL.into());
        }
        Ok(())
    }
}

// Match plain-libs' camera crop and limited-range BT.601 conversion. Rotate
// during the copy to the top-down RGB24 writer, without a second RGB frame.
fn convert(nv12: &[u8], turns: u8, rgb: &mut [u8]) {
    const STRIP: usize = (H * H / W + 1) & !1;
    let (y, uv) = nv12.split_at(PIXELS);
    let pixel = |luma: u8, [u, v]: [u8; 2]| {
        let c = 298 * (i32::from(luma) - 16) + 128;
        let u = i32::from(u) - 128;
        let v = i32::from(v) - 128;
        [c + 409 * v, c - 100 * u - 208 * v, c + 516 * u].map(|n| (n >> 8).clamp(0, 255) as u8)
    };
    let pixels = rgb.as_chunks_mut::<3>().0;
    let uv = uv.as_chunks::<2>().0;
    if turns & 1 == 0 {
        // Whole blocks keep bounds checks out of the inner loop.
        const { assert!(W % 32 == 0) };
        for (i, dst) in pixels.as_chunks_mut::<32>().0.iter_mut().enumerate() {
            let start = i * 32;
            let chroma = start / W / 2 * (W / 2) + start % W / 2;
            let luma = &y[start..start + 32];
            let pairs = &uv[chroma..chroma + 16];
            for j in 0..32 {
                dst[j] = pixel(luma[j], pairs[j / 2]);
            }
        }
    } else {
        let scale = |n| (2 * n + 1) * H / (2 * W);
        for (row, dst) in pixels.chunks_exact_mut(W).enumerate() {
            let x = (W - STRIP) / 2 + scale(row);
            for (col, p) in dst.iter_mut().enumerate() {
                let line = H - 1 - scale(col);
                *p = pixel(y[line * W + x], uv[line / 2 * (W / 2) + x / 2]);
            }
        }
    }
    if turns >= 2 {
        pixels.reverse();
    }
}

#[cfg(test)]
#[path = "../../../tests/unit/commands/native/windows_camera.rs"]
mod tests;
