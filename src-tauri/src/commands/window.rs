use plain_libs::utils::uuid::Uuid;
use std::sync::atomic::{AtomicU32, Ordering};
#[cfg(target_os = "macos")]
use std::sync::{Mutex, OnceLock};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, WebviewWindow, WebviewWindowBuilder, Wry,
};

use crate::commands::webview_creation;

/// Diagonal offset (physical pixels) between a freshly opened window and
/// the focused window it cascades from, so the new window stays near its
/// parent instead of landing at the platform default position.
const WINDOW_CASCADE_OFFSET: i32 = 32;

/// Number of distinct cascade steps before the offset wraps back to the
/// base value, so windows opened in a row fan out instead of stacking up.
const WINDOW_CASCADE_STEPS: u32 = 6;

static CASCADE_STEP: AtomicU32 = AtomicU32::new(0);

/// Frame (logical coordinates) of the last closed main-view window, so a
/// dock-icon reopen puts the window back where the user left it instead of
/// at the OS default position.
#[cfg(target_os = "macos")]
#[derive(Clone, Copy)]
struct MainFrame {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

#[cfg(target_os = "macos")]
static LAST_MAIN_FRAME: OnceLock<Mutex<Option<MainFrame>>> = OnceLock::new();

#[cfg(target_os = "macos")]
fn last_main_frame() -> &'static Mutex<Option<MainFrame>> {
    LAST_MAIN_FRAME.get_or_init(|| Mutex::new(None))
}

/// Remember the frame of a closing main-view ("/") window. Called from
/// `CloseRequested`, while the window is still alive and readable.
#[cfg(target_os = "macos")]
pub fn remember_main_window_frame(app: &AppHandle, label: &str) {
    let Some(win) = app.get_webview_window(label) else {
        return;
    };
    if win.url().map(|u| u.path() != "/").unwrap_or(true) {
        return;
    }
    let (Ok(pos), Ok(size), Ok(scale)) =
        (win.outer_position(), win.inner_size(), win.scale_factor())
    else {
        return;
    };
    let pos = pos.to_logical::<f64>(scale);
    let size = size.to_logical::<f64>(scale);
    if let Ok(mut frame) = last_main_frame().lock() {
        *frame = Some(MainFrame {
            x: pos.x,
            y: pos.y,
            w: size.width,
            h: size.height,
        });
    }
}

/// Dock-icon reopen: restore the remembered frame of the last closed
/// main-view window, or center a default-sized one when nothing was
/// recorded yet.
#[cfg(target_os = "macos")]
pub fn reopen_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.set_focus();
        return;
    }
    let label = format!("window-{}", plain_libs::utils::dbtime::now_millis_or_zero());
    let builder = crate::internet_links::configure(tauri::WebviewWindowBuilder::new(app, &label, tauri::WebviewUrl::App("/".into())), app)
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Throttle)
        .incognito(crate::startup_options::private_webview(app))
        .title("")
        .min_inner_size(900.0, 600.0)
        .disable_drag_drop_handler()
        .title_bar_style(tauri::TitleBarStyle::Overlay);
    let builder = match last_main_frame().lock().ok().and_then(|f| *f) {
        Some(f) => builder.position(f.x, f.y).inner_size(f.w, f.h),
        None => builder.inner_size(1200.0, 800.0).center(),
    };
    if let Err(e) = builder.build() {
        log::error!("reopen_main_window failed: {e}");
    }
}

fn focused_position(app: &AppHandle) -> Option<PhysicalPosition<i32>> {
    app.webview_windows()
        .values()
        .find(|win| win.is_focused().unwrap_or(false))?
        .outer_position()
        .ok()
}

pub(super) fn place_cascaded(win: &WebviewWindow, origin: Option<PhysicalPosition<i32>>) {
    if let Some(origin) = origin {
        let step = CASCADE_STEP.fetch_add(1, Ordering::Relaxed);
        if let Err(e) = win.set_position(cascaded_position(origin, step)) {
            log::warn!("window cascade placement failed: {e}");
        }
    }
}

pub(super) fn build_cascaded(
    builder: WebviewWindowBuilder<'_, Wry, AppHandle>,
    origin: Option<PhysicalPosition<i32>>,
) -> tauri::Result<WebviewWindow> {
    let Some(origin) = origin else {
        return webview_creation::serialized(|| builder.build());
    };
    // Set physical coordinates before showing the window, including on scaled displays.
    let win = webview_creation::serialized(|| builder.visible(false).focused(false).build())?;
    place_cascaded(&win, Some(origin));
    win.show()?;
    let _ = win.set_focus();
    Ok(win)
}

