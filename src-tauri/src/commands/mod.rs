pub mod desktop_update;
#[path = "discover/mod.rs"]
pub mod discover;
#[cfg(target_os = "macos")]
pub mod macos_dock;
#[cfg(target_os = "macos")]
pub mod macos_menu;
pub mod media_preview_pool;
pub mod native;
pub mod notification;
pub mod opener;
pub mod reveal;
pub mod screen_capture;
pub mod webview_creation;
pub mod window;

#[tauri::command]
pub fn voice_over_enabled() -> bool {
    #[cfg(target_os = "macos")]
    unsafe {
        objc2::msg_send![&*objc2_app_kit::NSWorkspace::sharedWorkspace(), isVoiceOverEnabled]
    }
    #[cfg(not(target_os = "macos"))]
    false
}
