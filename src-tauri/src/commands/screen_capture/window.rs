use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, Runtime, WebviewUrl, WebviewWindowBuilder};
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
use tauri::{LogicalPosition, LogicalSize};
#[cfg(target_os = "windows")]
use tauri::{PhysicalPosition, PhysicalSize};

#[cfg(target_os = "windows")]
use crate::commands::webview_creation;

use crate::capture::CaptureError;
use crate::capture::CaptureErrorCode;
use crate::capture::DisplayInfo;
use crate::commands::screen_capture::runtime::CaptureWindowPort;
use crate::commands::screen_capture::runtime::CaptureWindowState;
use crate::commands::screen_capture::runtime::DELIVERY_FAILED_EVENT;
use crate::commands::screen_capture::runtime::DeliveryFailedPayload;
use crate::commands::screen_capture::runtime::FRAME_AVAILABLE_EVENT;
use crate::commands::screen_capture::runtime::FrameAvailablePayload;
use crate::commands::screen_capture::runtime::OVERLAY_SESSION_ENDED_EVENT;
use crate::commands::screen_capture::runtime::OverlayConcealment;
use crate::commands::screen_capture::runtime::OverlaySessionEndedPayload;
use crate::commands::screen_capture::runtime::OverlayWindowSpec;
use crate::commands::screen_capture::runtime::RESULT_AVAILABLE_EVENT;
use crate::commands::screen_capture::runtime::ResultAvailablePayload;
use crate::commands::screen_capture::runtime::SESSION_ENDED_EVENT;
use crate::commands::screen_capture::runtime::SESSION_STARTED_EVENT;
use crate::commands::screen_capture::runtime::ScreenCaptureRuntime;
use crate::commands::screen_capture::runtime::SessionEndedPayload;
use crate::commands::screen_capture::runtime::SessionStartedPayload;
use crate::commands::screen_capture::runtime::TARGET_UNAVAILABLE_EVENT;
use crate::commands::screen_capture::runtime::TargetUnavailablePayload;

/// The production implementation of the small synchronous window interface
/// used by the capture runtime. Keeping Tauri handles out of the coordinator
/// makes lifecycle and ordering behavior testable without a webview.
pub struct TauriCaptureWindowPort<R: Runtime> {
    app: AppHandle<R>,
}

#[cfg(target_os = "macos")]
pub(crate) fn overlay_native_window_ids<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Vec<u64> {
    // Only the panels carry screenshot pixels. A previous generation may
    // still be on screen while Tauri processes its asynchronous destruction.
    on_macos_main(app, || Ok(super::macos_panel::window_ids())).unwrap_or_default()
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn overlay_native_window_ids<R: tauri::Runtime>(_app: &tauri::AppHandle<R>) -> Vec<u64> {
    Vec::new()
}

#[cfg(target_os = "macos")]
fn on_macos_main<R: Runtime, T: Send + 'static>(
    app: &AppHandle<R>,
    action: impl FnOnce() -> Result<T, CaptureError> + Send + 'static,
) -> Result<T, CaptureError> {
    if objc2::MainThreadMarker::new().is_some() {
        return action();
    }
    let (send, recv) = std::sync::mpsc::sync_channel(1);
    app.run_on_main_thread(move || {
        let _ = send.send(action());
    })
    .map_err(|error| overlay_error("dispatch capture overlay", error))?;
    recv.recv()
        .map_err(|error| overlay_error("await capture overlay", error))?
}

#[cfg(target_os = "macos")]
pub(crate) fn origin_native_window_id<R: Runtime>(
    app: &AppHandle<R>,
    label: &str,
) -> Result<u64, CaptureError> {
    let window = app.get_webview_window(label).ok_or_else(|| {
        CaptureError::new(
            CaptureErrorCode::TargetUnavailable,
            "capture origin is unavailable",
        )
    })?;
    on_macos_main(app, move || {
        use objc2_app_kit::NSWindow;
        let pointer = window
            .ns_window()
            .map_err(|error| overlay_error("read capture origin", error))?;
        // SAFETY: Tauri owns this NSWindow and we are on AppKit's main thread.
        let native = unsafe { &*pointer.cast::<NSWindow>() };
        u64::try_from(native.windowNumber())
            .ok()
            .filter(|id| *id != 0)
            .ok_or_else(|| {
                CaptureError::new(
                    CaptureErrorCode::TargetUnavailable,
                    "capture origin has no native window id",
                )
            })
    })
}

