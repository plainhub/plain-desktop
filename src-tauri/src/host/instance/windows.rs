use std::{
    cell::OnceCell,
    os::windows::io::{FromRawHandle, OwnedHandle},
};
use tauri::Manager;
use windows::{
    Win32::{
        Foundation::{ERROR_ALREADY_EXISTS, GetLastError, HWND, LPARAM, LRESULT, WPARAM},
        System::{DataExchange::COPYDATASTRUCT, LibraryLoader::GetModuleHandleW},
        UI::WindowsAndMessaging::*,
    },
    core::{HSTRING, PCWSTR},
};

thread_local! {
    static APP: OnceCell<tauri::AppHandle> = const { OnceCell::new() };
}

#[link(name = "kernel32")]
unsafe extern "system" {
    fn CreateMutexW(
        attributes: *const std::ffi::c_void,
        owner: i32,
        name: PCWSTR,
    ) -> *mut std::ffi::c_void;
}

unsafe extern "system" fn receive(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    if msg == WM_COPYDATA {
        APP.with(|app| {
            if let Some(app) = app.get() {
                super::focus(app);
            }
        });
        return LRESULT(1);
    }
    unsafe { DefWindowProcW(hwnd, msg, w, l) }
}

pub(super) fn register(
    app: &tauri::AppHandle,
    id: &str,
) -> Result<bool, Box<dyn std::error::Error>> {
    let class = HSTRING::from(format!("{id}-sic"));
    let title = HSTRING::from(format!("{id}-siw"));
    let name = HSTRING::from(format!("{id}-sim"));
    unsafe {
        let raw = CreateMutexW(std::ptr::null(), 0, PCWSTR(name.as_ptr()));
        if raw.is_null() {
            return Err(std::io::Error::last_os_error().into());
        }
        let exists = GetLastError() == ERROR_ALREADY_EXISTS;
        let lock = OwnedHandle::from_raw_handle(raw);
        if exists {
            let window = FindWindowW(&class, &title)?;
            let mut pid = 0;
            GetWindowThreadProcessId(window, Some(&mut pid));
            if pid != 0 {
                let _ = AllowSetForegroundWindow(pid);
            }
            // Retain the launch message understood by installed versions.
            let mut empty = [0u8];
            let data = COPYDATASTRUCT {
                dwData: 1542,
                cbData: 1,
                lpData: empty.as_mut_ptr().cast(),
            };
            let sent = SendMessageTimeoutW(
                window,
                WM_COPYDATA,
                WPARAM(0),
                LPARAM(std::ptr::from_ref(&data) as isize),
                SMTO_ABORTIFHUNG,
                5000,
                None,
            );
            if sent.0 == 0 {
                return Err(std::io::Error::last_os_error().into());
            }
            return Ok(false);
        }
        let module = GetModuleHandleW(None)?.into();
        let definition = WNDCLASSW {
            lpfnWndProc: Some(receive),
            hInstance: module,
            lpszClassName: PCWSTR(class.as_ptr()),
            ..Default::default()
        };
        if RegisterClassW(&definition) == 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        APP.with(|slot| slot.set(app.clone()))
            .map_err(|_| "Instance already registered")?;
        CreateWindowExW(
            WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            &class,
            &title,
            WS_POPUP,
            0,
            0,
            0,
            0,
            None,
            None,
            Some(module),
            None,
        )?;
        app.manage(lock);
    }
    Ok(true)
}
