use plain_rs::features::{
    access::AccessFeature,
    prefs::{Prefs, pref_keys::API_PERMISSIONS},
};
use plain_rs::infrastructure::{
    data_paths::{DataPaths, directory::DataDirectory},
    host::startup::StarterData,
    platform::system::log as app_log,
};
use plain_server::server::ContentServer;
use std::{path::Path, sync::Arc};
use tauri::Manager;

pub(crate) fn application_context() -> tauri::Context<tauri::Wry> {
    let context = tauri::generate_context!();
    #[cfg(target_os = "macos")]
    let mut context: tauri::Context<tauri::Wry> = context;
    #[cfg(target_os = "macos")]
    if let Some(main) = context.config_mut().app.windows.iter_mut().find(|w| w.label == "main") {
        main.background_throttling = Some(tauri::utils::config::BackgroundThrottlingPolicy::Throttle);
    }
    context
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "linux")]
    crate::host::webview::configure_media_backend();
    let startup = crate::startup_options::Options::read().expect("invalid startup options");
    app_log::init("trace").expect("initialize the shared logger");
    let mut context = application_context();
    if startup.private_webview {
        for window in &mut context.config_mut().app.windows {
            window.incognito = true;
        }
    }
    let builder = tauri::Builder::default();
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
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
    }));
    let builder = if let Some(plugin) =
        crate::commands::screen_capture::shortcut::ordinary_shortcut_plugin()
    {
        builder.plugin(plugin)
    } else {
        builder
    };
    let builder = crate::native_resource_protocol::with_native_resource_protocol(builder);
    let app = builder
        .plugin(native_views_plugin())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(crate::commands::media_preview_pool::MediaPreviewState::default())
        .manage(crate::commands::screen_capture::runtime::ScreenCaptureRuntime::default())
        .manage(crate::commands::native::views::NativeViews::default())
        .manage(crate::commands::native::input::Inputs::default())
        .manage(crate::commands::native::speaker::SpeakerState::default())
        .manage(crate::commands::native::callbacks::HostCallbacks::default())
        .manage(crate::commands::native::uploads::UploadWriters::default())
        .manage(startup)
        .setup(|app| {
            app.manage(crate::commands::native::usb::UsbSessions::new(
                app.state::<crate::commands::native::callbacks::HostCallbacks>().route.clone(),
            ));
            #[cfg(target_os = "linux")]
            app.manage(crate::host::clipboard::LinuxClipboard::new());

            plain_rs::infrastructure::platform::version::set_version(&app.package_info().version.to_string());
            let startup = app.state::<crate::startup_options::Options>().inner().clone();
            let log_file = if startup.directories.is_none() {
                let path = app.path().app_log_dir()?.join("plain.log");
                app_log::set_file(&path)?;
                Some(path)
            } else {
                None
            };
            let (data_dir, cache_dir) = match &startup.directories {
                Some(directories) => (directories.data.clone(), directories.cache.clone()),
                None => (app.path().app_data_dir()?, app.path().app_cache_dir()?),
            };
            let migration = crate::desktop_migration::Startup { data_dir, cache_dir, log_file };
            if crate::desktop_migration::pending(&migration.data_dir) {
                crate::desktop_migration::show(app.handle(), migration)?;
            } else {
                let core = tauri::async_runtime::block_on(async {
                    open_desktop_core(&migration.data_dir, &migration.cache_dir)
                })
                .map_err(std::io::Error::other)?;
                finish_startup(app.handle(), Arc::new(core), migration.log_file)?;
                open_main_window(app.handle())?;
            }
            Ok(())
        })
        .on_page_load(|webview, payload| {
            let app = webview.app_handle().clone();
            let runtime = app.state::<crate::commands::screen_capture::runtime::ScreenCaptureRuntime>();
            let windows = crate::commands::screen_capture::window::TauriCaptureWindowPort::new(app.clone());
            let overlay_generation =
                crate::commands::screen_capture::runtime::is_overlay_window_label(webview.label())
                    .then(|| {
                        payload.url().query_pairs().find_map(|(key, value)| {
                            (key == "overlayGeneration")
                                .then(|| value.parse::<u64>().ok())
                                .flatten()
                        })
                    })
                    .flatten();
            let result = match payload.event() {
                tauri::webview::PageLoadEvent::Started => {
                    if crate::commands::screen_capture::runtime::is_overlay_window_label(webview.label()) {
                        log::info!(
                            "screen capture overlay page load started generation={overlay_generation:?}"
                        );
                    }
                    runtime.window_page_load_started(
                        webview.label(),
                        overlay_generation,
                        &windows,
                    )
                }
                tauri::webview::PageLoadEvent::Finished => {
                    if crate::commands::screen_capture::runtime::is_overlay_window_label(webview.label()) {
                        log::info!(
                            "screen capture overlay page load finished generation={overlay_generation:?}"
                        );
                    }
                    runtime.overlay_page_load_finished(
                        webview.label(),
                        overlay_generation,
                        &windows,
                    )
                }
            };
            if let Err(error) = result {
                log::warn!("screen capture overlay page lifecycle cleanup failed: {error}");
            }
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                crate::commands::screen_capture::commands::on_window_close_requested(
                    window.app_handle(),
                    window.label(),
                );
            }
            // Remember the frame while the window is still alive so the
            // dock-icon reopen can put it back exactly where it was.
            #[cfg(target_os = "macos")]
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                crate::commands::window::remember_main_window_frame(
                    window.app_handle(),
                    window.label(),
                );
            }
            if let tauri::WindowEvent::Destroyed = event {
                crate::host::ble::stop(window.label(), None);
                crate::commands::native::views::page_changed(window.app_handle(), window.label(), false);
                crate::commands::screen_capture::commands::on_window_destroyed(
                    window.app_handle(),
                    window.label(),
                );
                #[cfg(target_os = "macos")]
                crate::commands::macos_dock::remove_window_device_name(window.label());
                // Any preview window dying (warm or visible) means we no
                // longer have a ready window. Rebuild so the next click is
                // fast. The user explicitly asked to let the close path
                // destroy the window — we don't intercept.
                crate::commands::media_preview_pool::on_window_destroyed(
                    &window.app_handle().clone(),
                    window.label(),
                );
                // Windows/Linux follow the platform convention that closing
                // the last visible window quits the process; without this the
                // hidden media-preview warm window keeps closed instances
                // alive holding the local-server ports (the Windows zombie
                // pile-up). macOS keeps the standard behavior instead: the
                // app stays in the dock and windows reopen via the dock
                // menu's "New Window" — closing a window never exits.
                #[cfg(any(target_os = "windows", target_os = "linux"))]
                {
                    let destroyed_label = window.label();
                    if crate::should_check_app_exit_after_destroy(destroyed_label) {
                        let app = window.app_handle();
                        let remaining = app
                            .webview_windows()
                            .into_iter()
                            .filter(|(label, _)| {
                                label != destroyed_label && crate::keeps_process_alive(label)
                            });
                        if !crate::any_window_visible(remaining.map(|(_, w)| w.is_visible().ok())) {
                            app.exit(0);
                        }
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            #[cfg(target_os = "macos")]
            crate::commands::native::usb::usb_list_devices,
            #[cfg(target_os = "macos")]
            crate::commands::native::usb::usb_connect,
            #[cfg(target_os = "macos")]
            crate::commands::native::usb::usb_disconnect,
            crate::host::ble::nearby_bluetooth_enable,
            crate::host::ble::nearby_bluetooth_stop,
            crate::host::ble::nearby_bluetooth_open_settings,
            crate::commands::discover::mdns_firewall_status,
            crate::commands::discover::fix_mdns_firewall,
            crate::commands::notification::send_macos_notification,
            #[cfg(target_os = "macos")]
            crate::commands::macos_menu::set_menu_locale,
            crate::commands::window::open_window,
            crate::commands::window::open_device_window,
            crate::commands::window::open_about_window,
            crate::commands::desktop_update::check_desktop_update,
            crate::commands::desktop_update::install_desktop_update,
            crate::commands::window::set_window_device_name,
            crate::commands::media_preview_pool::media_preview_init,
            crate::commands::media_preview_pool::media_preview_activate,
            crate::commands::reveal::reveal_file,
            crate::commands::reveal::save_file_as,
            crate::commands::reveal::save_blob_to_download_dir,
            crate::commands::reveal::copy_file_to_clipboard,
            crate::commands::screen_capture::commands::screen_capture_register_target,
            crate::commands::screen_capture::commands::screen_capture_unregister_target,
            crate::commands::screen_capture::commands::screen_capture_start,
            crate::commands::screen_capture::commands::screen_capture_ready,
            crate::commands::screen_capture::commands::screen_capture_pending_frame,
            crate::commands::screen_capture::commands::screen_capture_take_frame,
            crate::commands::screen_capture::commands::screen_capture_frame_presented,
            crate::commands::screen_capture::commands::screen_capture_overlay_work_area,
            crate::commands::screen_capture::commands::screen_capture_submit_result,
            crate::commands::screen_capture::commands::screen_capture_send_result,
            crate::commands::screen_capture::commands::screen_capture_take_result,
            crate::commands::screen_capture::commands::screen_capture_release_result,
            crate::commands::screen_capture::commands::screen_capture_ack_result,
            crate::commands::screen_capture::commands::screen_capture_save_result,
            crate::commands::screen_capture::commands::screen_capture_copy_result,
            crate::commands::screen_capture::commands::screen_capture_discard_result,
            crate::commands::screen_capture::commands::screen_capture_request_permission,
            crate::commands::screen_capture::commands::screen_capture_open_permission_settings,
            crate::commands::screen_capture::commands::screen_capture_shortcut_status,
            crate::commands::screen_capture::commands::screen_capture_set_shortcut,
            crate::commands::screen_capture::commands::screen_capture_report_client_error,
            crate::commands::screen_capture::commands::screen_capture_report_bootstrap_error,
            crate::commands::screen_capture::commands::screen_capture_invalidate_target,
            crate::commands::screen_capture::commands::screen_capture_fail,
            crate::commands::screen_capture::commands::screen_capture_cancel,
            crate::commands::screen_capture::commands::screen_capture_unavailable,
            crate::commands::native::graphql::native_view_scope,
            crate::commands::native::views::native_reload_ready,
            crate::commands::native::graphql::native_graphql,
            crate::commands::native::graphql::native_subscription_open,
            crate::commands::native::graphql::native_subscription_send,
            crate::commands::native::graphql::native_subscription_read,
            crate::commands::native::graphql::native_subscription_close,
            crate::commands::native::mirror::native_mirror_surface,
            crate::commands::native::sockets::native_socket_open,
            crate::commands::native::sockets::native_socket_read,
            crate::commands::native::sockets::native_socket_send,
            crate::commands::native::sockets::native_socket_close,
            crate::commands::native::input::native_input_status,
            crate::commands::native::input::native_cable_setup,
            crate::commands::native::input::native_camera_activate,
            crate::commands::native::input::native_input_start,
            crate::commands::native::input::native_input_stop,
            crate::commands::native::speaker::native_speaker_status,
            crate::commands::native::speaker::native_speaker_start,
            crate::commands::native::speaker::native_speaker_stop,
            crate::commands::native::management::native_password_configured,
            crate::commands::native::management::native_restart_http_server,
            crate::commands::native::management::native_lan_ipv4_addresses,
            crate::commands::native::management::native_confirm_web_login,
            crate::commands::native::management::native_web_login_requests,
            crate::commands::native::management::native_peer_notifications,
            crate::commands::native::callbacks::native_register_login_callbacks,
            crate::commands::native::callbacks::native_unregister_login_callbacks,
            crate::commands::native::callbacks::native_register_peer_notifications,
            crate::commands::native::callbacks::native_unregister_peer_notifications,
            crate::commands::native::callbacks::native_register_peer_clipboard,
            crate::commands::native::callbacks::native_unregister_peer_clipboard,
            crate::commands::native::callbacks::native_register_network_changes,
            crate::commands::native::callbacks::native_unregister_network_changes,
            crate::commands::native::callbacks::native_register_online_clients,
            crate::commands::native::callbacks::native_unregister_online_clients,
            crate::commands::native::callbacks::native_register_http_status,
            crate::commands::native::callbacks::native_unregister_http_status,
            crate::commands::native::management::native_device_identity,
            crate::commands::native::management::native_file_paths,
            crate::commands::native::management::native_pairing_code,
            crate::commands::native::management::native_logout_peer,
            crate::commands::native::management::native_dlna_receiver,
            crate::commands::native::management::native_export_app_backup,
            crate::commands::native::management::native_stage_app_restore,
            crate::commands::native::management::native_acquire_mdns_debug_session,
            crate::commands::native::management::native_release_mdns_debug_session,
            crate::commands::native::resources::native_resource_open,
            crate::commands::native::resources::native_resource_read,
            crate::commands::native::resources::native_resource_download,
            crate::commands::native::resources::native_resource_download_control,
            crate::commands::native::resources::native_resource_save_as,
            crate::commands::native::resources::native_file_preview,
            crate::commands::native::resources::native_resource_close,
            crate::commands::native::resources::native_resource_close_owner,
            crate::commands::native::uploads::native_upload_chunk_open,
            crate::commands::native::uploads::native_upload_chunk_write,
            crate::commands::native::uploads::native_upload_chunk_finish,
            crate::commands::native::uploads::native_upload_chunk_abort,
            crate::commands::native::uploads::native_upload_chunks_abort_owner,
        ])
        .build(context)
        .expect("error while building tauri application");
    app.run(crate::handle_run_event);
}

