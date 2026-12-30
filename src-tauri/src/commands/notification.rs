use serde::Deserialize;

#[derive(Deserialize, Debug)]
struct Options {
    title: String,
    body: Option<String>,
    #[cfg(target_os = "linux")]
    icon: Option<String>,
}

pub fn init() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("notification")
        .js_init_script(include_str!("notification.js"))
        .invoke_handler(tauri::generate_handler![
            notify,
            is_permission_granted,
            request_permission
        ])
        .build()
}

#[cfg(target_os = "macos")]
use crate::host::macos_notification as macos;

#[tauri::command]
async fn is_permission_granted() -> Result<Option<bool>, String> {
    #[cfg(target_os = "macos")]
    return macos::permission(false).await;
    #[cfg(not(target_os = "macos"))]
    Ok(Some(true))
}

#[tauri::command]
async fn request_permission() -> Result<&'static str, String> {
    #[cfg(target_os = "macos")]
    if macos::permission(true).await? != Some(true) {
        return Ok("denied");
    }
    Ok("granted")
}

#[tauri::command]
async fn notify(_app: tauri::AppHandle, options: Options) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        use crate::host::dbus;
        let name = _app.package_info().name.clone();
        dbus::on_main(move || async move {
            dbus::notify(
                &name,
                &options.title,
                options.body.as_deref().unwrap_or_default(),
                options.icon.as_deref(),
            )
            .await
        })
        .await?
    }
    #[cfg(target_os = "windows")]
    {
        toast(&_app.config().identifier, options).map_err(|error| error.to_string())
    }
    #[cfg(target_os = "macos")]
    macos::send(&options.title, options.body.as_deref().unwrap_or_default()).await
}

#[cfg(target_os = "windows")]
fn toast_document(
    options: &Options,
) -> windows::core::Result<windows::Data::Xml::Dom::XmlDocument> {
    use windows::{
        UI::Notifications::{ToastNotificationManager, ToastTemplateType},
        core::HSTRING,
    };
    let document = ToastNotificationManager::GetTemplateContent(ToastTemplateType::ToastText02)?;
    let text = document.GetElementsByTagName(&HSTRING::from("text"))?;
    let values = [
        options.title.as_str(),
        options.body.as_deref().unwrap_or_default(),
    ];
    for (index, value) in values.into_iter().enumerate() {
        let node = document.CreateTextNode(&HSTRING::from(value))?;
        text.Item(index as u32)?.AppendChild(&node)?;
    }
    Ok(document)
}

#[cfg(target_os = "windows")]
fn toast(identifier: &str, options: Options) -> windows::core::Result<()> {
    use windows::{
        UI::Notifications::{ToastNotification, ToastNotificationManager},
        core::HSTRING,
    };
    let document = toast_document(&options)?;
    let dev = std::env::current_exe().is_ok_and(|exe| {
        exe.parent()
            .is_some_and(|p| p.ends_with("target/debug") || p.ends_with("target/release"))
    });
    let id = if dev {
        // Uninstalled builds use the same registered application ID as before.
        r"{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe"
    } else {
        identifier
    };
    ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(id))?
        .Show(&ToastNotification::CreateToastNotification(&document)?)
}

#[cfg(test)]
#[path = "../../tests/unit/commands/notification.rs"]
mod tests;
