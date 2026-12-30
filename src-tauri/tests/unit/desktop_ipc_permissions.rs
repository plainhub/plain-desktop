use tauri::ipc::Origin;

#[test]
fn desktop_ipc_permissions_match_their_local_windows() {
    let mut context = crate::bootstrap::application_context();
    let acl = context.runtime_authority_mut();
    let local = |command, label| {
        acl.resolve_access(command, label, label, &Origin::Local)
            .is_some()
    };

    for window in [
        "main",
        "window-frontend",
        "about",
        "media-preview-warm",
        "media-preview-1",
    ] {
        assert_eq!(
            local("plugin:webview|print", window),
            matches!(window, "main" | "window-frontend"),
            "print access for {window}"
        );
        assert!(local("native_view_scope", window), "{window} cannot start");
        assert!(
            local("native_graphql", window),
            "{window} cannot load settings"
        );
        assert_eq!(
            local("check_desktop_update", window),
            matches!(window, "main" | "window-frontend" | "about")
        );
        assert_eq!(local("install_desktop_update", window), window == "about");
    }
    assert!(local("screen_capture_start", "main"));
    assert!(!local("screen_capture_ready", "main"));

    let overlay = "screen-capture-overlay-1";
    assert!(local("native_view_scope", overlay));
    assert!(local("screen_capture_ready", overlay));
    assert!(!local("native_graphql", overlay));
    assert!(!local("check_desktop_update", overlay));
    assert!(!local("install_desktop_update", overlay));
    assert!(!local("native_view_scope", "desktop-migration"));
    assert!(!local("native_media_report", "media-owner"));

    let remote = Origin::Remote {
        url: "https://example.com/".parse().unwrap(),
    };
    for label in ["main", "window-frontend"] {
        assert!(acl.resolve_access("plugin:webview|print", label, label, &remote).is_none());
    }
    for command in [
        "native_view_scope",
        "native_graphql",
        "check_desktop_update",
        "install_desktop_update",
    ] {
        assert!(
            acl.resolve_access(command, "about", "about", &remote)
                .is_none()
        );
    }
}

#[test]
fn usb_commands_are_only_available_to_local_regular_windows() {
    let mut context = crate::bootstrap::application_context();
    let acl = context.runtime_authority_mut();
    let remote = Origin::Remote {
        url: "https://example.com/".parse().unwrap(),
    };
    for command in ["usb_list_devices", "usb_claim_prompt", "usb_connect", "usb_disconnect"] {
        for label in ["main", "window-frontend"] {
            assert!(
                acl.resolve_access(command, label, label, &Origin::Local)
                    .is_some()
            );
            assert!(acl.resolve_access(command, label, label, &remote).is_none());
        }
        for label in ["about", "media-preview-1", "screen-capture-overlay-1"] {
            assert!(
                acl.resolve_access(command, label, label, &Origin::Local)
                    .is_none()
            );
        }
    }
}

#[test]
fn native_desktop_actions_preserve_window_and_origin_scopes() {
    let mut context = crate::bootstrap::application_context();
    let acl = context.runtime_authority_mut();
    let remote = Origin::Remote {
        url: "https://example.test/".parse().unwrap(),
    };
    for label in [
        "main",
        "window-frontend",
        "about",
        "media-preview-1",
        "screen-capture-overlay-1",
        "desktop-migration",
    ] {
        let regular = matches!(label, "main" | "window-frontend");
        for (command, allowed) in [
            ("plugin:opener|open_url", regular || label == "about"),
            ("plugin:opener|open_path", regular),
            (
                "plugin:opener|reveal_item_in_dir",
                regular || matches!(label, "about" | "media-preview-1"),
            ),
            ("plugin:notification|notify", regular),
            ("plugin:notification|is_permission_granted", regular),
        ] {
            assert_eq!(
                acl.resolve_access(command, label, label, &Origin::Local)
                    .is_some(),
                allowed,
                "{label} {command}"
            );
            assert!(acl.resolve_access(command, label, label, &remote).is_none());
        }
    }
}

#[test]
#[ignore = "manual desktop initialization benchmark"]
fn benchmark_desktop_actions() {
    let start = std::time::Instant::now();
    for _ in 0..200 {
        native_desktop_actions_preserve_window_and_origin_scopes();
    }
    println!(
        "200 contexts and permission checks: {} us",
        start.elapsed().as_micros()
    );
}