#[cfg(target_os = "macos")]
fn prepare_macos_overlay<R: Runtime>(window: &tauri::WebviewWindow<R>) -> Result<(), CaptureError> {
    use objc2_app_kit::NSWindow;
    let pointer = window
        .ns_window()
        .map_err(|error| overlay_error("read native capture overlay", error))?;
    // SAFETY: Tauri owns this NSWindow, and callers run on AppKit's main thread.
    let native = unsafe { &*pointer.cast::<NSWindow>() };
    native.setIgnoresMouseEvents(true);
    native.setAlphaValue(0.0);
    super::macos_panel::prepare(window.label(), native)
}

impl<R: Runtime> TauriCaptureWindowPort<R> {
    pub fn new(app: AppHandle<R>) -> Self {
        Self { app }
    }

    fn webview(&self, label: &str) -> Result<tauri::WebviewWindow<R>, CaptureError> {
        self.app.get_webview_window(label).ok_or_else(|| {
            CaptureError::new(
                CaptureErrorCode::OverlayFailed,
                format!("capture window '{label}' is unavailable"),
            )
        })
    }

    fn overlay_builder<'a>(
        app: &'a AppHandle<R>,
        spec: &OverlayWindowSpec,
    ) -> WebviewWindowBuilder<'a, R, AppHandle<R>> {
        WebviewWindowBuilder::new(app, &spec.label, WebviewUrl::App(spec.route.clone().into()))
            .incognito(crate::startup_options::private_webview(app))
            .title("")
            .focused(false)
            .focusable(false)
            .decorations(false)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .closable(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .shadow(false)
    }

    #[cfg(target_os = "windows")]
    fn show_overlay_for_bootstrap(window: &tauri::WebviewWindow<R>) -> Result<(), CaptureError> {
        log::info!("screen capture bootstrapping mapped Windows overlay anchor");
        window
            .set_ignore_cursor_events(true)
            .map_err(|error| overlay_error("make capture bootstrap click-through", error))?;
        window
            .show()
            .map_err(|error| overlay_error("show capture bootstrap anchor", error))?;
        let webview: &tauri::Webview<R> = window.as_ref();
        webview
            .show()
            .map_err(|error| overlay_error("show capture bootstrap webview", error))
    }

    #[cfg(target_os = "windows")]
    fn create_windows_overlay(&self, spec: &OverlayWindowSpec) -> Result<(), CaptureError> {
        webview_creation::serialized(|| self.create_windows_overlay_serialized(spec))
    }

    #[cfg(target_os = "windows")]
    fn create_windows_overlay_serialized(
        &self,
        spec: &OverlayWindowSpec,
    ) -> Result<(), CaptureError> {
        log::info!("screen capture creating serialized Windows capture overlay");
        let window = Self::overlay_builder(&self.app, spec)
            .inner_size(1.0, 1.0)
            .position(0.0, 0.0)
            .transparent(false)
            .visible(true)
            .build()
            .map_err(|error| overlay_error("create Windows capture overlay", error))?;
        Self::show_overlay_for_bootstrap(&window)
    }
}

impl<R: Runtime> CaptureWindowPort for TauriCaptureWindowPort<R> {
    fn window_exists(&self, label: &str) -> bool {
        self.app.get_webview_window(label).is_some()
    }

    fn create_overlay(&self, spec: &OverlayWindowSpec) -> Result<(), CaptureError> {
        if spec.visible {
            return Err(CaptureError::new(
                CaptureErrorCode::OverlayFailed,
                "capture overlay must be created hidden",
            ));
        }
        log::info!(
            "screen capture creating hidden overlay label={} route={}",
            spec.label,
            spec.route
        );
        #[cfg(target_os = "windows")]
        {
            self.create_windows_overlay(spec)?;
        }
        #[cfg(target_os = "macos")]
        {
            // Keep the WKWebView ordered on-screen at its final geometry;
            // macOS 26 can detach the compositor from an initially hidden
            // or resized window. Conceal only its opacity, in the same
            // AppKit turn as creation, until the frontend presents the frame.
            let app = self.app.clone();
            let spec = spec.clone();
            on_macos_main(&self.app, move || {
                let monitor = spec.monitor.as_ref().ok_or_else(|| {
                    CaptureError::new(
                        CaptureErrorCode::OverlayFailed,
                        "macOS capture overlay requires its final monitor geometry",
                    )
                })?;
                let window = Self::overlay_builder(&app, &spec)
                    .position(monitor.logical_origin.x, monitor.logical_origin.y)
                    .inner_size(monitor.logical_size.width, monitor.logical_size.height)
                    .visible(true)
                    .build()
                    .map_err(|error| overlay_error("create visible capture overlay", error))?;
                prepare_macos_overlay(&window)
            })?;
        }
        #[cfg(not(any(target_os = "windows", target_os = "macos")))]
        {
            Self::overlay_builder(&self.app, spec)
                .inner_size(800.0, 600.0)
                .visible(false)
                .build()
                .map_err(|error| overlay_error("create hidden capture overlay", error))?;
        }
        log::info!("screen capture hidden overlay created label={}", spec.label);
        Ok(())
    }

