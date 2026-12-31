use tauri::Manager;

#[cfg(target_os = "windows")]
mod windows;

pub(crate) fn init() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("single-instance")
        .setup(|app, _| {
            let id = &app.config().identifier;
            #[cfg(target_os = "linux")]
            let primary = {
                use gtk::gio;
                let bus = gio::bus_get_sync(gio::BusType::Session, gio::Cancellable::NONE)?;
                let handle = app.clone();
                // Flatpak restricts D-Bus ownership to its application ID.
                let flatpak_id = std::env::var("FLATPAK_ID").ok();
                let primary = super::dbus::register_instance(
                    &bus,
                    flatpak_id.as_deref().unwrap_or(id),
                    move || focus(&handle),
                )?;
                if primary {
                    app.manage(bus);
                }
                primary
            };
            #[cfg(target_os = "windows")]
            let primary = windows::register(app, id)?;
            if !primary {
                app.cleanup_before_exit();
                std::process::exit(0);
            }
            Ok(())
        })
        .build()
}

fn focus(app: &tauri::AppHandle) {
    if crate::desktop_migration::focus(app) {
        return;
    }
    let windows = app.webview_windows();
    let candidate = crate::select_reopen_window_label(
        windows
            .iter()
            .map(|(label, window)| (label.as_str(), window.is_visible().ok())),
    );
    if let Some(window) = candidate.and_then(|label| windows.get(&label)) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}
