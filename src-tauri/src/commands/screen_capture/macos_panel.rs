//! Keep the Tauri window for IPC and lifecycle, but host its webview in a
//! panel that can take keyboard input without activating the desktop app.
use std::{cell::RefCell, collections::HashMap};

use objc2::{MainThreadOnly, define_class, msg_send, rc::Retained};
use objc2_app_kit::{
    NSBackingStoreType, NSPanel, NSView, NSWindow, NSWindowCollectionBehavior, NSWindowStyleMask,
};

use super::window::overlay_error;
use crate::capture::CaptureError;

define_class!(
    // SAFETY: This main-thread-only subclass adds no state and only overrides
    // the standard key-window eligibility method for a borderless panel.
    #[unsafe(super = NSPanel)]
    #[name = "PlainCapturePanel"]
    struct CapturePanel;

    impl CapturePanel {
        #[unsafe(method(canBecomeKeyWindow))]
        fn can_become_key(&self) -> bool { true }
    }
);

thread_local! {
    static PANELS: RefCell<HashMap<String, Retained<CapturePanel>>> = RefCell::default();
}

pub(super) fn prepare(label: &str, host: &NSWindow) -> Result<(), CaptureError> {
    let content = host
        .contentView()
        .ok_or_else(|| overlay_error("prepare capture panel", "missing content view"))?;
    let responder = host.firstResponder();
    // SAFETY: Use NSPanel's designated initializer with the nonactivating
    // style from creation. The map owns the panel until Tauri destroys its host.
    let panel: Retained<CapturePanel> = unsafe {
        msg_send![CapturePanel::alloc(host.mtm()),
            initWithContentRect: host.frame(),
            styleMask: NSWindowStyleMask::NonactivatingPanel,
            backing: NSBackingStoreType::Buffered,
            defer: false]
    };
    unsafe { panel.setReleasedWhenClosed(false) };
    panel.setLevel(host.level());
    panel.setHasShadow(false);
    panel.setHidesOnDeactivate(false);
    panel.setCollectionBehavior(
        NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::FullScreenAuxiliary,
    );
    panel.setIgnoresMouseEvents(true);
    panel.setAlphaValue(0.0);
    // Tao still queries its window’s content view during lifecycle events.
    let placeholder = NSView::initWithFrame(NSView::alloc(host.mtm()), content.frame());
    host.setContentView(Some(&placeholder));
    panel.setContentView(Some(&content));
    if let Some(responder) = responder.filter(|r| !std::ptr::eq(&**r, &**host)) {
        panel.makeFirstResponder(Some(&responder));
    }
    panel.orderFrontRegardless();
    PANELS.with_borrow_mut(|panels| panels.insert(label.to_owned(), panel));
    Ok(())
}

pub(super) fn focus(label: &str, reveal: bool) -> Result<(), CaptureError> {
    let panel = PANELS
        .with_borrow(|panels| panels.get(label).cloned())
        .ok_or_else(|| overlay_error("focus capture panel", "missing panel"))?;
    // A repeated shortcut during bootstrap must not expose an empty webview.
    if reveal {
        panel.setIgnoresMouseEvents(false);
        panel.setAlphaValue(1.0);
    } else if panel.ignoresMouseEvents() {
        return Ok(());
    }
    panel.orderFrontRegardless();
    panel.makeKeyWindow();
    Ok(())
}

pub(super) fn retire(label: &str) {
    if let Some(panel) = PANELS.with_borrow_mut(|panels| panels.remove(label)) {
        panel.orderOut(None);
        panel.setContentView(None);
    }
}

pub(super) fn window_ids() -> Vec<u64> {
    PANELS.with_borrow(|panels| {
        panels
            .values()
            .filter_map(|panel| u64::try_from(panel.windowNumber()).ok())
            .collect()
    })
}