    fn defers_overlay_position_until_presented(&self) -> bool {
        cfg!(any(target_os = "windows", target_os = "macos"))
    }

    fn creates_overlay_at_final_geometry(&self) -> bool {
        cfg!(target_os = "macos")
    }

    fn overlay_creation_monitor(&self) -> Result<DisplayInfo, CaptureError> {
        #[cfg(target_os = "macos")]
        {
            crate::capture::macos::monitor_geometry_at_cursor()
        }
        #[cfg(not(target_os = "macos"))]
        {
            Err(CaptureError::new(
                CaptureErrorCode::OverlayFailed,
                "capture overlays are not created at final geometry on this platform",
            ))
        }
    }

    fn uses_ephemeral_overlay(&self) -> bool {
        cfg!(any(target_os = "windows", target_os = "macos"))
    }

    fn conceal_overlay_for_capture(&self, label: &str) -> Result<(), CaptureError> {
        #[cfg(target_os = "windows")]
        {
            let window = self.webview(label)?;
            Self::show_overlay_for_bootstrap(&window)?;
            log::info!("screen capture waking mapped Windows overlay before acquisition");
            return Ok(());
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = label;
            Ok(())
        }
    }

    fn wake_overlay_for_frame_delivery(
        &self,
        label: &str,
        monitor: &DisplayInfo,
    ) -> Result<(), CaptureError> {
        #[cfg(target_os = "windows")]
        {
            let _window = self.webview(label)?;
            log::info!(
                "screen capture waking Windows overlay for frame delivery at ({},{} {}x{})",
                monitor.physical_origin.x,
                monitor.physical_origin.y,
                monitor.physical_size.width,
                monitor.physical_size.height
            );
            let _ = monitor;
            return Ok(());
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = (label, monitor);
            Ok(())
        }
    }

    fn capture_window_state(
        &self,
        label: &str,
    ) -> Result<Option<CaptureWindowState>, CaptureError> {
        let Some(window) = self.app.get_webview_window(label) else {
            return Ok(None);
        };
        Ok(Some(CaptureWindowState {
            visible: window
                .is_visible()
                .map_err(|error| overlay_error("read capture origin visibility", error))?,
            minimized: window
                .is_minimized()
                .map_err(|error| overlay_error("read capture origin minimized state", error))?,
            focused: window
                .is_focused()
                .map_err(|error| overlay_error("read capture origin focus state", error))?,
        }))
    }

    fn hide_window(&self, label: &str) -> Result<(), CaptureError> {
        let Some(window) = self.app.get_webview_window(label) else {
            // Cleanup is idempotent when a window is already gone.
            return Ok(());
        };
        log::info!("screen capture hiding origin label={label}");
        window
            .hide()
            .map_err(|error| overlay_error("hide capture window", error))
    }

    fn conceal_overlay(&self, label: &str) -> Result<OverlayConcealment, CaptureError> {
        log::info!("screen capture concealing overlay label={label}");
        let Some(_window) = self.app.get_webview_window(label) else {
            return Ok(OverlayConcealment::Hidden);
        };
        #[cfg(any(target_os = "windows", target_os = "macos"))]
        {
            let app = self.app.clone();
            let label = label.to_string();
            tauri::async_runtime::spawn(async move {
                tokio::task::yield_now().await;
                if let Some(window) = app.get_webview_window(&label)
                    && let Err(error) = window.destroy()
                {
                    log::warn!("destroy retired capture overlay failed: {error}");
                }
            });
            Ok(OverlayConcealment::RetirementScheduled)
        }
        #[cfg(not(any(target_os = "windows", target_os = "macos")))]
        {
            match _window.hide() {
                Ok(()) => Ok(OverlayConcealment::Hidden),
                Err(error) => {
                    let hide_error = overlay_error("hide capture window", error);
                    let app = self.app.clone();
                    let label = label.to_string();
                    tauri::async_runtime::spawn(async move {
                        tokio::task::yield_now().await;
                        if let Some(window) = app.get_webview_window(&label)
                            && let Err(error) = window.destroy()
                        {
                            log::warn!("destroy visible capture overlay failed: {error}");
                        }
                    });
                    Ok(OverlayConcealment::DestructionDeferred(hide_error))
                }
            }
        }
    }

