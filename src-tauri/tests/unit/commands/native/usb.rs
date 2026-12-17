use super::*;

#[test]
fn only_the_scoped_window_can_cancel_and_an_opening_port_stays_reserved() {
    let state = UsbSessions::default();
    let owner = NativeRequestScope::default();
    let other = NativeRequestScope::default();
    let (generation, canceled) = state.reserve(&owner).unwrap();
    assert!(state.reserve(&other).is_err());
    assert!(!state.cancel(|lease| lease.owner == other.id()));
    assert!(!*canceled.borrow());
    assert!(state.cancel(|lease| lease.owner == owner.id()));
    assert!(*canceled.borrow());
    assert!(state.reserve(&other).is_err());
    state.failed(generation);
    let (_, second) = state.reserve(&other).unwrap();
    assert!(!state.cancel(|lease| lease.generation == generation));
    assert!(!*second.borrow());
}

#[test]
fn closed_scope_cannot_reserve_usb() {
    let state = UsbSessions::default();
    let scope = NativeRequestScope::default();
    scope.close();
    assert!(state.reserve(&scope).is_err());
    assert!(state.reserve(&NativeRequestScope::default()).is_ok());
}
