use std::sync::Mutex;
use tauri::{
    AppHandle, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

use plain_libs::utils::uuid::Uuid;

use crate::commands::{webview_creation, window};

pub(super) const WARM_LABEL: &str = "media-preview-warm";
const WARM_WARMUP_PATH: &str = "/media-preview?__warm__=1";

/// State that survives a single activation: while a preview window is open
/// (whether it was the warm window promoted to visible, or a fresh one we
/// built because the warm window was already in use), we know not to spin
/// up a second warm window. Once the user closes it, the `on_window_event`
/// hook re-fires `init` and a new warm window comes back online.
#[derive(Default)]
pub struct MediaPreviewState {
    warm_label: Mutex<Option<String>>,
}

fn init(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    let voice_over: bool = unsafe {
        objc2::msg_send![&*objc2_app_kit::NSWorkspace::sharedWorkspace(), isVoiceOverEnabled]
    };
    #[cfg(not(target_os = "macos"))]
    let voice_over = false;

    prewarm(voice_over, || build_warm(app));
}

fn prewarm(voice_over: bool, build: impl FnOnce() -> tauri::Result<()>) {
    // Even an unfocused hidden WKWebView posts a focus change to an unnamed group.
    if voice_over {
        return;
    }
    if let Err(e) = build() {
        log::warn!("media_preview warm build failed: {e}");
    }
}

fn build_warm(app: &AppHandle) -> tauri::Result<()> {
    if app.get_webview_window(WARM_LABEL).is_some() {
        return Ok(());
    }
    let url = WebviewUrl::App(WARM_WARMUP_PATH.into());
    let win = crate::internet_links::configure(WebviewWindowBuilder::new(app, WARM_LABEL, url), app)
        .incognito(crate::startup_options::private_webview(app))
        .title("")
        .inner_size(1200.0, 800.0)
        .min_inner_size(900.0, 600.0)
        .visible(false);
    #[cfg(target_os = "macos")]
    let win = win.title_bar_style(tauri::TitleBarStyle::Overlay);
    webview_creation::serialized(|| win.build())?;
    log::info!("media_preview: built warm window");
    Ok(())
}

fn validate_preview_path(path: &str) -> Result<(), String> {
    let pathname = path.split('?').next().unwrap_or_default();
    if pathname == "/media-preview"
        || pathname
            .strip_prefix('/')
            .and_then(|path| path.strip_suffix("/media-preview"))
            .is_some_and(|id| id.len() == 36 && Uuid::parse_str(id).is_ok())
    {
        return Ok(());
    }
    Err("Invalid media preview path".to_owned())
}

fn activate(
    app: &AppHandle,
    visible_path: String,
    origin: Option<PhysicalPosition<i32>>,
) -> String {
    let state = app.state::<MediaPreviewState>();

    // Fast path: a hidden warm window is already waiting. Promote it.
    if let Some(warm) = app.get_webview_window(WARM_LABEL)
        && !warm.is_visible().unwrap_or(false)
    {
        window::place_cascaded(&warm, origin);
        navigate_and_show(&warm, &visible_path);
        if let Ok(mut g) = state.warm_label.lock() {
            *g = Some(WARM_LABEL.to_string());
        }
        log::info!("media_preview: promoted warm");
        return WARM_LABEL.to_string();
    }

    // Fallback: warm window is in use, gone, or didn't make it in time.
    // Build a brand-new window. The warm window is rebuilt next time the
    // user closes the visible one (see `on_window_event` in lib.rs).
    let label = format!("media-preview-{}", plain_libs::utils::dbtime::now_millis_or_zero());
    let url = WebviewUrl::App(visible_path.into());
    let win = crate::internet_links::configure(WebviewWindowBuilder::new(app, &label, url), app)
        .incognito(crate::startup_options::private_webview(app))
        .title("")
        .inner_size(1200.0, 800.0)
        .min_inner_size(900.0, 600.0);
    #[cfg(target_os = "macos")]
    let win = win.title_bar_style(tauri::TitleBarStyle::Overlay);
    match window::build_cascaded(win, origin) {
        Ok(_) => {
            if let Ok(mut g) = state.warm_label.lock() {
                *g = Some(label.clone());
            }
            log::info!("media_preview: built fallback {label}");
            label
        }
        Err(e) => {
            log::error!("media_preview fallback build failed: {e}");
            label
        }
    }
}

fn navigate_and_show(win: &tauri::WebviewWindow, visible_path: &str) {
    let _ = win.show();
    let encoded = plain_libs::serde_json::to_string(visible_path).expect("string serialization");
    let script = format!("window.location.replace({encoded});");
    let _ = win.eval(&script);
    let _ = win.set_focus();
}

/// Called from `on_window_event` (Destroyed) in lib.rs when ANY window
/// dies. If the dead window is one we own (the warm window or an
/// active preview), schedule a rebuild so the next click is fast again.
pub fn on_window_destroyed(app: &AppHandle, label: &str) {
    if label != WARM_LABEL && !label.starts_with("media-preview-") {
        return;
    }
    let state = app.state::<MediaPreviewState>();
    if let Ok(mut g) = state.warm_label.lock()
        && g.as_deref() == Some(label)
    {
        *g = None;
    }
    // Don't rebuild synchronously — Tauri is in the middle of disposing
    // the dead window. Yield to the runtime, then build a fresh one.
    let app2 = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio_sleep(50).await;
        init(&app2);
    });
}

async fn tokio_sleep(ms: u64) {
    tauri::async_runtime::spawn_blocking(move || {
        std::thread::sleep(std::time::Duration::from_millis(ms))
    })
    .await
    .ok();
}

/// Must stay async: sync commands run on the main thread, where webview
/// eval/show/build calls deadlock on Windows (WebView2).
#[tauri::command]
pub async fn media_preview_init(app: AppHandle) {
    if let Err(error) = tauri::async_runtime::spawn_blocking(move || init(&app)).await {
        log::warn!("media_preview init worker failed: {error}");
    }
}

#[tauri::command]
pub async fn media_preview_activate(window: WebviewWindow, path: String) -> Result<String, String> {
    validate_preview_path(&path)?;
    tauri::async_runtime::spawn_blocking(move || {
        activate(window.app_handle(), path, window.outer_position().ok())
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
#[path = "../../tests/unit/commands/media_preview_pool.rs"]
mod tests;