    fn restore_window(&self, label: &str, state: CaptureWindowState) -> Result<(), CaptureError> {
        log::info!(
            "screen capture restoring origin label={label} visible={} minimized={} focused={}",
            state.visible,
            state.minimized,
            state.focused
        );
        let Some(window) = self.app.get_webview_window(label) else {
            // A user may close the origin while capture is active. There is nothing
            // left to restore, so this is a successful terminal cleanup.
            return Ok(());
        };
        if state.visible {
            window
                .show()
                .map_err(|error| overlay_error("restore capture origin visibility", error))?;
        }
        if state.minimized {
            window
                .minimize()
                .map_err(|error| overlay_error("restore capture origin minimized state", error))?;
        } else {
            window.unminimize().map_err(|error| {
                overlay_error("restore capture origin unminimized state", error)
            })?;
        }
        if !state.visible {
            window
                .hide()
                .map_err(|error| overlay_error("restore capture origin hidden state", error))?;
        }
        if state.visible && state.focused {
            window
                .set_focus()
                .map_err(|error| overlay_error("restore capture origin focus state", error))?;
        }
        Ok(())
    }

    fn defer_window_action_retry(&self, delay: Duration) {
        let app = self.app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(delay).await;
            let runtime = app.state::<ScreenCaptureRuntime>();
            let windows = TauriCaptureWindowPort::new(app.clone());
            if let Err(error) = runtime.retry_pending_window_actions(&windows) {
                log::warn!("screen capture window cleanup retry failed: {error}");
            }
        });
    }

    fn focus_window(&self, label: &str) -> Result<(), CaptureError> {
        #[cfg(target_os = "macos")]
        {
            let label = label.to_owned();
            return on_macos_main(&self.app, move || super::macos_panel::focus(&label, false));
        }
        #[cfg(not(target_os = "macos"))]
        self.webview(label)?
            .set_focus()
            .map_err(|error| overlay_error("focus active capture", error))
    }

    fn position_overlay(&self, label: &str, monitor: &DisplayInfo) -> Result<(), CaptureError> {
        let window = self.webview(label)?;
        log::info!(
            "screen capture positioning overlay monitor={} physical=({},{} {}x{}) logical=({},{} {}x{}) scale={}",
            monitor.id,
            monitor.physical_origin.x,
            monitor.physical_origin.y,
            monitor.physical_size.width,
            monitor.physical_size.height,
            monitor.logical_origin.x,
            monitor.logical_origin.y,
            monitor.logical_size.width,
            monitor.logical_size.height,
            monitor.scale_factor
        );
        #[cfg(target_os = "linux")]
        if crate::commands::screen_capture::shortcut::current_linux_shortcut_backend()
            == crate::commands::screen_capture::shortcut::LinuxShortcutBackend::WaylandPortalRequired
        {
            return position_wayland_overlay(&window, monitor);
        }
        #[cfg(target_os = "windows")]
        {
            // Tauri monitor snapshots report Windows desktop
            // bounds in physical pixels. Moving a one-pixel bootstrap window
            // with logical coordinates would use its old monitor's DPI and can
            // misplace or mis-size the overlay on mixed-DPI/negative displays.
            window
                .set_focusable(false)
                .map_err(|error| overlay_error("disable capture overlay focus", error))?;
            window
                .set_position(PhysicalPosition::new(
                    monitor.physical_origin.x,
                    monitor.physical_origin.y,
                ))
                .map_err(|error| overlay_error("position capture overlay", error))?;
            window
                .set_size(PhysicalSize::new(
                    monitor.physical_size.width,
                    monitor.physical_size.height,
                ))
                .map_err(|error| overlay_error("size capture overlay", error))?;
            return Ok(());
        }
        #[cfg(target_os = "macos")]
        {
            // macOS overlays are created at their final geometry and are never
            // repositioned; any post-creation resize leaves the WKWebView
            // compositor blank on macOS 26.
            let _ = &window;
            Err(CaptureError::new(
                CaptureErrorCode::OverlayFailed,
                "macOS capture overlays are created at their final geometry and are never repositioned",
            ))
        }
        #[cfg(not(any(target_os = "windows", target_os = "macos")))]
        {
            window
                .set_position(LogicalPosition::new(
                    monitor.logical_origin.x,
                    monitor.logical_origin.y,
                ))
                .map_err(|error| overlay_error("position capture overlay", error))?;
            window
                .set_size(LogicalSize::new(
                    monitor.logical_size.width,
                    monitor.logical_size.height,
                ))
                .map_err(|error| overlay_error("size capture overlay", error))
        }
    }

    fn show_overlay(&self, label: &str) -> Result<(), CaptureError> {
        let window = self.webview(label)?;
        log::info!("screen capture showing overlay label={label}");
        #[cfg(target_os = "macos")]
        {
            return on_macos_main(&self.app, move || {
                super::macos_panel::focus(window.label(), true)
            });
        }
        #[cfg(not(target_os = "macos"))]
        {
            window
                .set_ignore_cursor_events(false)
                .map_err(|error| overlay_error("make capture overlay interactive", error))?;
            window
                .set_focusable(true)
                .map_err(|error| overlay_error("enable capture overlay focus", error))?;
            window
                .show()
                .map_err(|error| overlay_error("show capture overlay", error))?;
            window
                .unminimize()
                .map_err(|error| overlay_error("unminimize capture overlay", error))?;
            #[cfg(target_os = "windows")]
            {
                let webview: &tauri::Webview<R> = window.as_ref();
                webview
                    .show()
                    .map_err(|error| overlay_error("show capture overlay webview", error))?;
            }
            window
                .set_focus()
                .map_err(|error| overlay_error("focus capture overlay", error))
        }
    }

    fn emit_frame_available(
        &self,
        label: &str,
        payload: &FrameAvailablePayload,
    ) -> Result<(), CaptureError> {
        self.app
            .emit_to(label, FRAME_AVAILABLE_EVENT, payload.clone())
            .map_err(|error| overlay_error("publish capture frame metadata", error))
    }

    fn emit_result_available(
        &self,
        label: &str,
        payload: &ResultAvailablePayload,
    ) -> Result<(), CaptureError> {
        if !self.window_exists(label) {
            return Err(CaptureError::new(
                CaptureErrorCode::TargetUnavailable,
                "capture delivery target disappeared before result publication",
            ));
        }
        self.app
            .emit_to(label, RESULT_AVAILABLE_EVENT, payload.clone())
            .map_err(|_| {
                CaptureError::new(
                    CaptureErrorCode::TargetUnavailable,
                    "could not publish capture result metadata to the frozen target",
                )
            })
    }

    fn emit_delivery_failed(
        &self,
        label: &str,
        payload: &DeliveryFailedPayload,
    ) -> Result<(), CaptureError> {
        if !self.window_exists(label) {
            return Err(CaptureError::new(
                CaptureErrorCode::OverlayFailed,
                "capture overlay is unavailable for delivery status publication",
            ));
        }
        self.app
            .emit_to(label, DELIVERY_FAILED_EVENT, payload.clone())
            .map_err(|error| overlay_error("publish capture delivery failure", error))
    }

    fn emit_session_ended(
        &self,
        label: &str,
        payload: &SessionEndedPayload,
    ) -> Result<(), CaptureError> {
        if !self.window_exists(label) {
            return Err(CaptureError::new(
                CaptureErrorCode::TargetUnavailable,
                "capture session target is unavailable",
            ));
        }
        self.app
            .emit_to(label, SESSION_ENDED_EVENT, payload.clone())
            .map_err(|_| {
                CaptureError::new(
                    CaptureErrorCode::TargetUnavailable,
                    "could not publish capture session completion metadata",
                )
            })
    }

    fn emit_session_started(
        &self,
        label: &str,
        payload: &SessionStartedPayload,
    ) -> Result<(), CaptureError> {
        if !self.window_exists(label) {
            return Err(CaptureError::new(
                CaptureErrorCode::TargetUnavailable,
                "capture target disappeared before session publication",
            ));
        }
        self.app
            .emit_to(label, SESSION_STARTED_EVENT, payload.clone())
            .map_err(|_| {
                CaptureError::new(
                    CaptureErrorCode::TargetUnavailable,
                    "could not publish capture session metadata to the frozen target",
                )
            })
    }

    fn emit_target_unavailable(
        &self,
        label: &str,
        payload: &TargetUnavailablePayload,
    ) -> Result<(), CaptureError> {
        if !self.window_exists(label) {
            return Err(CaptureError::new(
                CaptureErrorCode::OverlayFailed,
                "capture overlay is unavailable for target status publication",
            ));
        }
        self.app
            .emit_to(label, TARGET_UNAVAILABLE_EVENT, payload.clone())
            .map_err(|error| overlay_error("publish capture target status", error))
    }

    fn emit_overlay_session_ended(
        &self,
        label: &str,
        payload: &OverlaySessionEndedPayload,
    ) -> Result<(), CaptureError> {
        if !self.window_exists(label) {
            return Err(CaptureError::new(
                CaptureErrorCode::OverlayFailed,
                "capture overlay is unavailable for terminal cleanup publication",
            ));
        }
        self.app
            .emit_to(label, OVERLAY_SESSION_ENDED_EVENT, payload.clone())
            .map_err(|error| overlay_error("publish overlay capture completion metadata", error))
    }
}

