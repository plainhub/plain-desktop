use super::*;

#[test]
fn portal_response_distinguishes_success_user_cancellation_and_failure() {
    let stream = Properties::from([
        ("position".into(), (-1920i32, 0i32).to_variant()),
        ("size".into(), (1920i32, 1080i32).to_variant()),
        ("source_type".into(), 1u32.to_variant()),
    ]);
    let streams = vec![(19u32, stream)];
    let reply = (
        0u32,
        Properties::from([("streams".into(), streams.to_variant())]),
    )
        .to_variant();
    let values = response(&reply).unwrap();
    assert_eq!(values["streams"].type_().as_str(), "a(ua{sv})");
    assert_eq!(
        values["streams"].get::<Vec<(u32, Properties)>>().unwrap(),
        streams
    );
    for (code, kind) in [
        (1u32, std::io::ErrorKind::PermissionDenied),
        (2, std::io::ErrorKind::Other),
    ] {
        assert_eq!(
            response(&(code, Properties::new()).to_variant())
                .unwrap_err()
                .kind(),
            kind
        );
    }
    assert!(response(&(0u32,).to_variant()).is_err());
}

#[test]
fn shortcut_only_fires_for_the_bound_session_and_id() {
    let path = ObjectPath::try_from("/session/one").unwrap();
    let params = shortcut_params(&path, Some("CTRL+ALT+x"), Properties::new());
    assert_eq!(params.type_().as_str(), "(oa(sa{sv})sa{sv})");
    let shortcuts = params
        .child_value(1)
        .get::<Vec<(String, Properties)>>()
        .unwrap();
    assert_eq!(shortcuts.len(), 1);
    assert_eq!(shortcuts[0].0, SHORTCUT);
    assert_eq!(
        shortcuts[0].1["preferred_trigger"].str(),
        Some("CTRL+ALT+x")
    );
    let signal = |id: &str| (&path, id, 42u64, Properties::new()).to_variant();
    assert!(activated(&signal(SHORTCUT), &path));
    assert!(!activated(&signal("other"), &path));
    assert!(!activated(
        &signal(SHORTCUT),
        &ObjectPath::try_from("/session/two").unwrap()
    ));
    assert!(!activated(&params, &path));
}

#[test]
fn simultaneous_requests_have_distinct_valid_path_components() {
    let values = (0..100)
        .map(|_| token())
        .collect::<std::collections::HashSet<_>>();
    assert_eq!(values.len(), 100);
    assert!(
        values
            .iter()
            .all(|token| Variant::is_object_path(&format!("/request/{token}")))
    );
}

#[test]
fn capture_requests_a_single_monitor_without_cursor_or_persistence() {
    let session = ObjectPath::try_from("/session/one").unwrap();
    let request = monitor_params(
        &session,
        Properties::from([("handle_token".into(), "test".to_variant())]),
    );
    assert_eq!(request.type_().as_str(), "(oa{sv})");
    let (target, values) = request.get::<(ObjectPath, Properties)>().unwrap();
    assert_eq!(target, session);
    assert_eq!(values["types"].get::<u32>(), Some(1));
    assert_eq!(values["cursor_mode"].get::<u32>(), Some(1));
    assert_eq!(values["persist_mode"].get::<u32>(), Some(0));
    assert_eq!(values["multiple"].get::<bool>(), Some(false));
    assert_eq!(values["handle_token"].str(), Some("test"));
}

#[test]
fn initial_and_live_color_schemes_use_the_portal_wire_types() {
    for (value, dark) in [(0u32, false), (1, true), (2, false), (3, false)] {
        let initial = (value.to_variant().to_variant(),).to_variant();
        assert_eq!(initial.type_().as_str(), "(v)");
        assert_eq!(initial_color_scheme(&initial), Some(dark));
        let signal = (
            "org.freedesktop.appearance",
            "color-scheme",
            value.to_variant(),
        )
            .to_variant();
        assert_eq!(signal.type_().as_str(), "(ssv)");
        assert_eq!(color_scheme_changed(&signal), Some(dark));
    }
}

#[test]
fn unrelated_settings_and_invalid_values_do_not_change_the_theme() {
    for signal in [
        ("other", COLOR_SCHEME, 1u32.to_variant()).to_variant(),
        (APPEARANCE, "contrast", 1u32.to_variant()).to_variant(),
        (APPEARANCE, COLOR_SCHEME, "dark".to_variant()).to_variant(),
        (APPEARANCE, COLOR_SCHEME, 1u32).to_variant(),
    ] {
        assert_eq!(color_scheme_changed(&signal), None);
    }
    assert_eq!(
        initial_color_scheme(&(1u32.to_variant(),).to_variant()),
        None
    );
}
