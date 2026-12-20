// DriverVer in the signed vbMmeCable64_win10.inf (Pack46).
const BUNDLED: [u16; 4] = [3, 5, 2, 0];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Action {
    Install,
    Update,
    Current,
    Unknown,
}

fn decide(version: Option<&str>, endpoints: bool) -> Action {
    let Some(version) = version else {
        return if endpoints {
            Action::Unknown
        } else {
            Action::Install
        };
    };
    let mut parts = version.split('.');
    let mut numbers = [0; 4];
    for n in &mut numbers {
        let Some(value) = parts.next().and_then(|p| p.parse::<u16>().ok()) else {
            return Action::Unknown;
        };
        *n = value;
    }
    if parts.next().is_some() {
        Action::Unknown
    } else if numbers < BUNDLED {
        Action::Update
    } else if endpoints {
        Action::Current
    } else {
        // A registered driver without both endpoints may still need a reboot.
        Action::Unknown
    }
}

pub(super) fn verified(
    exit_ok: bool,
    mut inspect: impl FnMut() -> Action,
    mut wait: impl FnMut(),
) -> bool {
    if !exit_ok {
        return false;
    }
    for attempt in 0..=20 {
        if attempt != 0 {
            wait();
        }
        if inspect() == Action::Current {
            return true;
        }
    }
    false
}

#[cfg(target_os = "windows")]
pub(super) fn inspect(endpoints: bool) -> Action {
    use windows::{
        Win32::Devices::{DeviceAndDriverInstallation::*, Properties::*},
        core::{PCWSTR, w},
    };
    let mut ids = [0u16; 1024];
    let mut node = 0;
    let mut kind = DEVPROPTYPE::default();
    let mut value = [0u16; 32];
    let mut bytes = std::mem::size_of_val(&value) as u32;
    unsafe {
        let result = CM_Get_Device_ID_ListW(
            w!("VBAudioVACMME"),
            &mut ids,
            CM_GETIDLIST_FILTER_SERVICE | CM_GETIDLIST_FILTER_PRESENT,
        );
        if result == CR_NO_SUCH_VALUE || result == CR_NO_SUCH_REGISTRY_KEY {
            return decide(None, endpoints);
        }
        if result != CR_SUCCESS {
            return Action::Unknown;
        }
        if ids[0] == 0 {
            return decide(None, endpoints);
        }
        // Never pick an arbitrary version if several devices share a service.
        if ids.split(|&x| x == 0).nth(1).is_none_or(|s| !s.is_empty())
            || CM_Locate_DevNodeW(&mut node, PCWSTR(ids.as_ptr()), CM_LOCATE_DEVNODE_NORMAL)
                != CR_SUCCESS
            || CM_Get_DevNode_PropertyW(
                node,
                &DEVPKEY_Device_DriverVersion,
                &mut kind,
                Some(value.as_mut_ptr().cast()),
                &mut bytes,
                0,
            ) != CR_SUCCESS
            || kind != DEVPROP_TYPE_STRING
        {
            return Action::Unknown;
        }
    }
    let end = value.iter().position(|&x| x == 0).unwrap_or(value.len());
    decide(Some(&String::from_utf16_lossy(&value[..end])), endpoints)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn install_only_when_absent() {
        assert_eq!(decide(None, false), Action::Install);
        assert_eq!(decide(None, true), Action::Unknown);
    }
    #[test]
    fn missing_or_malformed_version_never_confirms_setup() {
        for version in ["", "3.5", "3.x.2.0", "3.5.2.0.1", "65536.0.0.0"] {
            assert_eq!(decide(Some(version), true), Action::Unknown);
        }
    }
    #[test]
    fn old_or_unchanged_driver_still_needs_update() {
        for version in ["1.0.3.5", "3.5.1.99", "3.4.20.0"] {
            assert_eq!(decide(Some(version), true), Action::Update);
        }
    }
    #[test]
    fn require_endpoints_and_never_downgrade() {
        for version in ["3.5.2.0", "3.5.2.1", "3.10.0.0", "4.0.0.0"] {
            assert_eq!(decide(Some(version), false), Action::Unknown);
            assert_eq!(decide(Some(version), true), Action::Current);
        }
    }

    #[test]
    fn cancellation_or_failed_exit_never_confirms() {
        assert!(!verified(
            false,
            || panic!("unexpected check"),
            || panic!("unexpected wait")
        ));
    }
    #[test]
    fn successful_exit_alone_never_confirms() {
        for unchanged in [Action::Update, Action::Install, Action::Unknown] {
            let mut waits = 0;
            assert!(!verified(true, || unchanged, || waits += 1));
            assert_eq!(waits, 20);
        }
    }
    #[test]
    fn wait_for_both_version_and_devices() {
        let mut states = [Action::Update, Action::Unknown, Action::Current].into_iter();
        let mut waits = 0;
        assert!(verified(true, || states.next().unwrap(), || waits += 1));
        assert_eq!(waits, 2);
    }
}
