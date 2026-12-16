use super::switch;
use std::cell::Cell;

#[test]
fn restore_only_if_the_user_kept_our_output() {
    for (during, expected) in [(2, 1), (3, 3)] {
        let device = Cell::new(1);
        let route = switch(
            2,
            || Some(device.get()),
            |id| {
                device.set(*id);
                true
            },
        );
        assert_eq!(device.get(), 2);
        device.set(during);
        drop(route);
        assert_eq!(device.get(), expected);
    }
}

#[test]
fn no_restore_without_a_successful_change() {
    for (initial, expected_writes) in [(None, 0), (Some(2), 0), (Some(1), 1)] {
        let writes = Cell::new(0);
        let route = switch(
            2,
            || initial,
            |_| {
                writes.set(writes.get() + 1);
                false
            },
        );
        assert!(route.is_none());
        assert_eq!(writes.get(), expected_writes);
    }
}
