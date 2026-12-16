//! The system WebKitGTK runtime may omit either GTK video output or a hardware
//! decoder. Load its existing GStreamer ABI lazily so startup never requires it.
use super::{Rect, stream::Frame};
use gtk::{glib, prelude::*};
use std::{
    ffi::{CString, c_char, c_void},
    ptr::null_mut,
    sync::OnceLock,
};
use tauri::webview::PlatformWebview;

type Ptr = *mut c_void;
#[link(name = "dl")]
unsafe extern "C" {
    fn dlopen(name: *const c_char, flags: i32) -> Ptr;
    fn dlsym(module: Ptr, name: *const c_char) -> Ptr;
}

macro_rules! gst {
    ($($name:ident: ($($arg:ty),*) -> $ret:ty),* $(,)?) => {
        struct Api { $($name: unsafe extern "C" fn($($arg),*) -> $ret),* }
        impl Api {
            fn load()->Option<Self>{
                // The handle lives for the process lifetime. libgstapp links
                // libgstbase and libgstreamer, whose symbols are in its scope.
                unsafe {
                    let library=dlopen(c"libgstapp-1.0.so.0".as_ptr(),2);
                    if library.is_null(){return None}
                    Some(Self{$($name:{
                        let ptr=dlsym(library,concat!(stringify!($name),"\0").as_ptr().cast());
                        if ptr.is_null(){return None}
                        std::mem::transmute::<Ptr,unsafe extern "C" fn($($arg),*) -> $ret>(ptr)
                    }),*})
                }
            }
        }
    }
}

gst! {
    gst_init_check:(Ptr,Ptr,Ptr)->i32,
    gst_parse_launch:(*const c_char,*mut *mut glib::ffi::GError)->Ptr,
    gst_bin_get_by_name:(Ptr,*const c_char)->Ptr,
    gst_object_unref:(Ptr)->(),
    gst_element_set_state:(Ptr,i32)->i32,
    gst_element_get_bus:(Ptr)->Ptr,
    gst_bus_pop_filtered:(Ptr,u32)->Ptr,
    gst_app_src_get_current_level_buffers:(Ptr)->u64,
    gst_app_src_push_buffer:(Ptr,Ptr)->i32,
    gst_buffer_new_allocate:(Ptr,usize,Ptr)->Ptr,
    gst_buffer_fill:(Ptr,usize,*const u8,usize)->usize,
    gst_base_sink_get_last_sample:(Ptr)->Ptr,
    gst_mini_object_unref:(Ptr)->(),
    gst_sample_get_caps:(Ptr)->Ptr,
    gst_caps_get_structure:(Ptr,u32)->Ptr,
    gst_structure_get_int:(Ptr,*const c_char,*mut i32)->i32,
}

struct Pipeline {
    api: &'static Api,
    pipeline: Ptr,
    src: Ptr,
    sink: Ptr,
    bus: Ptr,
}
// Only GStreamer thread-safe operations cross threads. The GTK widget is
// accessed exclusively on the GLib main context.
unsafe impl Send for Pipeline {}
unsafe impl Sync for Pipeline {}
impl Pipeline {
    fn new(api: &'static Api, decoder: &str) -> Option<Self> {
        // Drop stale frames only after decode, never in the compressed stream.
        let description = CString::new(format!(
            "appsrc name=input is-live=true format=time do-timestamp=true \
             caps=video/x-h264,stream-format=byte-stream,alignment=au ! h264parse ! {decoder} ! \
             queue max-size-buffers=1 max-size-bytes=0 max-size-time=0 leaky=downstream ! \
             glupload ! glcolorconvert ! gtkglsink name=display sync=false async=false"
        ))
        .ok()?;
        unsafe {
            let mut err = null_mut();
            let pipeline = (api.gst_parse_launch)(description.as_ptr(), &mut err);
            if !err.is_null() {
                glib::ffi::g_error_free(err);
                if !pipeline.is_null() {
                    (api.gst_object_unref)(pipeline)
                }
                return None;
            }
            if pipeline.is_null() {
                return None;
            }
            let result = Self {
                api,
                pipeline,
                src: (api.gst_bin_get_by_name)(pipeline, c"input".as_ptr()),
                sink: (api.gst_bin_get_by_name)(pipeline, c"display".as_ptr()),
                bus: (api.gst_element_get_bus)(pipeline),
            };
            if result.src.is_null() || result.sink.is_null() || result.bus.is_null() {
                return None;
            }
            Some(result)
        }
    }

    fn sample_size(&self) -> Option<(u32, u32)> {
        let api = self.api;
        unsafe {
            let sample = (api.gst_base_sink_get_last_sample)(self.sink);
            if sample.is_null() {
                return None;
            }
            let caps = (api.gst_sample_get_caps)(sample);
            let (mut w, mut h) = (0, 0);
            if !caps.is_null() {
                let s = (api.gst_caps_get_structure)(caps, 0);
                if !s.is_null() {
                    (api.gst_structure_get_int)(s, c"width".as_ptr(), &mut w);
                    (api.gst_structure_get_int)(s, c"height".as_ptr(), &mut h);
                }
            }
            (api.gst_mini_object_unref)(sample);
            (w > 0 && h > 0).then_some((w as u32, h as u32))
        }
    }
}

impl Drop for Pipeline {
    fn drop(&mut self) {
        unsafe {
            (self.api.gst_element_set_state)(self.pipeline, 1); // GST_STATE_NULL
            for ptr in [self.src, self.sink, self.bus, self.pipeline] {
                if !ptr.is_null() {
                    (self.api.gst_object_unref)(ptr)
                }
            }
        }
    }
}