pub(crate) fn finish_startup(
    app: &tauri::AppHandle,
    core: Arc<ContentServer>,
    log_file: Option<std::path::PathBuf>,
) -> Result<(), Box<dyn std::error::Error>> {
    if let Some(path) = log_file {
        core.set_log_file(&path)?;
    }
    app.manage(core.clone());
    let prefs = core.shared_preferences()?;
    app.manage(prefs.clone());

    #[cfg(target_os = "macos")]
    crate::commands::macos_menu::setup(app)?;

    #[cfg(target_os = "linux")]
    match crate::commands::screen_capture::shortcut::current_linux_shortcut_backend() {
        crate::commands::screen_capture::shortcut::LinuxShortcutBackend::OrdinaryPlugin => {
            if let Err(error) =
                crate::commands::screen_capture::shortcut::register_ordinary_capture_shortcut(
                    app,
                )
            {
                log::warn!("screen capture shortcut registration failed: {error}");
            }
        }
        crate::commands::screen_capture::shortcut::LinuxShortcutBackend::WaylandPortalRequired => {
            let handle = app.clone();
            tauri::async_runtime::spawn(async move {
                match crate::commands::screen_capture::shortcut::register_wayland_portal_capture_shortcut(
                    handle.clone(),
                )
                .await
                {
                    Ok(guard) => {
                        if !handle.manage(guard) {
                            log::warn!("Wayland capture shortcut guard was already installed");
                        }
                    }
                    Err(error) => {
                        log::warn!("Wayland capture shortcut registration failed: {error}");
                    }
                }
            });
        }
    }

    #[cfg(not(target_os = "linux"))]
    if let Err(error) =
        crate::commands::screen_capture::shortcut::register_ordinary_capture_shortcut(app)
    {
        log::warn!("screen capture shortcut registration failed: {error}");
    }

    // Windows and macOS use per-capture ephemeral overlays created at
    // their final geometry, so there is nothing to prewarm.
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let runtime = app
            .state::<crate::commands::screen_capture::runtime::ScreenCaptureRuntime>();
        let windows = crate::commands::screen_capture::window::TauriCaptureWindowPort::new(
            app.clone(),
        );
        log::info!("screen capture overlay prewarm started");
        match runtime.ensure_overlay_native(&windows) {
            Ok(init) => log::info!(
                "screen capture overlay prewarm completed generation={}",
                init.overlay_generation
            ),
            Err(error) => {
                log::warn!("screen capture overlay prewarm failed: {error}");
            }
        }
    }

    #[cfg(all(debug_assertions, target_os = "macos"))]
    if crate::commands::screen_capture::selftest::armed() {
        crate::commands::screen_capture::selftest::schedule_trigger(app.clone());
    }

    let capabilities = crate::host::device::desktop_capabilities();
    let host_bridge = std::sync::Arc::new(crate::host::runtime::Runtime::new(
        core.clone(),
        app.clone(),
        capabilities,
    ));
    let host_task = tauri::async_runtime::block_on(async { host_bridge.start() })?;
    tauri::async_runtime::spawn(async move {
        match host_task.await {
            Ok(Ok(())) => {},
            Ok(Err(error)) => log::error!("host bridge stopped: {error}"),
            Err(error) => log::error!("host bridge task failed: {error}"),
        }
    });

    if let Err(error) = tauri::async_runtime::block_on(async {
        core.start_configured_public().await
    }) {
        panic!("start the public listener failed: {error}");
    }
    {
        let id = std::env::var("PLAINAPP_USB_DEVICE").ok()
            .map(|value| value.parse::<u64>()).transpose()?;
        let sessions = app.state::<crate::commands::native::usb::UsbSessions>();
        crate::commands::native::usb::watch_devices(sessions.inner().clone(), core, id);
    }

    Ok(())
}

