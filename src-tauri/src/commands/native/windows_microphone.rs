use std::path::{Path, PathBuf};

const DLL: &str = "PlainAppInput.dll";

fn prepare(
    expected: &Path,
    machine: Option<&Path>,
    user: Option<&Path>,
    remove_user: impl FnOnce() -> bool,
    effective: impl FnOnce() -> Option<PathBuf>,
) -> bool {
    if machine != Some(expected) {
        return false;
    }
    if let Some(user) = user {
        let is_plainapp_dll = user
            .file_name()
            .is_some_and(|name| name.eq_ignore_ascii_case(DLL));
        if !is_plainapp_dll || !remove_user() {
            return false;
        }
    }
    effective().as_deref() == Some(expected)
}

#[cfg(test)]
#[path = "../../../tests/unit/commands/native/windows_microphone.rs"]
mod tests;

#[cfg(windows)]
pub(crate) fn installed() -> bool {
    std::env::current_exe().is_ok_and(|exe| registry::prepare_dll(&exe.with_file_name(DLL)))
}

#[cfg(windows)]
mod registry {
    use super::*;
    use std::{ffi::OsString, io, os::windows::ffi::OsStringExt};

    const CLSID_KEY: &str = r"CLSID\{30C5408B-0462-4AEF-9400-0EB7DB91B092}";
    const CLASSES: i32 = 0x8000_0000u32 as i32;
    const USER: i32 = 0x8000_0001u32 as i32;
    const MACHINE: i32 = 0x8000_0002u32 as i32;
    const NOT_FOUND: i32 = 2;
    const PATH_NOT_FOUND: i32 = 3;
    const LEGACY_FILTER: &str = r"Software\Classes\CLSID\{33D9A762-90C8-11D0-BD43-00A0C911CE86}\Instance\{30C5408B-0462-4AEF-9400-0EB7DB91B092}";
    const REG_SZ_64: u32 = 0x0001_0002;

    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn RegGetValueW(
            key: isize,
            subkey: *const u16,
            name: *const u16,
            flags: u32,
            kind: *mut u32,
            data: *mut u16,
            size: *mut u32,
        ) -> i32;
        fn RegDeleteTreeW(key: isize, subkey: *const u16) -> i32;
    }

    fn class_key(hive: i32) -> String {
        if hive == CLASSES {
            CLSID_KEY.into()
        } else {
            format!(r"Software\Classes\{CLSID_KEY}")
        }
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain([0]).collect()
    }

    fn registered(hive: i32) -> io::Result<Option<PathBuf>> {
        let key = wide(&format!(r"{}\InprocServer32", class_key(hive)));
        let mut data = vec![0; 32768];
        let mut size = (data.len() * 2) as u32;
        let status = unsafe {
            RegGetValueW(
                hive as isize,
                key.as_ptr(),
                std::ptr::null(),
                REG_SZ_64,
                std::ptr::null_mut(),
                data.as_mut_ptr(),
                &mut size,
            )
        };
        match status {
            NOT_FOUND | PATH_NOT_FOUND => Ok(None),
            0 => {
                let len = size as usize / 2;
                let value = data
                    .get(..len.saturating_sub(1))
                    .filter(|s| !s.contains(&0))
                    .ok_or(io::ErrorKind::InvalidData)?;
                Ok(Some(PathBuf::from(OsString::from_wide(value))))
            }
            error => Err(io::Error::from_raw_os_error(error)),
        }
    }

    fn remove_user() -> bool {
        [LEGACY_FILTER, &class_key(USER)].into_iter().all(|key| {
            matches!(
                unsafe { RegDeleteTreeW(USER as isize, wide(key).as_ptr()) },
                0 | NOT_FOUND | PATH_NOT_FOUND
            )
        })
    }

    pub(super) fn prepare_dll(path: &Path) -> bool {
        let (Ok(expected), Ok(Some(machine)), Ok(user)) =
            (path.canonicalize(), registered(MACHINE), registered(USER))
        else {
            return false;
        };
        if !expected.is_file() || user.as_ref().is_some_and(|path| !path.is_absolute()) {
            return false;
        }
        prepare(
            &expected,
            machine.canonicalize().ok().as_deref(),
            user.as_deref(),
            remove_user,
            || registered(CLASSES).ok().flatten()?.canonicalize().ok(),
        )
    }
}
