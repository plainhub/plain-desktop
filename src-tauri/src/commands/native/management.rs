use plain_server::server::ContentServer;
use plain_server::native::management::HttpServerState;
use std::sync::Arc;

#[tauri::command]
pub async fn native_lan_ipv4_addresses(
    core: tauri::State<'_, Arc<ContentServer>>,
) -> Result<Vec<String>, String> {
    core.native_management()?.lan_ipv4_addresses().await
}

#[tauri::command]
pub async fn native_confirm_web_login(
    core: tauri::State<'_, Arc<ContentServer>>,
    request_id: String,
    allowed: bool,
) -> Result<bool, String> {
    core.native_management()?
        .confirm_web_login(request_id, allowed)
        .await
}

#[tauri::command]
pub fn native_web_login_requests(
    core: tauri::State<'_, Arc<ContentServer>>,
    after: Option<String>,
) -> Result<plain_server::native::management::NativeWebLoginRequests, String> {
    core.native_management()?.web_login_requests(after)
}

#[tauri::command]
pub fn native_peer_notifications(
    core: tauri::State<'_, Arc<ContentServer>>,
) -> Result<plain_libs::serde_json::Value, String> {
    core.native_management()?.peer_notifications()
}

#[tauri::command]
pub fn native_password_configured(core: tauri::State<'_, Arc<ContentServer>>) -> Result<bool, String> {
    core.native_management()?.password_configured()
}

#[tauri::command]
pub async fn native_restart_http_server(
    core: tauri::State<'_, Arc<ContentServer>>,
    http_port: Option<u16>,
    https_port: Option<u16>,
) -> Result<HttpServerState, String> {
    let management = core.native_management()?;
    tokio::time::timeout(
        std::time::Duration::from_secs(30),
        management.restart_http_server(http_port, https_port),
    )
    .await
    .map_err(|_| "connection_timeout".to_owned())?
}

#[tauri::command]
pub fn native_device_identity(
    core: tauri::State<'_, Arc<ContentServer>>,
) -> Result<plain_libs::serde_json::Value, String> {
    let preferences = core.native_management()?.get_prefs(&["client_id".into(), "signature_public_key".into()])?;
    Ok(plain_libs::serde_json::json!({
        "clientId": preferences["client_id"],
        "signaturePublicKey": preferences["signature_public_key"],
    }))
}

#[tauri::command]
pub fn native_file_paths(
    core: tauri::State<'_, Arc<ContentServer>>,
    paths: Vec<String>,
) -> Result<Vec<Option<String>>, String> {
    core.native_management()?.file_paths(paths)
}

#[tauri::command]
pub async fn native_pairing_code(
    core: tauri::State<'_, Arc<ContentServer>>,
) -> Result<plain_libs::serde_json::Value, String> {
    core.native_management()?.pairing_code().await
}

#[tauri::command]
pub async fn native_logout_peer(
    core: tauri::State<'_, Arc<ContentServer>>,
    id: String,
) -> Result<bool, String> {
    core.native_management()?.logout_peer(id).await
}

#[tauri::command]
pub async fn native_dlna_receiver(
    core: tauri::State<'_, Arc<ContentServer>>,
) -> Result<plain_libs::serde_json::Value, String> {
    core.native_management()?.dlna_receiver().await
}

#[tauri::command]
pub async fn native_acquire_mdns_debug_session(
    core: tauri::State<'_, Arc<ContentServer>>,
    token: String,
) -> Result<plain_libs::serde_json::Value, String> {
    core.native_management()?
        .acquire_mdns_debug_session(token)
        .await
}

#[tauri::command]
pub async fn native_release_mdns_debug_session(
    core: tauri::State<'_, Arc<ContentServer>>,
    token: String,
) -> Result<plain_libs::serde_json::Value, String> {
    core.native_management()?
        .release_mdns_debug_session(token)
        .await
}

#[tauri::command]
pub async fn native_export_app_backup(
    app: tauri::AppHandle,
    core: tauri::State<'_, Arc<ContentServer>>,
    name: String,
) -> Result<(), String> {
    use crate::commands::reveal::{copy_to_selected_path, select_save_path};
    static EXPORT: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _guard = EXPORT.lock().await;
    let Some(dest) = select_save_path(&app, &name)? else {
        return Ok(());
    };
    let runtime = core.runtime();
    validate_backup_destination(&dest, &runtime.directory, runtime.cache.root())?;
    let _cache = runtime.cache_changes.read().await;
    let source = std::path::PathBuf::from(core.native_management()?.export_app_backup().await?);
    let result = copy_to_selected_path(source.clone(), dest).await;
    let cleanup = tokio::fs::remove_file(source).await;
    result?;
    cleanup.map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn native_stage_app_restore(
    core: tauri::State<'_, Arc<ContentServer>>,
    path: String,
) -> Result<bool, String> {
    core.native_management()?.stage_app_restore(path).await
}

fn validate_backup_destination(
    path: &std::path::Path,
    data: &std::path::Path,
    cache: &std::path::Path,
) -> Result<(), String> {
    let parent = path.parent().ok_or("Backup requires a destination folder")?;
    let resolve = |path: &std::path::Path| path.canonicalize().map_err(|error| error.to_string());
    let parent = resolve(parent)?;
    let data = resolve(data)?;
    let cache = resolve(cache)?;
    let protected = |path: &std::path::Path| path.starts_with(&data) || path.starts_with(&cache);
    if protected(&parent) || path.canonicalize().is_ok_and(|path| protected(&path)) {
        return Err("Save backups outside PlainApp’s data and cache folders".into());
    }
    Ok(())
}

#[cfg(test)]
#[path = "../../../tests/unit/commands/native/management.rs"]
mod tests;
