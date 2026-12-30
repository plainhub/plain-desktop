use std::{
    ffi::{OsStr, OsString},
    os::windows::ffi::{OsStrExt, OsStringExt},
    path::{Path, PathBuf},
};

use tauri::utils::{config::BundleType, platform::bundle_type};
use windows::{
    Win32::{
        System::SystemInformation::GetSystemDirectoryW,
        UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOW},
    },
    core::{PCWSTR, w},
};

pub(super) fn install(path: &Path, app: &tauri::AppHandle) -> Result<(), String> {
    if !path.is_absolute()
        || !path
            .symlink_metadata()
            .is_ok_and(|metadata| metadata.is_file())
    {
        return Err("Verified Windows installer is missing".into());
    }
    let (program, parameters) = match (bundle_type(), path.extension().and_then(OsStr::to_str)) {
        (Some(BundleType::Nsis), Some("exe")) => (path.to_owned(), OsString::from("/P /UPDATE /R")),
        (Some(BundleType::Msi), Some("msi")) => {
            let mut parameters = OsString::from("/i \"");
            parameters.push(path);
            parameters.push("\" /passive /promptrestart AUTOLAUNCHAPP=True");
            (msiexec()?, parameters)
        }
        _ => return Err("The installer does not match this Windows installation".into()),
    };

    let program = wide(program.as_os_str())?;
    let parameters = wide(&parameters)?;
    // Use the same installer-owned update and relaunch controls as Tauri's updater.
    let status = unsafe {
        ShellExecuteW(
            None,
            w!("open"),
            PCWSTR(program.as_ptr()),
            PCWSTR(parameters.as_ptr()),
            None,
            SW_SHOW,
        )
    }
    .0 as isize;
    if status <= 32 {
        return Err(format!(
            "Windows could not start the installer (error {status})"
        ));
    }

    // The staged installer must outlive this process. It restarts the newly installed app.
    app.exit(0);
    Ok(())
}

fn msiexec() -> Result<PathBuf, String> {
    let mut directory = [0; 260];
    let length = unsafe { GetSystemDirectoryW(Some(&mut directory)) };
    let length = length as usize;
    if length == 0 || length >= directory.len() {
        return Err("Windows system directory could not be located".into());
    }
    let directory = PathBuf::from(OsString::from_wide(&directory[..length]));
    if !directory.is_absolute() {
        return Err("Windows system directory is not absolute".into());
    }
    Ok(directory.join("msiexec.exe"))
}

fn wide(text: &OsStr) -> Result<Vec<u16>, String> {
    let mut result = text.encode_wide().collect::<Vec<_>>();
    if result.contains(&0) {
        return Err("Invalid Windows installer path or parameters".into());
    }
    result.push(0);
    Ok(result)
}

#[cfg(test)]
#[path = "../../../tests/unit/commands/desktop_update/windows.rs"]
mod tests;