fn cascaded_position(origin: PhysicalPosition<i32>, step: u32) -> PhysicalPosition<i32> {
    let delta = WINDOW_CASCADE_OFFSET * (1 + (step % WINDOW_CASCADE_STEPS) as i32);
    PhysicalPosition::new(
        origin.x.saturating_add(delta),
        origin.y.saturating_add(delta),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn device_identity_survives_page_navigation() {
        let id = "706c6169-0001-8000-8000-000000000003";
        assert_eq!(window_device("/"), "");
        assert_eq!(window_device("/files"), "");
        assert_eq!(window_device(&format!("/{id}")), id);
        assert_eq!(window_device(&format!("/{id}/audios")), id);
        assert_eq!(window_device(&format!("/images/{id}")), "");
    }

    #[test]
    fn first_open_offsets_diagonally_from_origin() {
        let origin = PhysicalPosition::new(100, 200);
        assert_eq!(
            cascaded_position(origin, 0),
            PhysicalPosition::new(132, 232)
        );
    }

    #[test]
    fn successive_opens_step_further() {
        let origin = PhysicalPosition::new(0, 0);
        assert_eq!(cascaded_position(origin, 1), PhysicalPosition::new(64, 64));
        assert_eq!(cascaded_position(origin, 2), PhysicalPosition::new(96, 96));
    }

    #[test]
    fn offset_wraps_after_max_steps() {
        let origin = PhysicalPosition::new(50, 60);
        let last = cascaded_position(origin, WINDOW_CASCADE_STEPS - 1);
        assert_eq!(last, PhysicalPosition::new(50 + 32 * 6, 60 + 32 * 6));
        assert_eq!(
            cascaded_position(origin, WINDOW_CASCADE_STEPS),
            cascaded_position(origin, 0)
        );
    }

    #[test]
    fn saturates_at_coordinate_bounds() {
        let origin = PhysicalPosition::new(i32::MAX, i32::MIN);
        assert_eq!(
            cascaded_position(origin, 0),
            PhysicalPosition::new(i32::MAX, i32::MIN + WINDOW_CASCADE_OFFSET)
        );
    }
}

/// Core logic — usable from both the Tauri command and the native menu handler.
pub fn create_window(app: &AppHandle, path: String) {
    create_window_from(app, path, focused_position(app));
}

fn create_window_from(app: &AppHandle, path: String, origin: Option<PhysicalPosition<i32>>) {
    // Reuse an existing window with the same path if one is already open.
    for win in app.webview_windows().values() {
        if win
            .url()
            .is_ok_and(|u| u.join(&path).is_ok_and(|target| target == u))
        {
            let _ = win.set_focus();
            return;
        }
    }

    if let Err(error) = build_app_window(app, path, origin) {
        log::error!("open_window failed: {error}");
    }
}

pub(crate) fn request_file_access(app: &AppHandle) -> tauri::Result<()> {
    let callbacks = app.state::<super::native::callbacks::HostCallbacks>();
    let windows = app.webview_windows();
    let mut candidates: Vec<_> = windows
        .values()
        .filter(|win| super::screen_capture::runtime::is_regular_window_label(win.label()))
        .collect();
    candidates.sort_by_key(|win| win.label() != "main");
    for win in candidates {
        if callbacks.request_file_access(win.label())
            || win
                .url()
                .is_ok_and(|url| url.path() == "/" && url.query() == Some("requestFileAccess"))
        {
            win.show()?;
            win.unminimize()?;
            return win.set_focus();
        }
    }
    // All remaining views may be controlling remote devices.
    build_app_window(app, "/?requestFileAccess".into(), focused_position(app))
}

fn build_app_window(
    app: &AppHandle,
    path: String,
    origin: Option<PhysicalPosition<i32>>,
) -> tauri::Result<()> {
    let label = format!("window-{}", plain_libs::utils::dbtime::now_millis_or_zero());
    let url = tauri::WebviewUrl::App(path.into());
    // The native drag-drop handler swallows OS drops before the webview sees
    // them, which kills the HTML5 drop zones used to upload files.
    let win = crate::internet_links::configure(tauri::WebviewWindowBuilder::new(app, &label, url), app)
        .incognito(crate::startup_options::private_webview(app))
        .title("")
        .inner_size(1200.0, 800.0)
        .min_inner_size(900.0, 600.0)
        .disable_drag_drop_handler();
    #[cfg(target_os = "macos")]
    let win = win.title_bar_style(tauri::TitleBarStyle::Overlay);
    build_cascaded(win, origin).map(|_| ())
}

pub fn open_about(app: &AppHandle, update: bool) -> tauri::Result<()> {
    let label = "about";
    #[cfg(target_os = "macos")]
    let title = super::macos_menu::about_title(app, update);
    #[cfg(not(target_os = "macos"))]
    let title = "About PlainApp";
    if let Some(win) = app.get_webview_window(label) {
        #[cfg(target_os = "macos")]
        win.set_title(&title)?;
        win.emit("about-opened", update)?;
        return win.set_focus();
    }
    let path = if update { "/about?update" } else { "/about" };
    let win = crate::internet_links::configure(tauri::WebviewWindowBuilder::new(app, label, tauri::WebviewUrl::App(path.into())), app)
        .initialization_script(if super::desktop_update::supported() {
            "window.__PLAIN_DESKTOP_UPDATE__ = true;"
        } else {
            "window.__PLAIN_DESKTOP_UPDATE__ = false;"
        })
        .incognito(crate::startup_options::private_webview(app))
        .title(title)
        .inner_size(400.0, 560.0)
        .resizable(false)
        .center();
    #[cfg(target_os = "macos")]
    let win = win.title_bar_style(tauri::TitleBarStyle::Overlay);
    win.build()?;
    Ok(())
}

// Building WebView2 windows on the main thread can deadlock.
#[tauri::command]
pub async fn open_about_window(app: AppHandle, update: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || open_about(&app, update))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

/// Always creates a new window at "/" without checking for an existing one.
/// Used by the macOS dock "New Window" action.
pub fn new_window(app: &AppHandle) {
    if let Err(error) = build_app_window(app, "/".into(), focused_position(app)) {
        log::error!("new_window failed: {error}");
    }
}

// Vue routes keep the device UUID as their first segment, even off the home page.
fn window_device(path: &str) -> &str {
    path.split('/')
        .nth(1)
        .filter(|id| id.len() == 36 && Uuid::parse_str(id).is_ok())
        .unwrap_or_default()
}

#[tauri::command]
pub async fn open_device_window(window: WebviewWindow, device_id: String) -> Result<(), String> {
    let path = format!("/{device_id}");
    if window_device(&path) != device_id {
        return Err("Invalid device ID".into());
    }
    // Keep lookup and creation together for simultaneous switches from different windows.
    // WebView2 creation must stay off the main thread.
    tauri::async_runtime::spawn_blocking(move || -> tauri::Result<()> {
        static SWITCH: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _guard = SWITCH.lock().unwrap_or_else(|err| err.into_inner());
        let app = window.app_handle();
        let mut windows: Vec<_> = app
            .webview_windows()
            .into_values()
            .filter(|win| super::screen_capture::runtime::is_regular_window_label(win.label()))
            .collect();
        // Prefer the original window over secondary windows opened for search results.
        windows.sort_by(|a, b| a.label().cmp(b.label()));
        for win in windows {
            if win
                .url()
                .is_ok_and(|url| window_device(url.path()).eq_ignore_ascii_case(&device_id))
            {
                win.show()?;
                win.unminimize()?;
                return win.set_focus();
            }
        }
        build_app_window(app, path, window.outer_position().ok())
    })
    .await
    .map_err(|err| err.to_string())?
    .map_err(|err| err.to_string())
}

/// Open a new app window at the given path (e.g. "/messages").
/// If a window at that exact path is already open it receives focus instead.
/// Must stay async: sync commands run on the main thread, where
/// WebviewWindowBuilder::build() deadlocks on Windows (WebView2).
#[tauri::command]
pub async fn open_window(window: WebviewWindow, path: String) {
    if let Err(error) = tauri::async_runtime::spawn_blocking(move || {
        create_window_from(window.app_handle(), path, window.outer_position().ok());
    })
    .await
    {
        log::error!("open_window worker failed: {error}");
    }
}

/// Update the display name shown for this window in the macOS dock right-click menu.
/// The frontend calls this whenever the active device session changes.
#[tauri::command]
pub fn set_window_device_name(_window: tauri::Window, _name: String) {
    #[cfg(target_os = "macos")]
    crate::commands::macos_dock::set_window_device_name(_window.label(), &_name);
}