pub(super) fn overlay_error(stage: &str, error: impl std::fmt::Display) -> CaptureError {
    CaptureError::new(CaptureErrorCode::OverlayFailed, format!("{stage}: {error}"))
}

#[cfg(target_os = "linux")]
fn wayland_monitor_index(monitor_id: &str) -> Result<i32, CaptureError> {
    let index = monitor_id
        .strip_prefix("wayland-winit:")
        .and_then(|rest| rest.split(':').next())
        .and_then(|value| value.parse::<i32>().ok())
        .filter(|index| *index >= 0)
        .ok_or_else(|| {
            CaptureError::new(
                CaptureErrorCode::InvalidMonitor,
                "the Wayland capture monitor identifier is invalid",
            )
        })?;
    Ok(index)
}

#[cfg(target_os = "linux")]
fn position_wayland_overlay<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    monitor: &DisplayInfo,
) -> Result<(), CaptureError> {
    use gtk::prelude::{GtkWindowExt, MonitorExt, WidgetExt};

    let monitor_index = wayland_monitor_index(&monitor.id)?;
    let gtk_window = window
        .gtk_window()
        .map_err(|error| overlay_error("access Wayland capture overlay", error))?;
    let display = gtk_window.display();
    let gdk_monitor = display.monitor(monitor_index).ok_or_else(|| {
        CaptureError::new(
            CaptureErrorCode::InvalidMonitor,
            "the selected Wayland monitor is no longer available",
        )
    })?;
    let geometry = gdk_monitor.geometry();
    let scale = gdk_monitor.scale_factor();
    let actual_origin = (
        geometry.x().saturating_mul(scale),
        geometry.y().saturating_mul(scale),
    );
    let actual_size = (
        u32::try_from(geometry.width().saturating_mul(scale)).unwrap_or(0),
        u32::try_from(geometry.height().saturating_mul(scale)).unwrap_or(0),
    );
    if actual_origin != (monitor.physical_origin.x, monitor.physical_origin.y)
        || actual_size != (monitor.physical_size.width, monitor.physical_size.height)
    {
        return Err(CaptureError::new(
            CaptureErrorCode::InvalidMonitor,
            "the selected Wayland monitor changed before overlay placement",
        ));
    }
    gtk_window.fullscreen_on_monitor(&display.default_screen(), monitor_index);
    Ok(())
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;

    #[test]
    fn wayland_monitor_index_accepts_only_owned_snapshot_identifiers() {
        assert_eq!(
            wayland_monitor_index("wayland-winit:2:Display:0:0:1920:1080").unwrap(),
            2
        );
        for invalid in [
            "test:2",
            "wayland-winit:-1:Display:0:0:1920:1080",
            "wayland-winit:not-a-number:Display:0:0:1920:1080",
        ] {
            assert_eq!(
                wayland_monitor_index(invalid).unwrap_err().code,
                CaptureErrorCode::InvalidMonitor
            );
        }
    }
}