pub(crate) fn open_main_window(app: &tauri::AppHandle) -> tauri::Result<()> {
    let main = app.config().app.windows.iter().find(|window| window.label == "main")
        .ok_or_else(|| std::io::Error::other("Missing main window configuration"))?;
    crate::internet_links::configure(tauri::WebviewWindowBuilder::from_config(app, main)?, app).build()?;
    Ok(())
}

pub(crate) fn open_desktop_core(data: &Path, cache: &Path) -> Result<ContentServer, String> {
    let _directory = DataDirectory::open(data, cache)?;
    let paths = DataPaths::new(data);
    let exists = |path: std::path::PathBuf| path.try_exists().map_err(|error| error.to_string());
    if !exists(paths.prefs())? && !exists(paths.database())? && !exists(paths.tls_identity())? {
        Prefs::load(&paths.prefs())
            .and_then(|prefs| prefs.set(API_PERMISSIONS, AccessFeature::FILE_FEATURES))
            .map_err(|error| error.to_string())?;
    }
    let mut config = plain_rs::infrastructure::platform::startup::config();
    config.cache_dir = Some(cache.to_string_lossy().into_owned());
    config.starter_data = Some(StarterData::welcome_only());
    let prefs = Arc::new(Prefs::load(&paths.prefs()).map_err(|error| error.to_string())?);
    ContentServer::start_core_with_config(data, &plain_libs::crypto::gen_token(), prefs, config)
}

#[cfg(test)]
#[path = "../tests/unit/remote_access_defaults.rs"]
mod remote_access_defaults_tests;

fn native_views_plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    let builder = tauri::plugin::Builder::<R, ()>::new("native-views");
    #[cfg(debug_assertions)]
    let builder = builder.js_init_script("window.__PLAIN_LOG__ = true;");
    builder
        .on_navigation(|webview, url| {
            if webview.url().is_ok_and(|current| current == *url)
                && webview.state::<crate::commands::native::views::NativeViews>().defer_reload(webview.label())
            {
                if let Err(error) = webview.eval("window.dispatchEvent(new Event('native-reload'))") {
                    log::error!("Native reload dispatch failed: {error}");
                }
                return false;
            }
            crate::commands::native::views::page_changed(webview.app_handle(), webview.label(), true);
            true
        })
        .build()
}

#[cfg(test)]
#[path = "../tests/unit/bootstrap.rs"]
mod tests;
