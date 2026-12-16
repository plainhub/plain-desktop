use super::{
    Rect,
    stream::{Frame, parameters},
};
use std::ffi::c_void;
use tauri::webview::PlatformWebview;

unsafe extern "C" {
    fn plain_mirror_create(web: *mut c_void) -> *mut c_void;
    fn plain_mirror_layout(surface: *mut c_void, x: f64, y: f64, w: f64, h: f64);
    fn plain_mirror_configure(
        surface: *mut c_void,
        sps: *const u8,
        n: usize,
        pps: *const u8,
        m: usize,
        width: *mut u32,
        height: *mut u32,
    ) -> bool;
    fn plain_mirror_push(surface: *mut c_void, data: *const u8, len: usize, key: bool) -> bool;
    fn plain_mirror_rotate(surface: *mut c_void, turns: u8);
    fn plain_mirror_detach(surface: *mut c_void);
    fn plain_mirror_release(surface: *mut c_void);
}

// The retained bridge owns both the main-thread view and worker-only decoder.
// Only detach can race decoding; it clears pending frames under the bridge lock.
pub(super) struct View(*mut c_void);
unsafe impl Send for View {}
unsafe impl Sync for View {}
impl View {
    pub fn open(web: PlatformWebview) -> Option<Self> {
        let ptr = unsafe { plain_mirror_create(web.inner()) };
        (!ptr.is_null()).then(|| Self(ptr))
    }
    pub fn layout(&self, rect: Option<Rect>) {
        let Rect {
            x,
            y,
            width,
            height,
        } = rect.unwrap_or(Rect {
            x: 0.,
            y: 0.,
            width: 0.,
            height: 0.,
        });
        unsafe { plain_mirror_layout(self.0, x, y, width, height) }
    }
    pub fn detach(&self) {
        unsafe { plain_mirror_detach(self.0) }
    }
}
impl Drop for View {
    fn drop(&mut self) {
        unsafe { plain_mirror_release(self.0) }
    }
}

pub(super) struct Decoder<'a> {
    view: &'a View,
    size: (u32, u32),
    turns: u8,
}
impl<'a> Decoder<'a> {
    pub fn open(view: &'a View, config: &[u8]) -> Option<Self> {
        let (sps, pps) = parameters(config)?;
        let mut size = (0, 0);
        unsafe {
            plain_mirror_configure(
                view.0,
                sps.as_ptr(),
                sps.len(),
                pps.as_ptr(),
                pps.len(),
                &mut size.0,
                &mut size.1,
            )
        }
        .then_some(Self {
            view,
            size,
            turns: 0,
        })
    }
    pub fn push(&mut self, frame: &Frame) -> Option<Option<(u32, u32)>> {
        if frame.turns() != self.turns {
            self.turns = frame.turns();
            unsafe { plain_mirror_rotate(self.view.0, self.turns) }
        }
        let data = frame.data();
        unsafe { plain_mirror_push(self.view.0, data.as_ptr(), data.len(), frame.key) }
            .then_some(Some(self.size))
    }
}
