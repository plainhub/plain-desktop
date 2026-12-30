use serde::Deserialize;
use std::path::PathBuf;
use tauri::{Manager, ipc::CommandScope};

pub fn init() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("opener")
        .js_init_script(include_str!("opener.js"))
        .invoke_handler(tauri::generate_handler![
            open_url,
            open_path,
            reveal_item_in_dir
        ])
        .build()
}

#[derive(Debug, Deserialize)]
struct UrlScope {
    url: String,
}

fn allowed_url<'a>(url: &str, mut settings: impl Iterator<Item = &'a str>) -> bool {
    !url.chars().any(char::is_control)
        && (["http://", "https://", "mailto:", "tel:"]
            .iter()
            .any(|prefix| url.starts_with(prefix))
            || settings.any(|pattern| pattern.replace("[?]", "?") == url))
}

#[tauri::command]
async fn open_url(url: String, scope: CommandScope<UrlScope>) -> Result<(), String> {
    if !allowed_url(&url, scope.allows().iter().map(|entry| entry.url.as_str())) {
        return Err("URL not allowed".into());
    }
    launch(&url)
}

#[derive(Debug, Deserialize)]
struct PathScope {
    path: String,
}

#[tauri::command]
async fn open_path(
    app: tauri::AppHandle,
    path: PathBuf,
    scope: CommandScope<PathScope>,
) -> Result<(), String> {
    for entry in scope.allows() {
        let package = app.path().parse(&entry.path).map_err(|e| e.to_string())?;
        if package == path {
            let url = tauri::Url::from_file_path(package).map_err(|_| "Invalid package path")?;
            return launch(url.as_str());
        }
    }
    Err("Package path not allowed".into())
}

#[tauri::command]
pub async fn reveal_item_in_dir(paths: Vec<PathBuf>) -> Result<(), String> {
    if paths.is_empty()
        || paths
            .iter()
            .any(|p| !p.is_absolute() || p.as_os_str().as_encoded_bytes().contains(&0))
    {
        return Err("Invalid file path".into());
    }
    reveal(paths).await
}

#[cfg(target_os = "linux")]
pub fn launch(url: &str) -> Result<(), String> {
    use gtk::gio;
    gio::AppInfo::launch_default_for_uri(url, gio::AppLaunchContext::NONE)
        .map_err(|e| e.to_string())
}

#[cfg(target_os = "linux")]
async fn reveal(paths: Vec<PathBuf>) -> Result<(), String> {
    use crate::host::dbus;
    dbus::on_main(move || dbus::reveal(paths)).await?
}

#[cfg(target_os = "macos")]
pub fn launch(url: &str) -> Result<(), String> {
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{NSString, NSURL};
    let url = NSURL::URLWithString(&NSString::from_str(url)).ok_or("Invalid URL")?;
    if NSWorkspace::sharedWorkspace().openURL(&url) {
        Ok(())
    } else {
        Err("Could not open URL".into())
    }
}

#[cfg(target_os = "macos")]
async fn reveal(paths: Vec<PathBuf>) -> Result<(), String> {
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{NSArray, NSString, NSURL};
    let urls = paths
        .iter()
        .map(|p| NSURL::fileURLWithPath(&NSString::from_str(&p.to_string_lossy())))
        .collect::<Vec<_>>();
    NSWorkspace::sharedWorkspace()
        .activateFileViewerSelectingURLs(&NSArray::from_retained_slice(&urls));
    Ok(())
}

#[cfg(target_os = "windows")]
pub fn launch(url: &str) -> Result<(), String> {
    use windows::{
        Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOW},
        core::{HSTRING, w},
    };
    let result =
        unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(url), None, None, SW_SHOW) };
    if result.0 as isize <= 32 {
        return Err(format!(
            "Windows could not open URL ({})",
            result.0 as isize
        ));
    }
    Ok(())
}

#[cfg(target_os = "windows")]
async fn reveal(paths: Vec<PathBuf>) -> Result<(), String> {
    use windows::{
        Win32::UI::Shell::{ILCreateFromPathW, ILFree, SHOpenFolderAndSelectItems},
        core::HSTRING,
    };
    for path in paths {
        let path = HSTRING::from(path.as_path());
        unsafe {
            let item = ILCreateFromPathW(&path);
            if item.is_null() {
                return Err("Could not locate file in Explorer".into());
            }
            let result = SHOpenFolderAndSelectItems(item, None, 0);
            ILFree(Some(item));
            result.map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

#[cfg(test)]
#[path = "../../tests/unit/commands/opener.rs"]
mod tests;