pub(super) struct View {
    widget: glib::SendWeakRef<gtk::Widget>,
    pipeline: Option<Pipeline>,
}

impl View {
    pub fn open(web: PlatformWebview) -> Option<Self> {
        static API: OnceLock<Option<Api>> = OnceLock::new();
        let api = API.get_or_init(Api::load).as_ref()?;
        if unsafe { (api.gst_init_check)(null_mut(), null_mut(), null_mut()) } == 0 {
            return None;
        }
        let web = web.inner().upcast::<gtk::Widget>();
        let parent = web.parent()?;
        let pipeline = ["vah264dec", "vaapih264dec", "nvh264dec", "v4l2slh264dec"]
            .iter()
            .find_map(|name| Pipeline::new(api, name))?;
        let sink: glib::Object = unsafe {
            glib::translate::from_glib_none(pipeline.sink.cast::<glib::gobject_ffi::GObject>())
        };
        let widget = sink.property::<Option<gtk::Widget>>("widget")?;
        let overlay = if let Ok(overlay) = parent.clone().downcast::<gtk::Overlay>() {
            overlay
        } else {
            let container = parent.downcast::<gtk::Box>().ok()?;
            let index = container.children().iter().position(|w| w == &web)? as i32;
            let overlay = gtk::Overlay::new();
            container.remove(&web);
            overlay.add(&web);
            container.pack_start(&overlay, true, true, 0);
            container.reorder_child(&overlay, index);
            overlay.show();
            overlay
        };
        widget.set_no_show_all(true);
        widget.set_halign(gtk::Align::Start);
        widget.set_valign(gtk::Align::Start);
        overlay.add_overlay(&widget);
        overlay.set_overlay_pass_through(&widget, true);
        // Realize the GL context before waiting for the first sample.
        widget.set_opacity(0.0);
        widget.show();
        if unsafe { (api.gst_element_set_state)(pipeline.pipeline, 4) } == 0 {
            overlay.remove(&widget);
            return None;
        }
        Some(Self {
            widget: widget.downgrade().into(),
            pipeline: Some(pipeline),
        })
    }

    pub fn layout(&self, rect: Option<Rect>) {
        let Some(widget) = self.widget.upgrade() else {
            return;
        };
        let Some(parent) = widget.parent() else {
            return;
        };
        if let Some(rect) = rect {
            let (w, h) = (
                parent.allocated_width() as f64,
                parent.allocated_height() as f64,
            );
            widget.set_margin_start((rect.x * w).round() as i32);
            widget.set_margin_top((rect.y * h).round() as i32);
            widget.set_size_request(
                (rect.width * w).round() as i32,
                (rect.height * h).round() as i32,
            );
            widget.set_opacity(1.0);
            widget.show();
        } else {
            widget.hide()
        }
    }
    pub fn detach(&self) {
        let widget = self.widget.clone();
        glib::idle_add_once(move || {
            if let Some(widget) = widget.upgrade() {
                widget.hide()
            }
        });
    }
}
impl Drop for View {
    fn drop(&mut self) {
        let widget = self.widget.clone();
        let pipeline = self.pipeline.take();
        glib::idle_add_once(move || {
            drop(pipeline);
            if let Some(widget) = widget.upgrade()
                && let Some(parent) = widget.parent().and_downcast::<gtk::Overlay>()
            {
                parent.remove(&widget);
            }
        });
    }
}

pub(super) struct Decoder<'a> {
    pipeline: &'a Pipeline,
    config: Vec<u8>,
    size: Option<(u32, u32)>,
}
impl<'a> Decoder<'a> {
    pub fn open(view: &'a View, config: &[u8]) -> Option<Self> {
        Some(Self {
            pipeline: view.pipeline.as_ref()?,
            config: config.to_vec(),
            size: None,
        })
    }

    pub fn push(&mut self, frame: &Frame) -> Option<Option<(u32, u32)>> {
        // A plain gtkglsink cannot rotate a decoded surface. Use the shared
        // WebCodecs fallback rather than presenting a sideways picture.
        if frame.turns() != 0 {
            return None;
        }
        let p = self.pipeline;
        let api = p.api;
        let prefix = if frame.key {
            self.config.as_slice()
        } else {
            &[]
        };
        let data = frame.data();
        let n = prefix.len() + data.len();
        unsafe {
            let error = (api.gst_bus_pop_filtered)(p.bus, 2); // GST_MESSAGE_ERROR
            if !error.is_null() {
                (api.gst_mini_object_unref)(error);
                return None;
            }
            if (api.gst_app_src_get_current_level_buffers)(p.src) >= 4 {
                return None;
            }
            let buffer = (api.gst_buffer_new_allocate)(null_mut(), n, null_mut());
            if buffer.is_null() {
                return None;
            }
            if (!prefix.is_empty()
                && (api.gst_buffer_fill)(buffer, 0, prefix.as_ptr(), prefix.len()) != prefix.len())
                || (api.gst_buffer_fill)(buffer, prefix.len(), data.as_ptr(), data.len())
                    != data.len()
            {
                (api.gst_mini_object_unref)(buffer);
                return None;
            }
            if (api.gst_app_src_push_buffer)(p.src, buffer) != 0 {
                return None;
            }
        }
        if self.size.is_none() {
            self.size = p.sample_size()
        }
        Some(self.size)
    }
}
