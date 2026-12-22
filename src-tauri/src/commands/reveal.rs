use std::path::{Path, PathBuf};

use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

fn existing_file(path: &str) -> Result<PathBuf, String> {
    plain_libs::filesystem::export::existing_file(Path::new(path))
        .map_err(|error| error.to_string())
}

fn display_name(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "file".to_string())
}

#[tauri::command]
pub fn reveal_file(path: String) -> Result<(), String> {
    let path = existing_file(&path)?;
    tauri_plugin_opener::reveal_item_in_dir(path).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn save_file_as(
    app: AppHandle,
    path: String,
    name: Option<String>,
) -> Result<(), String> {
    let src = existing_file(&path)?;
    let default_name = name
        .map(|n| n.trim().to_string())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| display_name(&src));
    let Some(dest) = select_save_path(&app, &default_name)? else { return Ok(()) };
    copy_to_selected_path(src, dest).await
}

pub(crate) fn select_save_path(app: &AppHandle, name: &str) -> Result<Option<PathBuf>, String> {
    app.dialog()
        .file()
        .set_file_name(name)
        .blocking_save_file()
        .map(|target| target.into_path().map_err(|error| error.to_string()))
        .transpose()
}

pub(crate) async fn copy_to_selected_path(src: PathBuf, dest: PathBuf) -> Result<(), String> {
    tokio::task::spawn_blocking(move || plain_libs::filesystem::export::copy_file(&src, &dest))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn copy_file_to_clipboard(
    window: tauri::WebviewWindow,
    path: String,
) -> Result<(), String> {
    let path = existing_file(&path)?;
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let native_window = window.clone();
    window
        .run_on_main_thread(move || {
            let _ = sender.send(write_file_clipboard(&path, &native_window));
        })
        .map_err(|error| error.to_string())?;
    receiver.await.map_err(|error| error.to_string())?
}

/// Finder-style file copy: write the file URL as `NSPasteboardTypeFileURL`.
#[cfg(target_os = "macos")]
fn write_file_clipboard(path: &Path, _window: &tauri::WebviewWindow) -> Result<(), String> {
    use objc2_app_kit::{NSPasteboard, NSPasteboardTypeFileURL};
    use objc2_foundation::{NSData, NSString, NSURL};

    let ns_path = NSString::from_str(&path.to_string_lossy());
    let absolute = NSURL::fileURLWithPath(&ns_path)
        .absoluteString()
        .ok_or_else(|| format!("Invalid file URL: {}", path.display()))?;
    let data = NSData::from_vec(absolute.to_string().into_bytes());
    let pasteboard = NSPasteboard::generalPasteboard();
    pasteboard.clearContents();
    if !pasteboard.setData_forType(Some(&data), unsafe { NSPasteboardTypeFileURL }) {
        return Err(format!(
            "Failed to write file URL to clipboard: {}",
            path.display()
        ));
    }
    Ok(())
}

#[cfg(target_os = "linux")]
fn write_file_clipboard(path: &Path, _window: &tauri::WebviewWindow) -> Result<(), String> {
    use gtk::gio::prelude::FileExt;

    let display = gtk::gdk::Display::default().ok_or("Desktop display is unavailable")?;
    let clipboard = gtk::Clipboard::default(&display).ok_or("Desktop clipboard is unavailable")?;
    let uri = gtk::gio::File::for_path(path).uri();
    let targets = [
        gtk::TargetEntry::new("text/uri-list", gtk::TargetFlags::empty(), 0),
        gtk::TargetEntry::new("x-special/gnome-copied-files", gtk::TargetFlags::empty(), 1),
        gtk::TargetEntry::new(
            "application/x-kde-cutselection",
            gtk::TargetFlags::empty(),
            2,
        ),
    ];
    if !clipboard.set_with_data(&targets, move |_, selection, format| {
        let data = match format {
            1 => format!("copy\n{uri}"),
            2 => "0".to_string(),
            _ => format!("{uri}\r\n"),
        };
        selection.set(&selection.target(), 8, data.as_bytes());
    }) {
        return Err("Failed to write files to the desktop clipboard".to_string());
    }
    Ok(())
}

#[cfg(target_os = "windows")]
use crate::host::clipboard::write_file as write_file_clipboard;


fn percent_decode_utf8(input: &str) -> Result<String, String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return Err("Invalid percent-encoding".to_string());
            }
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3])
                .map_err(|_| "Invalid percent-encoding".to_string())?;
            let value = u8::from_str_radix(hex, 16)
                .map_err(|_| "Invalid percent-encoding".to_string())?;
            out.push(value);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "Invalid UTF-8 filename".to_string())
}

fn validate_download_filename(name: &str) -> Result<&str, String> {
    if name.is_empty()
        || name == "."
        || name == ".."
        || name.contains('\0')
        || name.contains('/')
        || name.contains('\\')
    {
        return Err("Expected a safe filename".to_string());
    }
    let mut components = Path::new(name).components();
    match (components.next(), components.next()) {
        (Some(std::path::Component::Normal(_)), None) => Ok(name),
        _ => Err("Expected a safe filename".to_string()),
    }
}

fn write_new_file_in_dir(dir: &Path, name: &str, data: &[u8]) -> Result<PathBuf, String> {
    use std::io::Write;
    let name = validate_download_filename(name)?;
    std::fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    let canonical_dir = std::fs::canonicalize(dir).map_err(|error| error.to_string())?;
    let dest = plain_libs::utils::unique_path::unique_sibling(&canonical_dir.join(name))
        .map_err(|error| error.to_string())?;
    if dest.parent() != Some(canonical_dir.as_path()) {
        return Err("Destination escapes download directory".to_string());
    }
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&dest)
        .map_err(|error| error.to_string())?;
    file.write_all(data).map_err(|error| error.to_string())?;
    Ok(dest)
}

fn configured_download_dir(app: &AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    let prefs = app.state::<std::sync::Arc<crate::prefs::Prefs>>();
    let saved: Vec<String> = prefs.get_or("desktop_download_dirs", Vec::new());
    if let Some(dir) = saved.into_iter().find(|entry| !entry.trim().is_empty()) {
        return Ok(PathBuf::from(dir));
    }
    app.path()
        .download_dir()
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn save_blob_to_download_dir(
    app: AppHandle,
    request: tauri::ipc::Request<'_>,
) -> Result<String, String> {
    let raw_name = request
        .headers()
        .get("x-file-name")
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| "Missing filename header".to_string())?;
    let name = percent_decode_utf8(raw_name)?;
    let _ = validate_download_filename(&name)?;
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes.clone(),
        tauri::ipc::InvokeBody::Json(_) => {
            return Err("Expected raw binary payload".to_string());
        }
    };
    let dir = configured_download_dir(&app)?;
    let saved = tokio::task::spawn_blocking(move || write_new_file_in_dir(&dir, &name, &bytes))
        .await
        .map_err(|error| error.to_string())??;
    Ok(saved.to_string_lossy().to_string())
}

#[cfg(test)]
#[path = "../../tests/unit/commands/reveal.rs"]
mod tests;
