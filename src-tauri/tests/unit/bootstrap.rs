use tauri::plugin::Plugin;

#[test]
fn debug_webviews_enable_console_logging_before_frontend_startup() {
    let plugin = super::native_views_plugin::<tauri::Wry>();
    let script = plugin.initialization_script();
    if cfg!(debug_assertions) {
        assert_eq!(script.as_deref(), Some("window.__PLAIN_LOG__ = true;"));
    } else {
        assert_eq!(script, None);
    }
}

#[cfg(target_os = "macos")]
#[test]
fn main_window_limits_background_work_without_suspending_the_page() {
    let context = super::application_context();
    let main = context.config().app.windows.iter().find(|window| window.label == "main").unwrap();
    assert_eq!(
        main.background_throttling,
        Some(tauri::utils::config::BackgroundThrottlingPolicy::Throttle)
    );
}
