use super::prepare;
use std::{cell::Cell, path::Path};

#[test]
fn current_install_takes_precedence_over_old_user_registration() {
    let (current, old) = (
        Path::new("C:/PlainApp/PlainAppInput.dll"),
        Path::new("D:/Old/PlainApp/PlainAppInput.dll"),
    );
    let removed = Cell::new(false);
    assert!(prepare(
        current,
        Some(current),
        Some(old),
        || {
            removed.set(true);
            true
        },
        || Some(if removed.get() { current } else { old }.into()),
    ));
    assert!(removed.get());
}

#[test]
fn older_install_cannot_remove_newer_registration() {
    let (current, previous) = (
        Path::new("C:/PlainApp/PlainAppInput.dll"),
        Path::new("D:/Old/PlainApp/PlainAppInput.dll"),
    );
    assert!(!prepare(
        previous,
        Some(current),
        Some(previous),
        || panic!("must not change user registration"),
        || Some(previous.into()),
    ));
}

#[test]
fn clean_install_loads_only_the_expected_registration() {
    let current = Path::new("C:/PlainApp/PlainAppInput.dll");
    assert!(prepare(
        current,
        Some(current),
        None,
        || panic!(),
        || Some(current.into())
    ));
    assert!(!prepare(current, Some(current), None, || panic!(), || None));
}

#[test]
fn fails_closed_when_cleanup_fails_or_user_registration_is_not_plainapp() {
    let current = Path::new("C:/PlainApp/PlainAppInput.dll");
    let old = Path::new("D:/Old/PlainApp/PlainAppInput.dll");
    assert!(!prepare(
        current,
        Some(current),
        Some(old),
        || false,
        || panic!()
    ));
    assert!(!prepare(
        current,
        Some(current),
        Some(Path::new("D:/Another/Product.dll")),
        || panic!("must not remove unrelated entry"),
        || None,
    ));
}

#[cfg(windows)]
#[test]
fn migrate_installed_microphone_for_current_user() {
    let Some(dll) = std::env::var_os("PLAINAPP_TEST_MIC_DLL") else {
        return;
    };
    assert!(super::registry::prepare_dll(std::path::Path::new(&dll)));
}
